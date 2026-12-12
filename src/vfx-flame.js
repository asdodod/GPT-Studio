const levels={low:{sites:2,rate:5,glints:0},medium:{sites:3,rate:6,glints:1},high:{sites:4,rate:7,glints:2}};
export function flameReference({flame_texture,glint_texture='',color='#d9f6ff',scale=1,quality='medium'}={}){
 const id=value=>typeof value==='string'&&/^(?:rbxassetid:\/\/[1-9][0-9]{0,15}|rbxasset:\/\/textures\/gpt-studio\/[a-f0-9]{64}\.png)$/.test(value);
 if(!id(flame_texture)||(glint_texture&&!id(glint_texture))||!Object.hasOwn(levels,quality)||!/^#[0-9a-f]{6}$/i.test(color)||!Number.isFinite(scale)||scale<.25||scale>4)throw new Error('Use actual uploaded flame/glint IDs, #RRGGBB, known quality and scale .25-4');
 const b=levels[quality],rgb=color.slice(1).match(/../g).map(v=>parseInt(v,16));
 const code=`-- Original client-side blade fire. Supply real local blade offsets, not world positions.
local RunService=game:GetService("RunService")
local VFX={}; local active=0
local COLOR=Color3.fromRGB(${rgb.join(',')}); local SCALE=${scale}
function VFX.Attach(blade,baseOffset,tipOffset)
 assert(RunService:IsClient(),"Attach blade fire from a client script")
 assert(typeof(blade)=="Instance" and blade:IsA("BasePart"),"Use the actual blade BasePart")
 assert(typeof(baseOffset)=="Vector3" and typeof(tipOffset)=="Vector3","Use local blade endpoints")
 local delta=tipOffset-baseOffset;local length=delta.Magnitude
 assert(length>.1 and length<40*SCALE,"Check blade endpoints and units")
 if active>=4 then return nil,"budget" end
 active=active+1
 local owned={};local stopped=false;local connection
 local function own(o) table.insert(owned,o);return o end
 local function stop()
  if stopped then return end;stopped=true;active=math.max(0,active-1)
  if connection then connection:Disconnect();connection=nil end
  for _,o in ipairs(owned) do o:Destroy() end
 end
 local up=delta.Unit;local hint=math.abs(up:Dot(Vector3.new(0,1,0)))>.95 and Vector3.new(1,0,0) or Vector3.new(0,1,0)
 local right=hint:Cross(up).Unit;local back=right:Cross(up).Unit
 for i=1,${b.sites} do
  local u=(i-.6)/${b.sites};local a=own(Instance.new("Attachment"));a.Name="GPTStudioBladeFire"
  a.CFrame=CFrame.fromMatrix(baseOffset+delta*u,right,up,back);a.Parent=blade
  local fire=Instance.new("ParticleEmitter");fire.Name="RisingFlame";fire.Texture=${JSON.stringify(flame_texture)}
  fire.Orientation=Enum.ParticleOrientation.FacingCamera;fire.EmissionDirection=Enum.NormalId.Top
  fire.Color=ColorSequence.new(Color3.fromRGB(250,253,255),COLOR)
  fire.LightEmission=1;fire.LightInfluence=0;fire.Brightness=1.15
  fire.Rate=${b.rate};fire.Lifetime=NumberRange.new(.22,.4);fire.Speed=NumberRange.new(1.1*SCALE,2.8*SCALE)
  fire.SpreadAngle=Vector2.new(8,8);fire.Drag=.6;fire.VelocityInheritance=.15;fire.LockedToPart=true
  fire.Rotation=NumberRange.new(-9,9);fire.RotSpeed=NumberRange.new(-12,12)
  fire.Size=NumberSequence.new({NumberSequenceKeypoint.new(0,.28*SCALE),NumberSequenceKeypoint.new(.25,.72*SCALE),NumberSequenceKeypoint.new(1,.12*SCALE)})
  fire.Squash=NumberSequence.new(.45)
  fire.Transparency=NumberSequence.new({NumberSequenceKeypoint.new(0,1),NumberSequenceKeypoint.new(.15,.45),NumberSequenceKeypoint.new(.6,.65),NumberSequenceKeypoint.new(1,1)})
  fire.Parent=a
  ${glint_texture&&b.glints?`if i==1 then
   local glint=Instance.new("ParticleEmitter");glint.Name="RareGlint";glint.Texture=${JSON.stringify(glint_texture)}
   glint.Color=ColorSequence.new(COLOR);glint.LightEmission=1;glint.LightInfluence=0;glint.Rate=${b.glints}
   glint.Lifetime=NumberRange.new(.12,.22);glint.Speed=NumberRange.new(.3*SCALE,1*SCALE)
   glint.SpreadAngle=Vector2.new(30,30);glint.Size=NumberSequence.new({NumberSequenceKeypoint.new(0,.12*SCALE),NumberSequenceKeypoint.new(.2,.25*SCALE),NumberSequenceKeypoint.new(1,0)})
   glint.Transparency=NumberSequence.new({NumberSequenceKeypoint.new(0,1),NumberSequenceKeypoint.new(.2,.15),NumberSequenceKeypoint.new(1,1)});glint.Parent=a
  end`:''}
 end
 connection=blade.AncestryChanged:Connect(function() if not blade:IsDescendantOf(game) then stop() end end)
 return {Stop=stop}
end
function VFX.ActiveCount() return active end
return VFX
`;
 return {status:'recipe_only',code,budget:{sites:b.sites,ratePerSite:b.rate,glintsPerSecond:b.glints,maxWeapons:4,lifetimeMax:.4},usage:'Install as your own client ModuleScript, call VFX.Attach(actualBladePart, localBaseVector, localTipVector). Keep the returned handle and call Stop on unequip, cancellation and respawn. Determine actual blade endpoints and width; these controls are a bounded starting point. No instances created or movement verified yet.',review:['Match stretched upward fire tongues from the supplied reference; no orbit rings.','Inspect camera-facing particles from front/side and player distance; adjust Squash/width to the real blade.','Keep the cutting edge readable, avoid continuous white bloom and star spam.','Check unequip, respawn, repeated Attach/Stop and moving-weapon trails. The fire does not create gameplay logic.']};
}
