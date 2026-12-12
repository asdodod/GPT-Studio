// Original bounded read-only route/support diagnostics for large environments.
// Spatial bounds are candidates, not exact mesh occupancy or humanoid pathfinding.
const quote=s=>'"'+Buffer.from(s,'utf8').toString('hex').match(/../g).map(n=>'\\'+String(parseInt(n,16)).padStart(3,'0')).join('')+'"';
const exactPath=p=>typeof p==='string'&&p.length<=300&&p.split('.').every(s=>/^[\p{L}\p{N}_ -]+$/u.test(s));
const vec=v=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<=100000);
export function placementAuditCode({root='Workspace',routes=[],support_paths=[],overlap_pairs=[],max_samples=256}={}){
 if(!exactPath(root)||!Number.isInteger(max_samples)||max_samples<8||max_samples>512||!Array.isArray(routes)||routes.length>12||!Array.isArray(support_paths)||support_paths.length>32||support_paths.some(p=>!exactPath(p))||!Array.isArray(overlap_pairs)||overlap_pairs.length>64||overlap_pairs.some(p=>!p||!exactPath(p.a)||!exactPath(p.b)||p.a===p.b))throw new Error('Invalid root, route/support/overlap budget or exact paths');
 if(!routes.length&&!support_paths.length&&!overlap_pairs.length)throw new Error('Supply actual routes, support targets or neighboring overlap pairs');
 const normalized=routes.map(r=>({width:6,height:7,step:1.5,max_drop:4,spacing:4,...r}));
 for(const [i,r] of normalized.entries()){
  const prefix='Route '+(i+1)+': ';
  if(typeof r.name!=='string'||!r.name.trim()||r.name.length>120)throw new Error(prefix+'provide a name up to 120 characters');
  if(!Array.isArray(r.points)||r.points.length<2||r.points.length>32||r.points.some(p=>!vec(p)))throw new Error(prefix+'provide 2–32 finite XYZ points at intended feet height');
  for(const [key,min,max] of [['width',2,32],['height',3,20],['step',.1,4],['spacing',.25,8]])if(!Number.isFinite(r[key])||r[key]<min||r[key]>max)throw new Error(prefix+key+' must be '+min+'–'+max+' studs');
  if(r.step>=r.height)throw new Error(prefix+'step must be lower than body height');
  if(!Number.isFinite(r.max_drop)||r.max_drop<r.step||r.max_drop>16)throw new Error(prefix+'max_drop must be between step and 16 studs');
 }
 const config={root,routes:normalized,support_paths,overlap_pairs,max_samples};
 return `local Http=game:GetService("HttpService")
local config=Http:JSONDecode(${quote(JSON.stringify(config))})
local function resolve(path)
 local node=game
 for name in string.gmatch(path,"[^%.]+")do if name~="game"then node=node and node:FindFirstChild(name)end end
 assert(node,"Missing exact instance: "..path);return node
end
assert(not game:GetService("RunService"):IsRunning(),"Read-only placement audit requires Edit mode; play state was not changed")
local root=resolve(config.root)
assert(root==workspace or root:IsDescendantOf(workspace),"Audit root must be in Workspace")
local ray=RaycastParams.new();ray.FilterType=Enum.RaycastFilterType.Include;ray.FilterDescendantsInstances={root,workspace.Terrain};ray.RespectCanCollide=true;ray.IgnoreWater=true
local overlap=OverlapParams.new();overlap.FilterType=Enum.RaycastFilterType.Include;overlap.FilterDescendantsInstances={root};overlap.RespectCanCollide=true;overlap.MaxParts=32
local function vector(a)return Vector3.new(a[1],a[2],a[3])end
local function xyz(p)return {p.X,p.Y,p.Z}end
local result={scope="Read-only sampled route/support and neighboring envelope candidates; not full-map coverage, exact mesh occupancy, art scoring or runtime navigation.",routes={},supports={},overlaps={},samples=0,truncated=false}
local up=Vector3.new(0,1,0)
for _,route in ipairs(config.routes)do
 local report={name=route.name,gaps={},height_changes={},clearance_candidates={},sampled=0}
 local previousGround=nil
 for index=1,#route.points-1 do
  local a,b=vector(route.points[index]),vector(route.points[index+1]);local delta=b-a
  local flat=Vector3.new(delta.X,0,delta.Z);local forward=flat.Magnitude>.001 and flat.Unit or Vector3.new(0,0,-1)
  local side=Vector3.new(-forward.Z,0,forward.X);local steps=math.max(1,math.ceil(delta.Magnitude/route.spacing))
  for sample=index==1 and 0 or 1,steps do
   if result.samples>=config.max_samples then result.truncated=true;break end
   result.samples=result.samples+1;report.sampled=report.sampled+1
   local point=a:Lerp(b,sample/steps)
   local centerHit=nil
   for _,offset in ipairs({0,-route.width*.45,route.width*.45})do
    local foot=point+side*offset
    local hit=workspace:Raycast(foot+up*(route.step+.25),-up*(route.step+.25+route.max_drop),ray)
    if offset==0 then centerHit=hit end
    if not hit then if #report.gaps<24 then table.insert(report.gaps,{at=xyz(foot),reason="no collidable support within drop budget"})end
    elseif math.abs(hit.Position.Y-foot.Y)>route.step then if #report.height_changes<24 then table.insert(report.height_changes,{at=xyz(foot),ground=xyz(hit.Position),reason="support differs from intended feet height"})end end
   end
   if centerHit then
    if previousGround and math.abs(centerHit.Position.Y-previousGround.Y)>route.step and #report.height_changes<24 then table.insert(report.height_changes,{at=xyz(point),reason="sampled step/drop exceeds budget; inspect stairs or use closer waypoints"})end
    previousGround=centerHit.Position
    local center=centerHit.Position+up*((route.height+route.step)/2+.05)
    local box=CFrame.lookAt(center,center+forward)
    local blockers={}
    for _,part in ipairs(workspace:GetPartBoundsInBox(box,Vector3.new(route.width,math.max(.1,route.height-route.step),math.min(route.spacing,4)),overlap))do
     if part~=centerHit.Instance and part.CanCollide then
      local half=part.Size*.5;local cf=part.CFrame
      local top=cf.Position.Y+math.abs(cf.RightVector.Y)*half.X+math.abs(cf.UpVector.Y)*half.Y+math.abs(cf.LookVector.Y)*half.Z
      if top>centerHit.Position.Y+route.step+.05 then table.insert(blockers,part:GetFullName())end
     end
    end
    if #blockers>0 and #report.clearance_candidates<24 then table.insert(report.clearance_candidates,{at=xyz(centerHit.Position),parts=blockers,note="Bounding-box candidates; inspect openings/mesh shape, do not auto-delete"})end
   else previousGround=nil end
  end
  if result.truncated then break end
 end
 table.insert(result.routes,report)
 if result.truncated then break end
end
for _,path in ipairs(config.support_paths)do
 local asset=resolve(path);assert(asset==root or asset:IsDescendantOf(root),"Support target must be inside audit root");local cf,size
 if asset:IsA("Model")then cf,size=asset:GetBoundingBox()elseif asset:IsA("BasePart")then cf,size=asset.CFrame,asset.Size else error("Support target must be Model/BasePart: "..path)end
 local supportRay=RaycastParams.new();supportRay.FilterType=Enum.RaycastFilterType.Exclude;supportRay.FilterDescendantsInstances={asset};supportRay.RespectCanCollide=true;supportRay.IgnoreWater=true
 local base=cf.Position.Y-math.abs(cf.RightVector.Y)*size.X/2-math.abs(cf.UpVector.Y)*size.Y/2-math.abs(cf.LookVector.Y)*size.Z/2
 local hits={};local missing=0
 for _,offset in ipairs({{0,0},{-.4,-.4},{-.4,.4},{.4,-.4},{.4,.4}})do
  local projected=cf:PointToWorldSpace(Vector3.new(size.X*offset[1],0,size.Z*offset[2]))
  local point=Vector3.new(projected.X,base+.5,projected.Z)
  local hit=workspace:Raycast(point,-up*4.5,supportRay)
  if not hit then missing=missing+1 end
  table.insert(hits,{at=xyz(point),ground=hit and xyz(hit.Position)or nil,gap=hit and base-hit.Position.Y or nil})
 end
 table.insert(result.supports,{path=path,missing=missing,probes=hits,note="Bounding-base samples; overhangs/arches/rotated assets need visual interpretation"})
end
local function bounds(path)
 local o=resolve(path);assert(o==root or o:IsDescendantOf(root),"Overlap target must be in audit root")
 if o:IsA("Model")then local cf,size=o:GetBoundingBox();return cf,size end
 assert(o:IsA("BasePart"),"Overlap target must be Model/BasePart");return o.CFrame,o.Size
end
local function envelopeOverlap(a,sa,b,sb)
 local aa={a.RightVector,a.UpVector,a.LookVector};local bb={b.RightVector,b.UpVector,b.LookVector};local axes={aa[1],aa[2],aa[3],bb[1],bb[2],bb[3]}
 for _,x in ipairs(aa)do for _,y in ipairs(bb)do local cross=x:Cross(y);if cross.Magnitude>.00001 then table.insert(axes,cross.Unit)end end end
 local function radius(cf,size,axis)return (math.abs(cf.RightVector:Dot(axis))*size.X+math.abs(cf.UpVector:Dot(axis))*size.Y+math.abs(cf.LookVector:Dot(axis))*size.Z)/2 end
 local delta=b.Position-a.Position
 for _,axis in ipairs(axes)do if math.abs(delta:Dot(axis))>=radius(a,sa,axis)+radius(b,sb,axis)-.005 then return false end end
 return true
end
for _,pair in ipairs(config.overlap_pairs)do
 local a,sa=bounds(pair.a);local b,sb=bounds(pair.b)
 table.insert(result.overlaps,{a=pair.a,b=pair.b,bounds_overlap=envelopeOverlap(a,sa,b,sb),note="Oriented envelope candidate only; hollow interiors, openings, stairs and intentional concealed joints require inspection"})
end
return Http:JSONEncode(result)`;
}
