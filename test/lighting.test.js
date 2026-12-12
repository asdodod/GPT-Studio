import test from 'node:test';
import assert from 'node:assert/strict';
import fengari from 'fengari';
import { lightingAuditCode } from '../src/lighting-audit.js';

function lua(code) {
 const {lua,lauxlib,lualib,to_luastring,to_jsstring}=fengari;
 const state=lauxlib.luaL_newstate();lualib.luaL_openlibs(state);
 let status=lauxlib.luaL_loadstring(state,to_luastring(code));
 if(status===lua.LUA_OK)status=lua.lua_pcall(state,0,0,0);
 assert.equal(status,lua.LUA_OK,status?to_jsstring(lua.lua_tostring(state,-1)):'');lua.lua_close(state);
}
const fixture=`
local pool={};local methods={}
function methods:GetChildren()local result={} for _,o in ipairs(pool) do if o.Parent==self then table.insert(result,o) end end return result end
function methods:GetDescendants()local result={} local function walk(p)for _,o in ipairs(p:GetChildren())do table.insert(result,o);walk(o)end end walk(self);return result end
function methods:GetFullName()return self.Name end
function methods:IsA(class)return self.ClassName==class or (class=='BasePart' and self.ClassName=='Part') end
function methods:Destroy()error('Lighting audit must not mutate instances')end
local function object(class,name,parent,props)local o=props or {};o.ClassName=class;o.Name=name;o.Parent=parent;setmetatable(o,{__index=function(_,key)if key=='Source' then error('Must never read source')end;return methods[key]end,__newindex=function()error('Lighting audit must not write properties')end});table.insert(pool,o);return o end
local function color(r,g,b)return {kind='Color3',R=r,G=g,B=b} end
function typeof(v)if type(v)=='table' and v.kind then return v.kind end return type(v) end
local function position(n)return setmetatable({value=n},{__sub=function(a,b)return {Magnitude=math.abs(a.value-b.value)}end})end
local lighting=object('Lighting','Lighting',nil,{Ambient=color(0,0,0),OutdoorAmbient=color(0,0,0),ExposureCompensation=-1,Brightness=3})
local world=object('Workspace','Workspace',nil)
local camera=object('Camera','Camera',world,{CFrame={Position=position(0)}});rawset(world,'CurrentCamera',camera)
local part=object('Part','Fixture',world,{Position=position(10)})
local attachment=object('Attachment','Emitter',part,{WorldPosition=position(20)})
local distant=object('Part','FarFixture',world,{Position=position(200)})
local function light(name,parent,shadows,enabled)return object('PointLight',name,parent,{Enabled=enabled,Brightness=3,Range=30,Shadows=shadows,Color=color(1,.8,.6)})end
light('Near',part,true,true);light('Attached',attachment,false,true);light('Off',part,false,false);light('Far',distant,true,true);light('BadParent',world,false,true)
object('ColorCorrectionEffect','ActiveGrade',lighting,{Enabled=true,Brightness=-.1,Contrast=.5})
object('ColorCorrectionEffect','InactiveGrade',lighting,{Enabled=false,Brightness=-1,Contrast=1})
object('BloomEffect','CameraBloom',camera,{Enabled=true,Intensity=.2})
local storage=object('ServerStorage','ServerStorage',nil)
object('ColorCorrectionEffect','StoredGrade',storage,{Enabled=true,Brightness=-1,Contrast=1})
light('StoredLight',storage,true,true);object('ModuleScript','Untrusted',world)
game={GetService=function(_,name)if name=='Lighting'then return lighting elseif name=='Workspace'then return world elseif name=='HttpService'then return {JSONEncode=function(_,v)return v end}end end}
task={wait=function()end}
`;

test('Lighting audit separates active scopes, bounded nearby emitters and review candidates without edits',()=>{
 lua(fixture+`\nlocal function audit()\n${lightingAuditCode({radius:96,max_sources:2})}\nend
local r=audit();assert(r.requiresVisualReview and not r.illuminationMeasured)
assert(r.totals.all==5 and r.totals.enabled==4 and r.totals.disabled==1)
assert(r.totals.nearbyEnabled==2 and r.totals.nearbyShadowed==1 and r.totals.invalidParents==1)
assert(#r.nearbySources==2 and r.omittedNearbySources==1 and r.cameraAvailable)
assert(#r.effects==3 and r.effects[3].scope=='CurrentCamera')
local flags={};for _,f in ipairs(r.findings)do flags[f.code]=(flags[f.code] or 0)+1;assert(f.path~='InactiveGrade' and f.path~='StoredGrade')end
assert(flags.dark_base_review==1 and flags.grading_review==1 and flags.emitter_parent_review==1)
assert(lighting.ExposureCompensation==-1 and part.Parent==world)
`);
});

test('Lighting audit reports missing camera without inventing coverage or failing',()=>{
 lua(fixture+`\nrawset(world,'CurrentCamera',nil)\nlocal function audit()\n${lightingAuditCode()}\nend
local r=audit();assert(not r.cameraAvailable and #r.nearbySources==0 and r.totals.all==5 and r.totals.nearbyEnabled==0)
`);
 for(const args of [{radius:NaN},{radius:513},{max_sources:0},{max_sources:1.5},{max_sources:201}])assert.throws(()=>lightingAuditCode(args));
});
