-- GPT Studio VFX player 1. Original implementation. Client presentation or edit preview.
-- Play(template, CFrame?, {parent?, timeScale?, follow?, offset?}) clones its template.
-- Attributes: EmitDelay, EmitCount, EmitDuration; Start/End mesh pairs use Duration,
-- Easing, EasingDirection, Spin. EffectDuration bounds continuous layers. Max 30s.
-- Handle: time, duration, finished, root, setTimeScale, seekAndHold, freeze, stop,
-- onStep. All steps and owned cleanup use one Heartbeat connection per handle.
local RunService=game:GetService("RunService")
local TweenService=game:GetService("TweenService")
local Player={VERSION=1}
local active=0
local function number(instance,name,default)
 local n=instance:GetAttribute(name)
 if type(n)=="number" and n==n and math.abs(n)<math.huge then return n end
 return default
end
local function all(root)
 local list=root:GetDescendants();table.insert(list,1,root);return list
end
function Player.check(template)
 local problems={};local particles=0
 local list=all(template)
 if #list>512 then table.insert(problems,"Template exceeds 512 instances") end
 for _,v in ipairs(list) do
  for _,name in ipairs({"EmitDelay","EmitCount","EmitDuration","Duration","EffectDuration","Spin"}) do
   local value=v:GetAttribute(name)
   if value~=nil and (type(value)~="number" or value~=value or math.abs(value)==math.huge) then table.insert(problems,v.Name..": invalid numeric attribute "..name) end
  end
  if v:IsA("ParticleEmitter") or v:IsA("Beam") or v:IsA("Trail") or v:IsA("Decal") or v:IsA("Texture") then
   if string.find(v.Texture,"rbxasset://textures/gpt-studio/",1,true)==1 then table.insert(problems,v.Name..": local preview texture; replace before delivery") end
  end
  if v:IsA("BaseScript") or v:IsA("ModuleScript") then table.insert(problems,v.Name..": scripts are excluded from preview clones") end
  if v:IsA("ParticleEmitter") then
   particles=particles+math.clamp(number(v,"EmitCount",0),0,500)
   if v.Texture=="" then table.insert(problems,v.Name..": missing texture") end
   if v.Enabled and number(v,"EmitDuration",nil)==nil and number(template,"EffectDuration",nil)==nil then table.insert(problems,v.Name..": continuous layer defaults to one second; set EffectDuration") end
  elseif v:IsA("Beam") or v:IsA("Trail") then
   if not v.Attachment0 or not v.Attachment1 then table.insert(problems,v.Name..": missing attachment") end
  end
 end
 if particles>2000 then table.insert(problems,"Total burst count exceeds 2000") end
 return problems
end
function Player.Play(template,at,options)
 options=options or {}
 assert(type(options.timeScale or 1)=="number" and (options.timeScale or 1)==(options.timeScale or 1) and (options.timeScale or 1)>=0 and (options.timeScale or 1)<=1,"timeScale must be 0..1")
 assert(not RunService:IsServer() or RunService:IsStudio() and not RunService:IsRunning(),"Play cosmetic effects on the client")
 assert(typeof(template)=="Instance" and (template:IsA("Model") or template:IsA("BasePart")),"Expected Model or BasePart template")
 assert(active<8,"VFX concurrent limit is eight")
 assert(#template:GetDescendants()<512,"Template exceeds instance budget")
 local root=template:Clone()
 assert(root,"Template must be Archivable")
 local entries={};local duration=0;local total=0
 local fallback=math.clamp(number(template,"EffectDuration",1),0.05,30)
 local function prepare()
  for _,v in ipairs(all(root)) do
   if v:IsA("BaseScript") or v:IsA("ModuleScript") then v:Destroy()
   elseif v:IsA("BasePart") then v.Anchored=true;v.CanCollide=false;v.CanTouch=false;v.CanQuery=false;v.CastShadow=false
   end
   if v:IsA("ParticleEmitter") then
    local count=math.clamp(math.floor(number(v,"EmitCount",0)),0,500);total=total+count
    local delay=math.clamp(number(v,"EmitDelay",0),0,30)
    local stream=number(v,"EmitDuration",nil)
    if stream==nil then stream= v.Enabled and count==0 and fallback or 0 end
    stream=math.clamp(stream,0,30-delay)
    local scale=math.clamp(v.TimeScale,0.05,1)
    local lifetime=math.min(v.Lifetime.Max/scale,30)
    total=total+math.min(v.Rate,200)*math.min(stream,lifetime)
    table.insert(entries,{kind="particle",v=v,delay=delay,span=stream,count=count,scale=scale,rate=math.min(v.Rate,200)})
    v.Enabled=false;v:Clear();v.Rate=math.min(v.Rate,200)
    duration=math.max(duration,delay+stream+lifetime)
   elseif v:IsA("Beam") or v:IsA("Trail") then
    local delay=math.clamp(number(v,"EmitDelay",0),0,30)
    local span=math.clamp(number(v,"EmitDuration",v.Enabled and fallback or 0),0,30-delay)
    local trail=v:IsA("Trail")
    table.insert(entries,{kind=trail and "trail" or "beam",v=v,delay=delay,span=span,lifetime=trail and v.Lifetime or 0,speed=not trail and v.TextureSpeed or 0})
    v.Enabled=false;if trail then v:Clear() end
    duration=math.max(duration,delay+span+(trail and v.Lifetime or 0))
   elseif v:IsA("PointLight") or v:IsA("SpotLight") or v:IsA("SurfaceLight") then
    local delay=math.clamp(number(v,"EmitDelay",0),0,30)
    local span=math.clamp(number(v,"EmitDuration",v.Enabled and fallback or 0),0,30-delay)
    table.insert(entries,{kind="light",v=v,delay=delay,span=span,brightness=v.Brightness});v.Enabled=false
    duration=math.max(duration,delay+span)
   elseif v:IsA("Model") or v:IsA("Folder") then
    local a,b=v:FindFirstChild("Start"),v:FindFirstChild("End")
    if a and b and a:IsA("BasePart") and b:IsA("BasePart") then
     local delay=math.clamp(number(v,"EmitDelay",0),0,30)
     local span=math.clamp(number(v,"Duration",0.4),0.001,30-delay)
     local style=Enum.EasingStyle.Quad;local direction=Enum.EasingDirection.Out
     pcall(function()style=Enum.EasingStyle[v:GetAttribute("Easing") or "Quad"];direction=Enum.EasingDirection[v:GetAttribute("EasingDirection") or "Out"] end)
     local decals={}
     for _,d in ipairs(a:GetChildren()) do if d:IsA("Decal") then local endDecal=b:FindFirstChild(d.Name);table.insert(decals,{v=d,a=d.Transparency,b=endDecal and endDecal:IsA("Decal") and endDecal.Transparency or 1}) end end
     local meshA=a:FindFirstChildWhichIsA("SpecialMesh");local meshB=b:FindFirstChildWhichIsA("SpecialMesh")
     table.insert(entries,{kind="mesh",v=a,delay=delay,span=span,a=a.CFrame,b=b.CFrame,sizeA=a.Size,sizeB=b.Size,colorA=a.Color,colorB=b.Color,alphaA=a.Transparency,alphaB=b.Transparency,spin=math.rad(number(v,"Spin",0)),style=style,direction=direction,decals=decals,mesh=meshA,meshA=meshA and meshA.Scale,meshB=meshB and meshB.Scale})
     b.Transparency=1;for _,d in ipairs(b:GetDescendants()) do if d:IsA("Decal") then d.Transparency=1 end end
     a.Transparency=1;duration=math.max(duration,delay+span)
    end
   end
  end
  assert(total<=2000,"Estimated burst and stream particles exceed 2000")
  root.Parent=options.parent or workspace
  if at then root:PivotTo(at) end
  -- Store motion poses after placement so world-space keyframes follow the clone.
  local pivot=root:GetPivot()
  for _,e in ipairs(entries) do if e.kind=="mesh" then e.a=pivot:ToObjectSpace(e.v.CFrame);e.b=pivot:ToObjectSpace(e.v.Parent.End.CFrame) end end
 end
 local ok,err=pcall(prepare);if not ok then root:Destroy();error(err) end
 local h={root=root,time=0,duration=math.min(math.max(duration,number(template,"EffectDuration",0)),30),finished=false,speed=math.clamp(options.timeScale or 1,0,1),warnings=Player.check(template)}
 local connection;local steps={};local target=nil;local freezeUntil=nil;local previousSpeed=1
 active=active+1
 function h:stop()
  if self.finished then return true end
  self.finished=true;if connection then connection:Disconnect() end
  root:Destroy();active=math.max(0,active-1);return true
 end
 function h:setTimeScale(value)
  assert(type(value)=="number" and value==value and value>=0 and value<=1,"timeScale must be 0..1")
  self.speed=value;freezeUntil=nil
 end
 function h:seekAndHold(value)
  assert(type(value)=="number" and value>=self.time and value<=30,"seek only moves forward up to 30s")
  if not self.finished then target=value;self.speed=1 end
 end
 function h:freeze(seconds)
  assert(type(seconds)=="number" and seconds>0 and seconds<=10,"freeze must be 0..10 seconds")
  previousSpeed=self.speed;self.speed=0;freezeUntil=os.clock()+seconds
 end
 function h:onStep(fn)table.insert(steps,fn);return self end
 local function apply()
  for _,e in ipairs(entries) do
   if e.v.Parent then
    local elapsed=h.time-e.delay;local on=elapsed>=0 and elapsed<e.span
    if e.kind=="particle" then
     e.v.TimeScale=e.scale*h.speed;e.v.Enabled=on and h.speed>0
     if elapsed>=0 and not e.fired then e.fired=true;e.v:Emit(e.count) end
    elseif e.kind=="beam" then e.v.Enabled=on;e.v.TextureSpeed=e.speed*h.speed
    elseif e.kind=="trail" then e.v.Enabled=on;e.v.Lifetime=math.clamp(e.lifetime/math.max(h.speed,.001),.001,20)
    elseif e.kind=="light" then e.v.Enabled=on;e.v.Brightness=e.brightness*(1-math.clamp(elapsed/math.max(e.span,.001),0,1))^2
    elseif e.kind=="mesh" then
     local u=math.clamp(elapsed/e.span,0,1);local f=TweenService:GetValue(u,e.style,e.direction)
     e.v.CFrame=root:GetPivot()*e.a:Lerp(e.b,f)*CFrame.Angles(0,e.spin*f,0);e.v.Size=e.sizeA:Lerp(e.sizeB,f);e.v.Color=e.colorA:Lerp(e.colorB,f)
     e.v.Transparency=elapsed<0 and 1 or e.alphaA+(e.alphaB-e.alphaA)*f
     for _,d in ipairs(e.decals) do d.v.Transparency=elapsed<0 and 1 or d.a+(d.b-d.a)*f end
     if e.mesh and e.meshB then e.mesh.Scale=e.meshA:Lerp(e.meshB,f) end
    end
   end
  end
 end
 local applied,failure=pcall(apply);if not applied then h:stop();error(failure) end
 connection=RunService.Heartbeat:Connect(function(dt)
  if not root.Parent then h:stop();return end
  if freezeUntil and os.clock()>=freezeUntil then h.speed=previousSpeed;freezeUntil=nil end
  local nextTime=h.time+dt*h.speed
  if target and nextTime>=target then nextTime=target;target=nil;h.speed=0 end
  local delta=nextTime-h.time;h.time=nextTime
  local success,failure=pcall(function()
   if options.follow and options.follow.Parent then root:PivotTo(options.follow:GetPivot()*(options.offset or CFrame.identity)) end
   apply();for _,fn in ipairs(steps) do fn(h.time,delta) end
  end)
  if not success then warn("GPTVFX: "..tostring(failure));h:stop();return end
  if h.time>=h.duration then h:stop() end
 end)
 return h
end
function Player.ActiveCount()return active end
return Player
