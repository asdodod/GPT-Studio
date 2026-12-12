import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import fengari from 'fengari';
import { DESIGN_PROFILES, designReference, contrast } from '../src/design-system.js';
import { UI_ART_DIRECTIONS } from '../src/ui-art-directions.js';
import { designGuideImage, materializeDesignGuide } from '../src/ui-design-guide.js';
import { sessionInput } from '../src/codex-session.js';
import { visualReviewInput } from '../src/studio-vision.js';

function runLua(code){const {lua,lauxlib,lualib,to_luastring,to_jsstring}=fengari;const s=lauxlib.luaL_newstate();lualib.luaL_openlibs(s);let r=lauxlib.luaL_loadstring(s,to_luastring(code));if(r===lua.LUA_OK)r=lua.lua_pcall(s,0,0,0);assert.equal(r,lua.LUA_OK,r?to_jsstring(lua.lua_tostring(s,-1)):'');lua.lua_close(s);}
const fixture=`
local function signal()
 local s={connections={}}
 function s:Connect(fn)local c={active=true,fn=fn};function c:Disconnect()self.active=false end;table.insert(self.connections,c);return c end
 function s:Fire(...)for _,c in ipairs(self.connections)do if c.active then c.fn(...)end end end
 function s:Count()local n=0;for _,c in ipairs(self.connections)do if c.active then n=n+1 end end;return n end
 return s
end
local vmt={}
local function vec(x,y,z)return setmetatable({X=x,Y=y,Z=z or 0},vmt)end
vmt.__add=function(a,b)return vec(a.X+b.X,a.Y+b.Y,a.Z+b.Z)end
vmt.__sub=function(a,b)return vec(a.X-b.X,a.Y-b.Y,a.Z-b.Z)end
vmt.__mul=function(a,b)return vec(a.X*b,a.Y*b,a.Z*b)end
Vector3={new=vec};Vector2={new=vec};UDim={new=function(...)return {...}end};UDim2={new=function(...)return {...}end,fromScale=function(...)return {...}end,fromOffset=function(...)return {...}end}
local cf={}
local function frame(v)return setmetatable({Position=v or vec(0,0,0),UpVector=vec(0,1,0)},cf)end
cf.__mul=function(a,b)return frame(a.Position+b.Position)end
cf.__index=function(a,k)
 if k=='Rotation' then return frame()end
 if k=='PointToWorldSpace' then return function(self,v)return self.Position+v end end
 if k=='Lerp' then return function(self,other,t)return frame(self.Position+(other.Position-self.Position)*t)end end
end
CFrame={new=frame};Color3={new=vec,fromRGB=vec};ColorSequence={new=function(...)return {...}end}
local function enum()return setmetatable({},{__index=function(_,k)return k end})end
Enum={Font=enum(),ApplyStrokeMode=enum(),EasingStyle=enum(),EasingDirection=enum(),FieldOfViewMode=enum(),UserInputType=enum(),KeyCode=enum()}
TweenInfo={new=function(...)return {...}end}
local pool,methods={},{}
function methods:IsA(class)return class==self.ClassName or (class=='BasePart' and self.ClassName=='Part')end
function methods:SetAttribute(k,v)self.attrs[k]=v;self:GetAttributeChangedSignal(k):Fire()end
function methods:GetAttribute(k)return self.attrs[k]end
function methods:GetAttributeChangedSignal(k)self.signals[k]=self.signals[k] or signal();return self.signals[k]end
function methods:GetPropertyChangedSignal(k)return self:GetAttributeChangedSignal('property:'..k)end
function methods:FindFirstChildOfClass(k)for _,o in ipairs(pool)do if not o.destroyed and o.Parent==self and o.ClassName==k then return o end end end
function methods:FindFirstChild(k)for _,o in ipairs(pool)do if not o.destroyed and o.Parent==self and o.Name==k then return o end end end
function methods:Destroy()self.destroyed=true;self.Parent=nil end
function methods:PivotTo(value)self.pivot=value end
function methods:GetPivot()return self.pivot or frame()end
local function new(class)
 local o=setmetatable({ClassName=class,attrs={},signals={},Active=true,Selectable=true,Parent=nil},{__index=methods})
 for _,name in ipairs({'Destroying','Activated','MouseEnter','MouseLeave','SelectionGained','SelectionLost','InputBegan','InputEnded'})do o[name]=signal()end
 table.insert(pool,o);return o
end
Instance={new=new}
local render=signal();local tweenRecords={}
local services={RunService={RenderStepped=render},TweenService={Create=function(_,target,info,properties)
 local t={Completed=signal(),properties=properties,target=target,info=info}
 function t:Play()self.played=true end
 function t:Cancel()self.cancelled=true;self.Completed:Fire('Cancelled')end
 function t:Complete()for k,v in pairs(self.properties)do self.target[k]=v end;self.Completed:Fire('Completed')end
 table.insert(tweenRecords,t);return t
end}}
game={GetService=function(_,name)return services[name]end}
local parent=new('ScreenGui')
`;

test('Every direction has legible material variants and usable primitives with guarded input and disposable motion',()=>{
 assert.deepEqual(Object.keys(UI_ART_DIRECTIONS).sort(),DESIGN_PROFILES.map(p=>p.id).sort());
 for(const {id} of DESIGN_PROFILES){
  const {profile:p,components,screenRecipes}=designReference(id);
  for(const surface of p.craft.build.surfaceGradient||[]){assert.ok(contrast(p.palette.text,surface)>=4.5,id+' title');assert.ok(contrast(p.palette.muted,surface)>=4.5,id+' secondary');}
  for(const key of ['trade','avatar','inventory','settings','main','hud','shop'])assert.ok(screenRecipes[key]);
  runLua(fixture+`local function module()\n${components}\nend\nlocal UI=module()
  assert(UI.Tokens.BodyFont and UI.MotionDefaults)
  local panel=UI.Panel(parent,'Panel',UDim2.fromOffset(400,300),{Padding=8,Radius=0,Shadow=false})
  assert(panel.Root.Parent==parent and panel.Content.Parent==panel.Root and panel.Content.Position[1]==8)
  local count=0
  local button=UI.Action(panel.Content,'Confirm',UDim2.fromOffset(160,44),function()count=count+1 end)
  local secondary=UI.Action(panel.Content,'Back',UDim2.fromOffset(100,44),function()end,{Secondary=true})
  assert(secondary.BackgroundColor3==UI.Tokens.Surface and not secondary:FindFirstChildOfClass('UIGradient'))
  local scope=UI.Motion(parent,true);scope:BindButton(button);scope:BindButton(button)
  assert(button.MouseEnter:Count()==1)
  button.Activated:Fire();assert(count==1)
  button:SetAttribute('Busy',true);button.Activated:Fire();assert(count==1 and not button.Active and not button.Selectable)
  button:SetAttribute('Busy',false);assert(button.Active and button.Selectable)
  button:SetAttribute('Disabled',true);button.Activated:Fire();assert(count==1)
  button:SetAttribute('Disabled',false);button.Activated:Fire();assert(count==2)
  scope:Destroy();scope:Destroy();assert(button.MouseEnter:Count()==0 and button.Active and button:GetAttribute('DesignMotionBound')==nil)
  local nextScope=UI.Motion(parent,true);nextScope:BindButton(button);assert(button.MouseEnter:Count()==1);nextScope:Destroy()
  `);
 }
});

test('Motion replaces old tweens/transfers and maps actual slot coordinates with resize cancellation',()=>{
 runLua(fixture+`local function module()\n${designReference('minimal_dark').components}\nend\nlocal UI=module()
 local scope=UI.Motion(parent,false)
 local target={Scale=1};scope:Tween(target,.2,{Scale=1.02});local old=tweenRecords[#tweenRecords]
 scope:Tween(target,.1,{Scale=.98});assert(old.cancelled and old.Completed:Count()==0)
 tweenRecords[#tweenRecords]:Complete();assert(target.Scale==.98)
 local overlay=new('ViewportFrame');overlay.AbsolutePosition=vec(100,50);overlay.AbsoluteSize=vec(800,400)
 local camera={FieldOfView=90,FieldOfViewMode=Enum.FieldOfViewMode.Vertical,CFrame=frame()}
 local source={AbsolutePosition=vec(100,50),AbsoluteSize=vec(200,100)}
 local destination={AbsolutePosition=vec(700,350),AbsoluteSize=vec(200,100)}
 local point=UI.SlotPosition(overlay,camera,source,8);assert(math.abs(point.X+12)<.0001 and math.abs(point.Y-6)<.0001 and point.Z==-8)
 local a=new('Model');a.Parent=overlay;local b=new('Model');b.Parent=overlay;local done=0
 scope:Transfer('slot',a,frame(vec(-1,0,-8)),frame(vec(1,0,-8)),{OnDone=function()done=done+1 end})
 render:Fire(.1);assert(a.pivot.Position.Y>0)
 scope:Transfer('slot',b,frame(vec(-1,0,-8)),frame(vec(1,0,-8)),{OnDone=function()done=done+1 end})
 assert(a.destroyed and render:Count()==1)
 render:Fire(.6);assert(b.destroyed and done==1 and render:Count()==0)
 local c=new('Model');c.Parent=overlay
 scope:TransferSlots('slot',c,overlay,camera,source,destination,{OnDone=function()done=done+1 end})
 assert(render:Count()==1);overlay:GetPropertyChangedSignal('AbsoluteSize'):Fire()
 assert(c.destroyed and render:Count()==0 and done==1)
 local d=new('Model');d.Parent=overlay;scope:Transfer('slot',d,frame(),frame(vec(1,0,0)))
 scope:Destroy();assert(d.destroyed and render:Count()==0)
 `);
});

test('Partial motion options keep the selected direction’s discrete behavior',()=>{
 runLua(fixture+`local function module()\n${designReference('retro').components}\nend\nlocal UI=module()
 local scope=UI.Motion(parent,false,{HoverScale=1});local target={Scale=1}
 scope:Tween(target,.2,{Scale=2});assert(target.Scale==2 and #tweenRecords==0)
 assert(UI.MotionDefaults.Discrete and UI.MotionDefaults.HoverScale==1);scope:Destroy()
 `);
});

test('Reference transport uses only the actual optional source image and keeps it separate from result captures',async()=>{
 await fs.mkdir('.data/tests',{recursive:true});const data=await fs.mkdtemp(path.resolve('.data/tests/ui-reference-'));
 assert.equal(await designGuideImage('cyber_gradient',data),null);assert.equal(await materializeDesignGuide(data,'cozy',data),null);
 const fixturePng=await fs.readFile('assets/gpt-studio.png');await fs.mkdir(path.join(data,'design-references'));
 await fs.writeFile(path.join(data,'design-references','cyber-exchange.png'),fixturePng);
 const reference=await materializeDesignGuide(data,'cyber_gradient',data);
 assert.deepEqual(await fs.readFile(reference.path),fixturePng);
 const initial=sessionInput({prompt:'Make a cyber menu',images:['user.png'],designReference:reference});assert.equal(initial[1].path,'user.png');assert.equal(initial[2].path,reference.path);
 const review=visualReviewInput({after:{path:'actual.png'},pass:1,task:'Cyber settings screen',designReference:reference});assert.equal(review[1].path,'actual.png');assert.equal(review[2].path,reference.path);assert.ok(review[0].text.includes('NOT the current Studio result'));
 await fs.writeFile(path.join(data,'design-references','cyber-exchange.png'),'not a PNG');await assert.rejects(()=>designGuideImage('cyber_gradient',data));
});
