export function lightingAuditCode({ radius = 96, max_sources = 80 } = {}) {
  if (!Number.isFinite(radius) || radius < 16 || radius > 512 || !Number.isInteger(max_sources) || max_sources < 1 || max_sources > 200) throw new Error('Invalid lighting audit bounds');
  return `-- Read-only lighting audit; execute through actual Studio tools. No scene edits.
local Lighting=game:GetService("Lighting")
local world=game:GetService("Workspace")
local camera=world.CurrentCamera
local function read(item,key) local ok,value=pcall(function()return item[key] end);if ok then return value end end
local function scalar(value)
 local kind=typeof(value)
 if kind=="Color3" then return {value.R,value.G,value.B} end
 if kind=="EnumItem" then return tostring(value) end
 if kind=="number" or kind=="boolean" or kind=="string" then return value end
end
local settings={}
for _,key in ipairs({"Ambient","OutdoorAmbient","Brightness","ClockTime","ExposureCompensation","EnvironmentDiffuseScale","EnvironmentSpecularScale","GlobalShadows","ShadowSoftness","LightingStyle","PrioritizeLightingQuality","FogStart","FogEnd","FogColor"}) do settings[key]=scalar(read(Lighting,key)) end
local effects={};local findings={}
local function flag(code,path,message)if #findings<100 then table.insert(findings,{code=code,path=path,message=message}) end end
local effectClasses={BloomEffect=true,ColorCorrectionEffect=true,DepthOfFieldEffect=true,SunRaysEffect=true,Atmosphere=true}
local function inspectEffects(parent,label)
 if not parent then return end
 for _,effect in ipairs(parent:GetChildren()) do if effectClasses[effect.ClassName] then
  local row={class=effect.ClassName,path=effect:GetFullName(),scope=label}
  for _,key in ipairs({"Enabled","Brightness","Contrast","Saturation","TintColor","Intensity","Threshold","Size","Density","Haze","Glare","Color","Decay","Offset","NearIntensity","FarIntensity","FocusDistance","InFocusRadius"}) do row[key]=scalar(read(effect,key)) end
  table.insert(effects,row)
  if row.Enabled~=false and row.class=="ColorCorrectionEffect" and ((row.Brightness or 0)<-.05 or (row.Contrast or 0)>.3) then flag("grading_review",row.path,"Enabled grading may reduce shadow readability; compare actual screenshots") end
 end end
end
inspectEffects(Lighting,"Lighting");inspectEffects(camera,"CurrentCamera")
local items=world:GetDescendants();assert(#items<=250000,"Workspace exceeds the bounded audit size")
local sources={};local totals={all=0,enabled=0,disabled=0,nearbyEnabled=0,nearbyShadowed=0,invalidParents=0}
for index,item in ipairs(items) do
 if index%1000==0 then task.wait() end
 if item.ClassName=="PointLight" or item.ClassName=="SpotLight" or item.ClassName=="SurfaceLight" then
  totals.all=totals.all+1
  local enabled=item.Enabled and item.Brightness>0 and item.Range>0
  if enabled then totals.enabled=totals.enabled+1 else totals.disabled=totals.disabled+1 end
  local parent=item.Parent;local position
  if parent and parent:IsA("Attachment") then position=parent.WorldPosition elseif parent and parent:IsA("BasePart") then position=parent.Position end
  if not position then totals.invalidParents=totals.invalidParents+1;flag("emitter_parent_review",item:GetFullName(),"Light needs a supported BasePart/Attachment parent; inspect actual hierarchy") end
  local distance=position and camera and (position-camera.CFrame.Position).Magnitude or nil
  if distance and distance<=${radius} then
   if enabled then totals.nearbyEnabled=totals.nearbyEnabled+1;if item.Shadows then totals.nearbyShadowed=totals.nearbyShadowed+1 end end
   local row={path=item:GetFullName(),class=item.ClassName,enabled=enabled,distance=distance,brightness=item.Brightness,range=item.Range,shadows=item.Shadows,color=scalar(item.Color),face=scalar(read(item,"Face")),angle=read(item,"Angle")}
   table.insert(sources,row)
  end
 end
end
table.sort(sources,function(a,b)return a.distance<b.distance end)
local omitted=math.max(0,#sources-${max_sources});while #sources>${max_sources} do table.remove(sources) end
local a=Lighting.Ambient;local o=Lighting.OutdoorAmbient
if math.max(a.R,a.G,a.B,o.R,o.G,o.B)<.02 and Lighting.ExposureCompensation<0 then flag("dark_base_review","Lighting","Near-black ambient and negative exposure need deliberate local illumination; inspect required paths, not just emitters") end
return game:GetService("HttpService"):JSONEncode({settings=settings,effects=effects,totals=totals,nearbySources=sources,omittedNearbySources=omitted,radius=${radius},cameraAvailable=camera~=nil,requiresVisualReview=true,illuminationMeasured=false,findings=findings,note="Read-only property inventory. Radius is camera distance, not lit coverage. Counts and ranges do not measure occlusion, lux, performance or beauty. Effects are only direct Lighting/CurrentCamera children; stored presets are excluded."})
`;
}
