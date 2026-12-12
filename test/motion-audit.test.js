import test from 'node:test';
import assert from 'node:assert/strict';
import fengari from 'fengari';
import { motionAuditCode } from '../src/motion-audit.js';

const mock = `
local vm={}
function vm.__index(a,k)
  if k=="Magnitude" then return math.sqrt(a.X*a.X+a.Y*a.Y+a.Z*a.Z) end
  if k=="Unit" then return Vector3.new(a.X/a.Magnitude,a.Y/a.Magnitude,a.Z/a.Magnitude) end
  if k=="Dot" then return function(x,y) return x.X*y.X+x.Y*y.Y+x.Z*y.Z end end
  if k=="Cross" then return function(x,y) return Vector3.new(x.Y*y.Z-x.Z*y.Y,x.Z*y.X-x.X*y.Z,x.X*y.Y-x.Y*y.X) end end
end
function vm.__sub(a,b) return Vector3.new(a.X-b.X,a.Y-b.Y,a.Z-b.Z) end
Vector3={new=function(x,y,z) return setmetatable({X=x,Y=y,Z=z},vm) end}
local v=Vector3.new
local cm={}
function cm.__mul(a,b) return CFrame.new(a.Position.X+b.Position.X,a.Position.Y+b.Position.Y,a.Position.Z+b.Position.Z) end
CFrame={new=function(x,y,z) return setmetatable({Position=v(x,y,z),RightVector=v(1,0,0),UpVector=v(0,1,0),LookVector=v(0,0,-1)},cm) end}
cm.__index={PointToWorldSpace=function(frame,p)return v(frame.Position.X+p.X,frame.Position.Y+p.Y,frame.Position.Z+p.Z) end}
local cf=CFrame.new
local methods={}
local function node(parent,name,kind)
  local object=setmetatable({Name=name,Parent=parent,kind=kind,children={}},{__index=methods})
  if parent then table.insert(parent.children,object) end
  return object
end
function methods:IsA(kind) return kind==self.kind end
function methods:FindFirstChild(name)
  for _, child in ipairs(self.children) do if child.Name==name then return child end end
end
function methods:FindFirstChildOfClass(class)
  for _, child in ipairs(self.children) do if child:IsA(class) then return child end end
end
function methods:GetDescendants() return self.children end
function methods:FindFirstAncestorOfClass() return nil end
function methods:IsDescendantOf(ancestor)
  local p=self.Parent
  while p do if p==ancestor then return true end; p=p.Parent end
  return false
end
function methods:GetFullName() return self.Name end
function methods:GetBoundingBox() local part=self:FindFirstChild("Torso");return part.CFrame,part.Size end
function methods:GetPivot() return self:FindFirstChild("Torso").CFrame end
local function block(parent,name,x,y,z)
  local p=node(parent,name,"BasePart")
  p.CFrame,p.Size,p.Position=cf(x,y,z),v(1,1,1),v(x,y,z)
  p.Transparency,p.LocalTransparencyModifier=0,0
  return p
end
game=node(nil,"game","DataModel")
workspace=node(game,"Workspace","Workspace")
local a=node(workspace,"Tim","Model")
local b=node(workspace,"Other","Model")
local torso=block(a,"Torso",0,.5,0)
local root=block(a,"HumanoidRootPart",0,.5,0)
local other=block(b,"Torso",8,.5,0)
local set=node(workspace,"Set","Folder")
local desk=block(set,"Desk",12,.5,0)
local floor=block(set,"Floor",0,-.5,0)
floor.Size=v(30,1,30)
local hidden=block(set,"Guide",0,.5,0)
hidden.Transparency=1
workspace.CurrentCamera={CFrame=cf(9,.5,0)}
OverlapParams={new=function() return {} end}
Enum={RaycastFilterType={Include=1}}
function workspace:GetPartBoundsInBox() return {floor,desk,hidden} end
local elapsed=0
os.clock=function() return elapsed end
task={wait=function(dt)
  elapsed=elapsed+dt
  local x=elapsed*.5
  torso.CFrame,root.Position=cf(x,.5,0),v(x,.5,0)
  if elapsed>.18 and elapsed<.37 then
    desk.CFrame,other.CFrame,workspace.CurrentCamera.CFrame=cf(x,.5,0),cf(x+.3,.5,0),cf(x,.5,.02)
  else
    desk.CFrame,other.CFrame,workspace.CurrentCamera.CFrame=cf(12,.5,0),cf(8,.5,0),cf(9,.5,0)
  end
end}
local config={actors={{path="Workspace.Tim",walk={from=0,to=.5,min_speed=4},
  contacts={{part="Torso",from=.18,to=.36,tolerance=.05,offset={0,-.5,0}}}},{path="Workspace.Other"}},
  ignore={},scene_roots={"Workspace.Set"},duration=.5,delay=0,sample_hz=30,camera=true}
game.GetService=function(_,name)
  if name=="RunService" then return {IsRunning=function() return true end,IsClient=function() return true end} end
  return {JSONDecode=function() return config end,JSONEncode=function(_,value) return value end}
end
`;

function runAudit(code, verify) {
  const { lua, lauxlib, lualib, to_luastring, to_jsstring } = fengari;
  const state = lauxlib.luaL_newstate();
  try {
    lualib.luaL_openlibs(state);
    const status = lauxlib.luaL_dostring(state, to_luastring(mock + '\nlocal function audit()\n' + code + '\nend\n' + verify));
    assert.equal(status, lua.LUA_OK, status === lua.LUA_OK ? undefined : to_jsstring(lua.lua_tostring(state, -1)));
  } finally { lua.lua_close(state); }
}

test('audit catches overlaps present only between endpoint poses and measures a slow walk', () => {
  const code = motionAuditCode({ actors: [{ path: 'Workspace.Tim', walk: { from: 0, to: .5, min_speed: 4 } }], duration: .5 });
  const verify = `
local result=audit()
local found={}
for _, row in ipairs(result.issues) do
  assert(row.other~="Guide" and row.other~="Floor")
  assert(row.first>.18 and row.last<.37)
  found[row.kind]=true
end
assert(found.actor_in_actor and found.actor_in_set and found.camera_in_actor and found.camera_in_set)
assert(found.planted_contact_drift and result.contacts[1].status=="sliding")
assert(result.samples>=15 and result.camera_samples==result.samples)
assert(not result.coverage_incomplete)
assert(result.walks[1].status=="too_slow")
assert(math.abs(result.walks[1].studs_per_second-.5)<.00001)
`;
  runAudit(code, verify);
});

test('audit detects a disabled R6 joint, an independently anchored limb, and a skipped interval', () => {
  const code = motionAuditCode({ actors: [{ path: 'Workspace.Tim' }], duration: .5 });
  runAudit(code, `
Enum.HumanoidRigType={R6=1}
node(a,"Humanoid","Humanoid").RigType=1
root.Anchored=true
local function joint(name, part0, part1, enabled)
  local motor=node(a,name,"Motor6D")
  motor.Part0,motor.Part1,motor.Enabled=part0,part1,enabled
end
joint("RootJoint",root,torso,true)
for _, name in ipairs({"Head","Left Arm","Right Arm","Left Leg","Right Leg"}) do
  local limb=block(a,name,0,2,0)
  limb.Anchored=name=="Right Arm"
  joint(name.." joint",torso,limb,name~="Right Arm")
end
local originalWait=task.wait
task.wait=function(dt) originalWait(elapsed==0 and .34 or dt) end
local result=audit()
assert(#result.rig_findings==2)
assert(result.rig_findings[1].kind=="disabled_motor" and result.rig_findings[1].parts[2]=="Right Arm")
assert(result.rig_findings[2].kind=="independently_anchored_body_parts")
assert(result.coverage_incomplete and result.missed_intervals==1)
`);
});
