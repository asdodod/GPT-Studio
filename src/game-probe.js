import { textLiteral } from './text-literal.js';

const metrics = ['exists','children','value','attribute','text','visible','enabled','health','speed','height','anchored',
  'planarSpeed','cameraDistance','fov','playing','timePosition','canCollide','shown'];
export const journeyStages=['entry','action','recovery','replay'];
const operators = ['eq','gte','lte'];
const label = {type:'string',maxLength:80,minLength:1};
export const gameProbeTool = {
  name:'game_probe_code',
  description:'Generate read-only Luau for an authorized playtest. Execute on the specified side with execute_luau. Use stage and distinct checkpoint names. Roots Workspace, ReplicatedStorage, Players, Teams and client-only LocalPlayer, LocalCharacter, CurrentCamera. cameraDistance measures camera to Focus, shown checks GUI ancestors and nonzero size, playing/timePosition check playback state only. expected is a string. For motion, sample 2–40 times over at most 4 seconds. Each check must pass at all, any or last sample. Set key for attribute. Generation does not run a test.',
  inputSchema:{type:'object',additionalProperties:false,required:['checkpoint','side','checks'],properties:{
    checkpoint:label, side:{type:'string',enum:['Client','Server']},
    stage:{type:'string',enum:journeyStages}, samples:{type:'integer',minimum:1,maximum:40},
    intervalMs:{type:'integer',minimum:50,maximum:500},
    checks:{type:'array',minItems:1,maxItems:16,items:{type:'object',additionalProperties:false,
      required:['path','metric','op','expected'],properties:{
        path:{type:'string',maxLength:250}, metric:{type:'string',enum:metrics},key:label,
        op:{type:'string',enum:operators},expected:{type:'string',maxLength:160},
        at:{type:'string',enum:['all','any','last']}
      }}}
  }}
};
const name=s=>typeof s==='string'&&s.trim().length>0&&s.length<=80;
export function gameProbe({side,checkpoint,checks,stage,samples=1,intervalMs=100}) {
  if(!['Client','Server'].includes(side)||!name(checkpoint)||!Array.isArray(checks)||checks.length<1||checks.length>16)throw Error('Specify side, checkpoint and 1–16 checks');
  if(stage!==undefined&&!journeyStages.includes(stage))throw Error('Invalid journey stage');
  if(!Number.isInteger(samples)||samples<1||samples>40||!Number.isInteger(intervalMs)||intervalMs<50||intervalMs>500||
      (samples-1)*intervalMs>4000)throw Error('Invalid sampling window (max 4 seconds)');
  const list=checks.map(({path,metric,op,key,expected,at})=>{
    if(typeof path!=='string'||path.length>250||!/^(Workspace|ReplicatedStorage|Players|Teams|LocalPlayer|LocalCharacter|CurrentCamera)(\.[^.\x00-\x1f]+){0,20}$/.test(path)
       ||(side==='Server'&&(/^(LocalPlayer|LocalCharacter|CurrentCamera)(\.|$)/.test(path)||['cameraDistance','fov','shown'].includes(metric))))throw Error('Invalid checkpoint path for '+side);
    if(at!==undefined&&!['all','any','last'].includes(at))throw Error('Invalid sampling mode');
    if(!metrics.includes(metric)||!operators.includes(op)||typeof expected!=='string'||expected.length>160||
       (metric==='attribute'&&!name(key)))throw Error('Invalid metric, expected value, attribute key or operator');
    if((op!=='eq'||['speed','height','children','health','planarSpeed','cameraDistance','fov','timePosition'].includes(metric))&&(!expected.trim()||!Number.isFinite(Number(expected))))throw Error('Use a numeric expectation');
    return {path,metric,op,expected,...(metric==='attribute'?{key}:{}),...(at?{at}:{})};
  });
  const encoded=list.map(item=>textLiteral({text:JSON.stringify(item)}).expression);
  const code=`local run = game:GetService("RunService")
assert(run:IsRunning() and run:Is${side}(), "Wrong playtest context")
local http = game:GetService("HttpService")
local roots = {Workspace=workspace,ReplicatedStorage=game:GetService("ReplicatedStorage"),Players=game:GetService("Players"),Teams=game:GetService("Teams")}
roots.LocalPlayer=roots.Players.LocalPlayer
local checks=http:JSONDecode("["..table.concat({${encoded.join(',')}},",").."]")
local function measure(c)
    local path=string.split(c.path,".")
    local node=roots[path[1]]
    for i=2,#path do
        if not node then break end
        local found
        for _,child in ipairs(node:GetChildren()) do
            if child.Name==path[i] then assert(not found,"Ambiguous path") found=child end
        end
        node=found
    end
    local m=c.metric
    if m=="exists" then return node~=nil end
    assert(node,"Missing target")
    if m=="children" then return #node:GetChildren() end
    if m=="attribute" then return node:GetAttribute(c.key) end
    if m=="height" then return node:GetPivot().Position.Y end
    if m=="speed" then return node.AssemblyLinearVelocity.Magnitude end
    if m=="planarSpeed" then
        local v=node.AssemblyLinearVelocity
        return math.sqrt(v.X*v.X+v.Z*v.Z)
    end
    if m=="cameraDistance" then return (node.CFrame.Position-node.Focus.Position).Magnitude end
    if m=="fov" then return node.FieldOfView end
    if m=="canCollide" then return node.CanCollide end
    if m=="playing" then return node.IsPlaying end
    if m=="timePosition" then return node.TimePosition end
    if m=="shown" then
        assert(node:IsA("GuiObject"),"Expected a GuiObject")
        if node.AbsoluteSize.X<=0 or node.AbsoluteSize.Y<=0 then return false end
        while node do
            if node:IsA("GuiObject") and not node.Visible then return false end
            if node:IsA("LayerCollector") and not node.Enabled then return false end
            node=node.Parent
        end
        return true
    end
    return node[({value="Value",text="Text",visible="Visible",enabled="Enabled",health="Health",anchored="Anchored"})[m]]
end
local started=os.clock()
for i=1,${samples} do
    if i>1 then task.wait(${intervalMs/1000}) end
    roots.LocalCharacter=roots.LocalPlayer and roots.LocalPlayer.Character
    roots.CurrentCamera=workspace.CurrentCamera
    local ms=math.floor((os.clock()-started)*1000)
    for _,c in ipairs(checks) do
        local ok,v=pcall(measure,c)
        local number=tonumber(c.expected)
        local pass=false
        if ok and v~=nil then
            if c.op=="eq" then pass=tostring(v)==c.expected
            elseif type(v)=="number" and number then
                pass=(c.op=="gte" and v>=number) or (c.op=="lte" and v<=number)
            end
            if type(v)=="number" and math.abs(v)<math.huge then
                c.min=math.min(c.min or v,v)
                c.max=math.max(c.max or v,v)
            end
        end
        c.actual=string.sub(tostring(v),1,240)
        if i==1 then c.first=c.actual end
        if pass then c.firstPassMs=c.firstPassMs or ms
        elseif not c.firstFailMs then
            c.firstFailMs=ms
            c.firstFailure=c.actual
        end
        if c.at=="last" then c.pass=pass
        elseif c.at=="any" then c.pass=c.firstPassMs~=nil
        else c.pass=c.firstFailMs==nil end
    end
end
local failures=0
for _,c in ipairs(checks) do if not c.pass then failures=failures+1 end end
return http:JSONEncode({kind="game_probe_v1",side="${side}",stage=${stage?'"'+stage+'"':'nil'},samples=${samples},elapsedMs=math.floor((os.clock()-started)*1000),checkpoint=${textLiteral({text:checkpoint}).expression},failures=failures,checks=checks})`;
  return {status:'recipe_only',datamodel_type:side,code};
}
