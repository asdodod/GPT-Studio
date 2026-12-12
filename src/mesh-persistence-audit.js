// Read-only inspection for the actual selected Edit/Client/Server DataModel.
const quote=s=>'"'+Buffer.from(s,'utf8').toString('hex').match(/../g).map(n=>'\\'+String(parseInt(n,16)).padStart(3,'0')).join('')+'"';
export function meshPersistenceAuditCode({root='Workspace',max_meshes=1024}={}){
 if(typeof root!=='string'||root.length>300||!root.split('.').every(s=>/^[\p{L}\p{N}_ -]+$/u.test(s))||!Number.isInteger(max_meshes)||max_meshes<1||max_meshes>4096)throw new Error('Use an exact root path and max_meshes 1–4096');
 return `local node=game
for name in string.gmatch(${quote(root)},"[^%.]+")do if name~="game"then node=node and node:FindFirstChild(name)end end
assert(node,"Audit root is absent in this DataModel; inspect loading/streaming instead of claiming a match")
local Run=game:GetService("RunService");local CP=game:GetService("ContentProvider")
local report={mode=not Run:IsRunning()and"Edit"or(Run:IsClient()and"Client"or"Server"),meshes=0,missing=0,volatile=0,failed_fetch=0,unknown=0,issues={},truncated=false,issues_truncated=false,scope="Read-only mesh-source/fetch inventory. An Edit-only Object source is not a persistent uploaded asset. URI/fetch status does not prove correct shape, material, runtime replication or visual parity; inspect the actual client too."}
local objects=node:GetDescendants();if node:IsA("MeshPart")or node:IsA("SpecialMesh")then table.insert(objects,1,node)end
local function issue(value)if #report.issues<64 then table.insert(report.issues,value)else report.issues_truncated=true end end
for _,p in ipairs(objects)do
 if p:IsA("MeshPart")or(p:IsA("SpecialMesh")and p.MeshType==Enum.MeshType.FileMesh)then
  if report.meshes>=${max_meshes} then report.truncated=true;break end
  report.meshes=report.meshes+1
  local id=p.MeshId or"";local source="legacy"
  if p:IsA("MeshPart")then local ok,value=pcall(function()return p.MeshContent.SourceType.Name end);source=ok and value or"unavailable"end
  local item={path=p:GetFullName(),source=source,id=id}
  if source=="Object"then
   report.volatile=report.volatile+1;item.kind="volatile_object_source";issue(item)
  elseif source=="None"or id==""then
   if source=="unavailable"then report.unknown=report.unknown+1;item.kind="source_unavailable"else report.missing=report.missing+1;item.kind="missing_mesh_source"end;issue(item)
  else
   local ok,state=pcall(function()return CP:GetAssetFetchStatus(id).Name end)
   item.fetch=ok and state or"unavailable"
   if ok and(state=="Failure"or state=="TimedOut")then report.failed_fetch=report.failed_fetch+1;item.kind="fetch_failed";issue(item)end
  end
 end
end
return game:GetService("HttpService"):JSONEncode(report)`;
}
