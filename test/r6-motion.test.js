import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fengari from 'fengari';
import { r6MotionCode } from '../src/r6-motion.js';

const source = readFileSync(new URL('../src/r6-motion.luau', import.meta.url), 'utf8');
const fixture = `
math.clamp=function(x,lo,hi) return math.min(hi,math.max(lo,x)) end
math.atan2=math.atan
local vm={}
local function v(x,y,z) return setmetatable({X=x,Y=y,Z=z},vm) end
function vm.__add(a,b) return v(a.X+b.X,a.Y+b.Y,a.Z+b.Z) end
function vm.__sub(a,b) return v(a.X-b.X,a.Y-b.Y,a.Z-b.Z) end
function vm.__mul(a,s) return v(a.X*s,a.Y*s,a.Z*s) end
function vm.__index(a,k)
    if k=="Magnitude" then return math.sqrt(a:Dot(a)) end
    if k=="Unit" then return a*(1/a.Magnitude) end
    if k=="Dot" then return function(x,y) return x.X*y.X+x.Y*y.Y+x.Z*y.Z end end
    if k=="Cross" then return function(x,y) return v(x.Y*y.Z-x.Z*y.Y,x.Z*y.X-x.X*y.Z,x.X*y.Y-x.Y*y.X) end end
end
local X,Y,Z=v(1,0,0),v(0,1,0),v(0,0,1)
local cm={}
local function frame(p,x,y,z) return setmetatable({Position=p,x=x,y=y,z=z},cm) end
local function world(f,a) return f.x*a.X+f.y*a.Y+f.z*a.Z end
local function localVector(f,a) return v(a:Dot(f.x),a:Dot(f.y),a:Dot(f.z)) end
function cm.__mul(a,b) return frame(a.Position+world(a,b.Position),world(a,b.x),world(a,b.y),world(a,b.z)) end
function cm.__index(a,k)
    if k=="Y" then return a.Position.Y end
    if k=="Rotation" then return frame(v(0,0,0),a.x,a.y,a.z) end
    if k=="VectorToObjectSpace" then return localVector end
    if k=="Inverse" then return function(f) return frame(localVector(f,f.Position)*-1,localVector(f,X),localVector(f,Y),localVector(f,Z)) end end
    if k=="ToObjectSpace" then return function(f,g) return f:Inverse()*g end end
    if k=="Lerp" then return function(f,g,t) assert(t==1);return g end end
end
CFrame={}
function CFrame.new(x,y,z) return frame(type(x)=="table" and x or v(x or 0,y or 0,z or 0),X,Y,Z) end
CFrame.identity=CFrame.new()
function CFrame.lookAt(a,b)
    local back=(a-b).Unit
    local right=Y:Cross(back).Unit
    return frame(a,right,back:Cross(right),back)
end
function CFrame.Angles(a,b,c)
    local ca,sa,cb,sb,cc,sc=math.cos(a),math.sin(a),math.cos(b),math.sin(b),math.cos(c),math.sin(c)
    return frame(v(0,0,0),X,v(0,ca,sa),v(0,-sa,ca))
        *frame(v(0,0,0),v(cb,0,-sb),Y,v(sb,0,cb))
        *frame(v(0,0,0),v(cc,sc,0),v(-sc,cc,0),Z)
end
function CFrame.fromRotationBetweenVectors(a,b)
    local axis=a:Cross(b)
    local sine,cosine=axis.Magnitude,a:Dot(b)
    if sine<1e-8 then assert(cosine>0);return CFrame.identity end
    axis=axis.Unit
    local function rotate(q) return q*cosine+axis:Cross(q)*sine+axis*(axis:Dot(q)*(1-cosine)) end
    return frame(v(0,0,0),rotate(X),rotate(Y),rotate(Z))
end

Enum={HumanoidRigType={R6=6}}
local items,motors={},{}
local function part(name,anchored)
    local object={Name=name,CFrame=CFrame.identity,Anchored=anchored,Size=v(1,2,1),IsA=function(_,c) return c=="BasePart" end}
    items[name]=object
    return object
end
local root,torso=part("HumanoidRootPart",true),part("Torso",false)
local function link(parent,child,c0,c1)
    table.insert(motors,{Part0=parent,Part1=child,C0=c0,C1=c1,Transform=CFrame.identity,Enabled=true,IsA=function(_,c) return c=="Motor6D" end})
end
link(root,torso,CFrame.identity,CFrame.identity)
link(torso,part("Head"),CFrame.new(0,1,0),CFrame.new(0,-.5,0))
for _,side in ipairs({"Left","Right"}) do
    local sign=side=="Left" and -1 or 1
    local axes=CFrame.Angles(0,sign*math.pi/2,0)
    link(torso,part(side.." Arm"),CFrame.new(sign, .5, 0)*axes,CFrame.new(-sign*.5, .5, 0)*axes)
    link(torso,part(side.." Leg"),CFrame.new(sign, -1, 0)*axes,CFrame.new(sign*.5, 1, 0)*axes)
end
local actor={FindFirstChild=function(_,name) return items[name] end,
    FindFirstChildOfClass=function() return {RigType=6} end,GetDescendants=function() return motors end}
`;

test('assembled R6 reaches its end mark and keeps planted soles above ground', () => {
  const check = `
local rig=Motion.bind(actor)
for _,distance in ipairs({.5,4.8,12}) do
    local walk=Motion.planWalk(v(5,4,2),v(5+distance,4,2),5,rig.legLength)
    local still=rig:walk(walk,0)
    local stopped=rig:walk(walk,walk.duration)
    assert(math.abs(still.root.Position.X-5)<1e-6 and math.abs(stopped.root.Position.X-5-distance)<1e-6)
    local differentPoses=0
    for frameIndex=0,240 do
        local t=walk.duration*frameIndex/240
        local pose=rig:walk(walk,t)
        local _,_,_,_,leftLift,rightLift=walk.sample(t)
        assert(math.min(leftLift,rightLift)==0)
        local low=math.huge
        for _,key in ipairs({"leftLeg","rightLeg"}) do
            local leg=rig.joints[key]
            local frame=pose.torso*pose[key]*leg.c1:Inverse()
            for _,edge in ipairs({-.5,.5}) do
                local point=frame*CFrame.new(0,-1,edge)
                assert(point.Y>=4-1e-6)
                low=math.min(low,point.Y)
            end
            assert((pose[key].Position-leg.c0.Position).Magnitude<.6, "Hip socket changed excessively")
        end
        assert(math.abs(low-4)<1e-6)
        if math.abs(pose.leftArm.y.Z-still.leftArm.y.Z)>.05 then differentPoses=differentPoses+1 end
    end
    assert(differentPoses>0)
    local shoulder=(stopped.torso*stopped.rightArm).Position
    local outOfReach=shoulder+v(.6,.6,-3)
    local bind=stopped.rightArm.Position
    local hand,miss=rig:reach(stopped,"right",outOfReach,1)
    assert(miss>1)
    assert((stopped.rightArm.Position-bind).Magnitude<1e-6)
    assert((hand.Position-shoulder):Cross(outOfReach-shoulder).Magnitude<1e-6)
    rig:apply(stopped)
    assert(root.CFrame==stopped.root and motors[1].Enabled)
    rig:restore()
    assert(root.CFrame==CFrame.identity and motors[1].Enabled)
end
`;
  const { lua, lauxlib, lualib, to_luastring, to_jsstring } = fengari;
  const state = lauxlib.luaL_newstate();
  try {
    lualib.luaL_openlibs(state);
    const status = lauxlib.luaL_dostring(state, to_luastring(`${fixture}\nlocal Motion=(function()\n${source}\nend)()\n${check}`));
    assert.equal(status, lua.LUA_OK, status === lua.LUA_OK ? undefined : to_jsstring(lua.lua_tostring(state, -1)));
  } finally { lua.lua_close(state); }
  assert.match(r6MotionCode().install_code, /different module already uses this name/);
});
