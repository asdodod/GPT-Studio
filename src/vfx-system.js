const effects={
 parry:{name:'Parry pulse',role:'Confirm a successful deflection, not an attempted input.',attack:.025,release:.32,radius:3.8,arc:Math.PI*2,layers:2},
 impact:{name:'Impact shock',role:'Brief contact point with a directional shock ring and sparse debris sparks.',attack:.02,release:.42,radius:4.6,arc:Math.PI*2,layers:1},
 slash:{name:'Blade arc',role:'Directional crescent synchronized to an animation marker; combine with a short weapon trail.',attack:.035,release:.22,radius:3.4,arc:Math.PI*1.15,layers:2},
 dash:{name:'Dash accent',role:'Brief departure accent; attach a trail to the real moving character instead of faking movement.',attack:.03,release:.25,radius:2.4,arc:Math.PI*1.4,layers:1},
 charge:{name:'Charge pulse',role:'Readable preparation pulse. Trigger the confirmed impact separately at the actual action time.',attack:.14,release:.7,radius:2.6,arc:Math.PI*2,layers:1}
};
const budgets={low:{segments:12,particles:6,concurrent:4,light:false},medium:{segments:20,particles:12,concurrent:6,light:true},high:{segments:28,particles:20,concurrent:8,light:true}};
export function vfxReference({effect='parry',color='#63d9ff',scale=1,quality='medium',spark_texture='',trail_texture=''}={}){
 if(!Object.hasOwn(effects,effect)||!Object.hasOwn(budgets,quality)||typeof color!=='string'||!/^#[a-f\d]{6}$/i.test(color)||!Number.isFinite(scale)||scale<.25||scale>4)throw new Error('Choose a known VFX effect/quality, hex color and scale 0.25–4');
 for(const texture of [spark_texture,trail_texture])if(typeof texture!=='string'||(texture&&!/^(?:rbxassetid:\/\/[1-9][0-9]{0,15}|rbxasset:\/\/textures\/gpt-studio\/[a-f0-9]{64}\.png)$/.test(texture)))throw new Error('Use actual uploaded IDs or content-hashed GPT Studio local preview IDs');
 const p={...effects[effect],spark_texture,trail_texture},b=budgets[quality];
 return {effect,profile:p,quality,budget:b,color,scale,code:moduleCode(p,b,color,scale),usage:'Install as your own client VFX ModuleScript using real Studio tools. Call VFX.Play(CFrame) after the actual gameplay event; orient local XY to the impact/slash plane. Call VFX.BindTrail(part, pointA, pointB, duration) around animation markers, then handle.Stop() to end early. Functions alone do not insert, trigger or test effects. Bloom belongs to the existing lighting direction; this module never edits Lighting.',review:['Read the silhouette against bright and dark actual gameplay backgrounds.','Check onset/contact/fade in motion and alongside several concurrent effects.','Keep opponents, the ball, aiming and HUD readable. A bigger white flash is not better glow.','Verify cleanup, quality limits, repeated activation and respawn. Sound/camera feedback needs existing authorized assets and game settings; never fabricate IDs.'],scope:'Original procedural starter module, not extracted Blade Ball assets or a guarantee of equivalent visual quality.'};
}
function moduleCode(p,b,color,scale){const rgb=color.slice(1).match(/../g).map(v=>parseInt(v,16));return `-- Original, bounded client VFX. No external modules, uploads, gameplay mutation or Lighting edits.
local TweenService=game:GetService("TweenService")
local RunService=game:GetService("RunService")
local VFX={}
local COLOR=Color3.fromRGB(${rgb.join(',')})
local WHITE=Color3.fromRGB(240,250,255)
local SCALE=${scale}
local RELEASE=${p.release}
local MAX_ACTIVE=${b.concurrent}
local active=0
local function scope(duration)
 assert(RunService:IsClient(),"VFX must run on the client after the actual gameplay event")
 if active>=MAX_ACTIVE then return nil end
 local folder=Instance.new("Folder");folder.Name="GPTStudioVFX";folder:SetAttribute("GPTStudioOwned",true);folder.Parent=workspace
 local extras={};local stopped=false;active=active+1
 local function stop()
  if stopped then return end;stopped=true;active=math.max(0,active-1)
  for _,item in ipairs(extras) do item:Destroy() end
  folder:Destroy()
 end
 task.delay(duration,stop)
 return folder,stop,extras
end
local function part(folder,name,size,cf,color,alpha)
 local o=Instance.new("Part");o.Name=name;o.Size=size;o.CFrame=cf;o.Color=color;o.Transparency=alpha or 0
 o.Material=Enum.Material.Neon;o.Anchored=true;o.CanCollide=false;o.CanTouch=false;o.CanQuery=false;o.CastShadow=false;o.Parent=folder;return o
end
local function fade(item,duration,properties)
 local tween=TweenService:Create(item,TweenInfo.new(duration,Enum.EasingStyle.Quad,Enum.EasingDirection.Out),properties);tween:Play()
end
local function ring(folder,cf,radius,width,color,arc,offset)
 local steps=math.max(6,math.floor(${b.segments}*arc/(math.pi*2)))
 for i=1,steps do
  local a=offset+arc*(i-1)/steps;local z=offset+arc*i/steps
  local function pose(r)
   local x=cf:PointToWorldSpace(Vector3.new(math.cos(a)*r,math.sin(a)*r,0))
   local y=cf:PointToWorldSpace(Vector3.new(math.cos(z)*r,math.sin(z)*r,0))
   return CFrame.lookAt((x+y)/2,y),(y-x).Magnitude
  end
  local start,length=pose(radius*.22);local finish,finalLength=pose(radius)
  local segment=part(folder,"Arc",Vector3.new(width,width,math.max(length,.02)),start,color,.15)
  fade(segment,RELEASE,{CFrame=finish,Size=Vector3.new(width*.2,width*.2,math.max(finalLength,.02)),Transparency=1})
 end
end
function VFX.Play(cf)
 assert(typeof(cf)=="CFrame","Pass the actual event CFrame")
 local folder,stop=scope(RELEASE+.55);if not folder then return nil,"budget" end
 local anchor=part(folder,"Emitter",Vector3.new(.05,.05,.05),cf,COLOR,1)
 local attachment=Instance.new("Attachment");attachment.Parent=anchor
 local sparks=Instance.new("ParticleEmitter");sparks.Name="ContactSparks";sparks.Enabled=false;sparks.Rate=0
 sparks.Texture=${JSON.stringify(p.spark_texture||'rbxasset://textures/particles/sparkles_main.dds')}
 sparks.Color=ColorSequence.new(WHITE,COLOR);sparks.LightEmission=1;sparks.LightInfluence=0
 sparks.Lifetime=NumberRange.new(.12,.3);sparks.Speed=NumberRange.new(4*SCALE,11*SCALE)
 sparks.SpreadAngle=Vector2.new(130,130);sparks.Drag=3
 sparks.Size=NumberSequence.new({NumberSequenceKeypoint.new(0,.18*SCALE),NumberSequenceKeypoint.new(1,0)})
 sparks.Transparency=NumberSequence.new({NumberSequenceKeypoint.new(0,.1),NumberSequenceKeypoint.new(.65,.55),NumberSequenceKeypoint.new(1,1)})
 sparks.Parent=attachment
 -- A small bright core plus sparse emissive accents; avoid a screen-filling opaque ball.
 local core=part(folder,"ContactCore",Vector3.new(.28,.28,.28)*SCALE,cf,WHITE,.25);core.Shape=Enum.PartType.Ball
 fade(core,${p.attack+.08},{Size=Vector3.new(.8,.8,.8)*SCALE,Transparency=1})
 ${b.light?'local light=Instance.new("PointLight");light.Color=COLOR;light.Range=7*SCALE;light.Brightness=1.4;light.Shadows=false;light.Parent=anchor;fade(light,.13,{Brightness=0})':'-- Low quality omits dynamic light.'}
 ring(folder,cf,${p.radius}*SCALE,.055*SCALE,COLOR,${p.arc},-.4)
 ${p.layers===2?`ring(folder,cf*CFrame.Angles(0,0,.12),${p.radius*.78}*SCALE,.025*SCALE,WHITE,${p.arc*.85},-.25)`:'-- One ring layer for this event.'}
 sparks:Emit(${b.particles})
 return {Stop=stop}
end
function VFX.BindTrail(movingPart,pointA,pointB,duration)
 assert(typeof(movingPart)=="Instance" and movingPart:IsA("BasePart"),"Bind to an actual moving BasePart")
 assert(typeof(pointA)=="Vector3" and typeof(pointB)=="Vector3" and pointA.Magnitude<=12*SCALE and pointB.Magnitude<=12*SCALE,"Use local attachment offsets")
 assert(type(duration)=="number" and duration>0 and duration<=5,"Trail duration must be 0–5 seconds")
 local folder,stop,extras=scope(duration+.35);if not folder then return nil,"budget" end
 local a=Instance.new("Attachment");a.Name="GPTStudioTrailA";a.Position=pointA;a.Parent=movingPart;table.insert(extras,a)
 local z=Instance.new("Attachment");z.Name="GPTStudioTrailB";z.Position=pointB;z.Parent=movingPart;table.insert(extras,z)
 for _,layer in ipairs({{color=COLOR,width=1,alpha=.5},{color=WHITE,width=.28,alpha=.12}}) do
  local trail=Instance.new("Trail");trail.Name="GPTStudioBladeTrail";trail.Attachment0=a;trail.Attachment1=z
  ${p.trail_texture?'trail.Texture='+JSON.stringify(p.trail_texture)+';trail.TextureMode=Enum.TextureMode.Stretch':''}
  trail.Color=ColorSequence.new(layer.color);trail.LightEmission=1;trail.LightInfluence=0;trail.FaceCamera=true;trail.Lifetime=.16;trail.MinLength=.03
  trail.WidthScale=NumberSequence.new({NumberSequenceKeypoint.new(0,layer.width),NumberSequenceKeypoint.new(1,0)})
  trail.Transparency=NumberSequence.new({NumberSequenceKeypoint.new(0,layer.alpha),NumberSequenceKeypoint.new(1,1)})
  trail.Parent=movingPart;table.insert(extras,trail)
 end
 task.delay(duration,function() for _,item in ipairs(extras) do if item:IsA("Trail") and item.Parent then item.Enabled=false end end end)
 return {Stop=stop}
end
function VFX.ActiveCount() return active end
return VFX
`;}
