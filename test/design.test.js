import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import fengari from 'fengari';
import { DESIGN_PROFILES, designReference, designContext, contrast, resolveDesignDirection } from '../src/design-system.js';
import { guiAuditCode } from '../src/gui-audit.js';
import { Workspace } from '../src/workspace.js';
import { viewportModule } from '../src/ui-spatial.js';

test('Each original direction provides legible text across surfaces and gradient stops',()=>{
 assert.equal(DESIGN_PROFILES.length,13);assert.equal(new Set(DESIGN_PROFILES.map(p=>p.id)).size,13);
 for(const source of DESIGN_PROFILES){const {profile:p,components}=designReference(source.id);
  for(const surface of [p.palette.background,p.palette.surface]){
   assert.ok(contrast(p.palette.text,surface)>=4.5,`${p.id}: text`);
   assert.ok(contrast(p.palette.muted,surface)>=4.5,`${p.id}: muted`);
  }
  for(const color of [p.palette.accent,...(p.gradient||[])])assert.ok(contrast(p.palette.onAccent,color)>=4.5,`${p.id}: button ${color}`);
  assert.ok(components.includes('button.Activated:Connect(callback)'));assert.ok(components.includes('assert(type(callback)'));
 }
 assert.equal(designReference().styles.length,13);assert.throws(()=>designReference('made-up'));
 assert.ok(!JSON.stringify(DESIGN_PROFILES).includes('onAccent')); // Lookups must not mutate shared defaults.
});

test('Art direction, screen type and 3D remain independent; explicit style overrides app preference',()=>{
 assert.equal(resolveDesignDirection('auto','сделай красивое меню трейда в 3д'),'auto');
 assert.equal(resolveDesignDirection('auto','Кибер меню как в видео'),'cyber_gradient');
 assert.equal(resolveDesignDirection('cozy','сделай красивое меню'),'cozy');
 assert.equal(resolveDesignDirection('cyber_gradient','ретро пиксельное меню'),'retro');
 assert.equal(resolveDesignDirection('toy','красивое минималистичное меню без градиентов'),'minimal_dark');
 assert.equal(resolveDesignDirection('auto','beautiful menu like the screenshot'),'auto');
 assert.equal(resolveDesignDirection('auto','Build a beautiful forest'),'auto');
 assert.equal(resolveDesignDirection('cyber_gradient','сделай ретро настройки'),'retro');
 assert.equal(resolveDesignDirection('cyber_gradient','anime shop'),'anime');
 assert.equal(resolveDesignDirection('auto','minimal RPG menu'),'minimal_dark');
 assert.equal(resolveDesignDirection('auto','anime RPG menu'),'anime');
 assert.ok(!designContext('auto','красивое меню').includes('Recommended direction for this short UI brief: cyber_gradient'));
});

function lua(code){const {lua,lauxlib,lualib,to_luastring,to_jsstring}=fengari;const state=lauxlib.luaL_newstate();lualib.luaL_openlibs(state);let status=lauxlib.luaL_loadstring(state,to_luastring(code));if(status===lua.LUA_OK)status=lua.lua_pcall(state,0,0,0);assert.equal(status,lua.LUA_OK,status?to_jsstring(lua.lua_tostring(state,-1)):'');lua.lua_close(state);}

test('Spatial recipes are opt-in for every style and keep the original profile choice',()=>{
 for(const {id} of DESIGN_PROFILES){
  const ordinary=designReference(id),spatial=designReference(id,true);
  assert.equal(ordinary.spatial,undefined);assert.equal(spatial.profile.id,id);
  assert.deepEqual(ordinary.profile,spatial.profile);assert.ok(spatial.screenRecipes.trade);
  assert.ok(spatial.spatial.tradeState.invalidation);assert.ok(spatial.spatial.motion.lifecycle);
  // All style component recipes and the optional module must be syntactically usable Lua.
  lua(`local function components()\n${spatial.components}\nend\nlocal function module()\n${spatial.spatial.viewportModule}\nend`);
 }
 assert.ok(designReference(undefined,true).spatial);assert.throws(()=>designReference('toy','yes'));
});

test('Viewport fitting contains rotated long/wide/deep geometry on portrait and landscape screens',()=>{
 const cases=[];
 for(const size of [[1,1,1],[1,20,.2],[24,2,1],[2,3,14]])for(const angle of [0,.4,1.3])for(const aspect of [.45,1,2.5]){
  const points=[];
  for(const x of [-1,1])for(const y of [-1,1])for(const z of [-1,1]){
   const a=x*size[0]/2,b=z*size[2]/2;
   points.push(`{X=${a*Math.cos(angle)+b*Math.sin(angle)},Y=${y*size[1]/2},Z=${-a*Math.sin(angle)+b*Math.cos(angle)}}`);
  }
  cases.push(`{aspect=${aspect},points={${points.join(',')}}}`);
 }
 lua(`local function module()\n${viewportModule()}\nend\nlocal UI3D=module()
 for _,case in ipairs({${cases.join(',')}}) do
  for _,fov in ipairs({20,30,55}) do
   local d=UI3D.FitDistance(case.points,case.aspect,fov,1.12)
   local tan=math.tan(math.rad(fov)/2)
   for _,p in ipairs(case.points) do
    assert(d-p.Z>=0.4999)
    assert(math.abs(p.Y)/((d-p.Z)*tan)<=1/1.12+0.00001)
    assert(math.abs(p.X)/((d-p.Z)*tan*case.aspect)<=1/1.12+0.00001)
   end
  end
 end
 for _,args in ipairs({{0,30,1.1},{1,0,1.1},{1,130,1.1},{1,30,.8}}) do
  assert(not pcall(UI3D.FitDistance,{},table.unpack(args)))
 end`);
});

test('Viewport previews strip cloned behavior, refit after layout and dispose without touching source geometry',()=>{
 lua(`
 local vmt={};local function vec(x,y,z)return setmetatable({X=x,Y=y,Z=z},vmt)end
 vmt.__add=function(a,b)return vec(a.X+b.X,a.Y+b.Y,a.Z+b.Z)end
 vmt.__sub=function(a,b)return vec(a.X-b.X,a.Y-b.Y,a.Z-b.Z)end
 vmt.__mul=function(a,b)return vec(a.X*b,a.Y*b,a.Z*b)end
 vmt.__index=function(v,k)if k=='Magnitude' then return math.sqrt(v.X*v.X+v.Y*v.Y+v.Z*v.Z) end;if k=='Unit' then return v*(1/v.Magnitude) end end
 Vector3={new=vec}
 local cfMethods={}
 function cfMethods:PointToWorldSpace(v)return self.Position+v end
 function cfMethods:VectorToObjectSpace(v)return v end
 local function frame(p)return setmetatable({Position=p or vec(0,0,0)},{__index=cfMethods})end
 CFrame={new=frame,lookAt=function(p)return frame(p)end}
 Color3={fromRGB=function(...)return {...}end};Enum={FieldOfViewMode={Vertical='Vertical'}}
 local function signal()
  local s={connections={}}
  function s:Connect(fn)local c={active=true,fn=fn};function c:Disconnect()self.active=false end;table.insert(self.connections,c);return c end
  function s:Fire()for _,c in ipairs(self.connections)do if c.active then c.fn()end end end
  return s
 end
 local pool,methods={},{}
 function methods:IsA(class)return class==self.ClassName or (class=='BasePart' and self.ClassName=='Part') or (class=='LuaSourceContainer' and self.ClassName=='LocalScript')end
 function methods:GetDescendants()local a={};for _,o in ipairs(pool)do local p=o.Parent;while p do if p==self then table.insert(a,o);break end;p=p.Parent end end;return a end
 function methods:Destroy()for _,o in ipairs(self:GetDescendants())do o.destroyed=true;o.Parent=nil end;self.destroyed=true;self.Parent=nil end
 function methods:GetBoundingBox()return frame(),vec(20,2,1)end
 function methods:GetPropertyChangedSignal()return self.resize end
 local function new(class)local o=setmetatable({ClassName=class,Destroying=signal(),resize=signal()},{__index=methods});table.insert(pool,o);return o end
 Instance={new=new}
 local source=new('Model');local originalPart=new('Part');originalPart.Parent=source;local originalScript=new('LocalScript');originalScript.Parent=originalPart
 function source:Clone()local m=new('Model');local p=new('Part');p.Parent=m;local s=new('LocalScript');s.Parent=p;return m end
 local viewport=new('ViewportFrame');viewport.AbsoluteSize={X=0,Y=0};local previous=new('Camera');viewport.CurrentCamera=previous
 local function module()\n${viewportModule()}\nend
 local UI3D=module()
 local initial=#pool
 assert(not pcall(UI3D.Mount,viewport,source,{FieldOfView=0}));assert(#pool==initial)
 for i=1,3 do
  local h=UI3D.Mount(viewport,source,{Back=vec(0,0,1)})
  assert(not h:Refresh())
  local camera=h.Camera
  viewport.AbsoluteSize={X=1600,Y=900};viewport.resize:Fire();assert(camera.CFrame)
  local wideDistance=camera.CFrame.Position.Z
  viewport.AbsoluteSize={X=400,Y=900};viewport.resize:Fire();assert(camera.CFrame.Position.Z>wideDistance)
  for _,o in ipairs(h.Model:GetDescendants())do assert(o.ClassName~='LocalScript');if o:IsA('BasePart')then assert(o.Anchored and not o.CanCollide)end end
  h:Destroy();h:Destroy();assert(h.Model.destroyed and camera.destroyed and viewport.CurrentCamera==previous)
  for _,c in ipairs(viewport.resize.connections)do assert(not c.active)end
  assert(originalPart.Parent==source and originalPart.Anchored==nil and not originalScript.destroyed)
  viewport.AbsoluteSize={X=0,Y=0}
 end
 `);
});
const guiFixture=`
local all={}
local methods={}
function methods:IsA(class) return self.ClassName==class or (class=='GuiObject' and (self.ClassName=='TextLabel' or self.ClassName=='Frame')) end
function methods:GetFullName() return self.Name end
function methods:GetDescendants() local result={} for _,o in ipairs(all) do if o:IsDescendantOf(self) then table.insert(result,o) end end return result end
function methods:IsDescendantOf(ancestor) local p=self.Parent;while p do if p==ancestor then return true end;p=p.Parent end return false end
function methods:GetAttribute(name) return self.attributes[name] end
function methods:FindFirstChild(name) for _,o in ipairs(all) do if o.Parent==self and o.Name==name then return o end end end
function methods:Destroy() error('Audit must not mutate objects') end
local function object(class,name,parent) local o={ClassName=class,Name=name,Parent=parent,attributes={},Visible=true,Enabled=true};setmetatable(o,{__index=methods});table.insert(all,o);return o end
local root=object('StarterGui','StarterGui')
local gui=object('ScreenGui','GameHUD',root);gui.AbsoluteSize={X=800,Y=600};gui.AbsolutePosition={X=0,Y=36};gui.IgnoreGuiInset=false
local function label(name,text,x,y,w,h,parent) local o=object('TextLabel',name,parent or gui);o.Text=text;o.TextTransparency=0;o.TextSize=16;o.TextScaled=false;o.TextFits=true;o.ZIndex=1;o.AbsolutePosition={X=x,Y=y};o.AbsoluteSize={X=w,Y=h};return o end
local a=label('Currency','125',100,100,100,40)
local b=label('Clipped','Current goal',120,100,100,40);b.TextFits=false
local outside=label('Outside','Level',790,200,100,40)
local filler=label('Filler','Welcome to the ultimate experience',200,300,300,30)
local hint=label('Hint','WASD',500,400,100,30);hint.attributes.GPTStudioContextHint=true
local hidden=object('Frame','Hidden',gui);hidden.Visible=false;label('HiddenText','WASD',100,100,100,40,hidden)
local disabled=object('ScreenGui','Disabled',root);disabled.Enabled=false;label('DisabledText','WASD',100,100,100,40,disabled)
local players={GetPlayers=function()return {} end}
local service={StarterGui=root,Players=players,HttpService={JSONEncode=function(_,value)return value end}}
game={GetService=function(_,name)return service[name] end}
`;
test('Read-only GUI audit distinguishes measured layout issues from hidden/contextual text',()=>{
 lua(guiFixture+`\nlocal function audit()\n${guiAuditCode({root:'StarterGui',screen_name:'GameHUD'})}\nend
local result=audit();assert(result.layoutMeasured and result.measuredTextObjects==5)
local flags={} for _,item in ipairs(result.findings) do flags[item.code]=(flags[item.code] or 0)+1;assert(item.path~='HiddenText' and item.path~='DisabledText' and item.path~='Hint') end
assert(flags.text_clipped==1 and flags.outside_screen==1 and flags.copy_review==1 and flags.text_overlap_review==1)
assert(not flags.small_text_review);assert(a.Parent==gui and b.TextFits==false)
`);
});
test('GUI audit reports absent measurements honestly and does not guess a player',()=>{
 lua(guiFixture+`\ngui.AbsoluteSize={X=0,Y=0}\nlocal function audit()\n${guiAuditCode({root:'StarterGui',screen_name:'GameHUD'})}\nend
local result=audit();assert(not result.layoutMeasured and result.requiresVisualReview)
`);
 lua(guiFixture+`\nlocal function audit()\n${guiAuditCode()}\nend\nlocal ok=pcall(audit);assert(not ok)`);
 assert.throws(()=>guiAuditCode({root:'Workspace'}));assert.throws(()=>guiAuditCode({screen_name:'\nmalformed'}));
});
test('Selected GUI direction survives restart and reaches generation; disabled design stays disabled',async()=>{
 await fs.mkdir('.data/tests',{recursive:true});const data=await fs.mkdtemp(path.resolve('.data/tests/design-'));const runs=[];
 const workspace=new Workspace({data,resolveCodex:async()=>({file:'fake',prefix:[]}),resolveStudio:async()=>'fake-studio',run:(options,_event,done)=>{runs.push(options);return{stop(){done({code:130});}};}});
 await workspace.init();await workspace.saveSettings({guiStyle:'soft_gradient'});const chat=await workspace.createChat();await workspace.send(chat.id,'Create a menu');
 assert.ok(runs[0].designPrompt.includes('GUI style preference: soft_gradient'));assert.ok(runs[0].designPrompt.includes('#6346a6'));
 assert.ok(runs[0].gameplayPrompt.includes('server-side purchase validation'));
 let job=workspace.jobs.get(chat.id);workspace.stop(chat.id);await job.done;
 const restored=new Workspace({data});await restored.init();assert.equal(restored.settings.guiStyle,'soft_gradient');await assert.rejects(()=>restored.saveSettings({guiStyle:'all-the-styles'}));
 await workspace.saveSettings({uiDesignEnabled:false,builderEnabled:false});await workspace.send(chat.id,'Fix a script');assert.equal(runs[1].designPrompt,'');assert.ok(runs[1].gameplayPrompt.length>0);
 assert.ok(runs[1].gameplayPrompt.includes('# Asset choice for finished Roblox environments'));
 assert.ok(runs[1].gameplayPrompt.includes('WedgePart/CornerWedgePart'));
 assert.ok(runs[1].gameplayPrompt.includes('original geometry/materials in Blender'));
 assert.ok(runs[1].gameplayPrompt.includes('# Lighting direction and verification'));
 assert.ok(runs[1].gameplayPrompt.includes('lighting_audit_code'));
 job=workspace.jobs.get(chat.id);workspace.stop(chat.id);await job.done;assert.ok(designContext().includes('design_reference'));
});
