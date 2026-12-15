local http=game:GetService("HttpService")
local opts=http:JSONDecode(OPTIONS)
local item=workspace
for _,name in ipairs(opts.path) do
    local found
    for _,obj in ipairs(item:GetChildren()) do
        if obj.Name==name then assert(not found,"Ambiguous GFX stage path") found=obj end
    end
    item=assert(found,"Missing GFX stage")
end
assert(item:IsA("Model") or item:IsA("Folder") or item:IsA("BasePart"),"Select a staged model or folder")
local cam=workspace.CurrentCamera
local actor,autoPath
local list=item:GetDescendants()
if opts.actor then
    actor=workspace
    for _,n in ipairs(opts.actor) do actor=assert(actor:FindFirstChild(n),"Missing appearance model") end
    assert(actor:IsDescendantOf(item) and actor:IsA("Model"),"Choose one actor model under the stage")
elseif opts.autoActor then
    for _,o in ipairs(list) do
        if o:IsA("Humanoid") and o.Parent:IsA("Model") then
            if actor then actor=nil break end
            actor=o.Parent
        end
    end
    if actor then
        local path={}
        local node=actor
        while node~=workspace do
            table.insert(path,1,node.Name)
            node=node.Parent
        end
        autoPath="Workspace."..table.concat(path,".")
    end
end
local cf=opts.camera and CFrame.lookAt(Vector3.new(unpack(opts.camera)),Vector3.new(unpack(opts.look))) or cam.CFrame
cf=cf*CFrame.Angles(0,0,math.rad(opts.roll or 0))
local function vec(v) return {v.X,v.Y,v.Z} end
local function mesh(o,legacy)
    local content=legacy and Content.fromUri(legacy.MeshId) or o.MeshContent
    local editable=game:GetService("AssetService"):CreateEditableMeshAsync(content)
    if not editable then error("mesh unavailable") end
    local ok,geometry=pcall(function()
        local ids=editable:GetVertices()
        local faces=editable:GetFaces()
        assert(#faces>0,"empty mesh")
        assert(#ids<=1800 and #faces<=2600,"mesh budget exceeded")
        local verts,tris,indices={},{},{}
        local scale=legacy and legacy.Scale or o.Size/o.MeshSize
        for i,id in ipairs(ids) do
            indices[id]=i-1
            local p=editable:GetPosition(id)*scale
            verts[i]={math.round(p.X*10000)/10000,math.round(p.Y*10000)/10000,math.round(p.Z*10000)/10000}
        end
        for i,f in ipairs(faces) do
            local tri=editable:GetFaceVertices(f)
            tris[i]={indices[tri[1]],indices[tri[2]],indices[tri[3]]}
        end
        return {vertices=verts,faces=tris}
    end)
    editable:Destroy()
    if not ok then error(geometry) end
    return geometry
end
local meshIssue
local function readMesh(o,legacy)
    local ok,result=pcall(mesh,o,legacy)
    if ok then return result end
    local message=string.lower(tostring(result))
    local reason="read_failed"
    if string.find(message,"no permission",1,true) or string.find(message,"not authorized",1,true) then
        reason="permission_denied"
    elseif string.find(message,"mesh budget exceeded",1,true) then
        reason="transfer_limit"
    elseif string.find(message,"empty mesh",1,true) then
        reason="empty_mesh"
    elseif string.find(message,"mesh unavailable",1,true) then
        reason="unavailable"
    end
    local accessory=o:FindFirstAncestorWhichIsA("Accessory")
    meshIssue={part=string.sub(o.Name,1,60),accessory=accessory and string.sub(accessory.Name,1,60) or nil,reason=reason}
end
local parts={}
local skipped={}
table.insert(list,item)
local count=0
local costume=false
local function skip(o,kind)
    if actor and o:IsDescendantOf(actor) and not o:IsA("Light") and not o:IsA("Highlight") then costume=true end
    if #skipped<15 then table.insert(skipped,{string.sub(o.Name,1,60),kind}) end
    count+=1
end
local cursor=opts.cursor
while cursor<=#list and cursor<opts.cursor+80 do
    local o=list[cursor]
    cursor+=1
    if o:IsA("BasePart") and o.Transparency<1 then
        local shape=o:IsA("Part") and o.Shape.Name or o.ClassName
        local geometry
        local legacy=o:FindFirstChildWhichIsA("DataModelMesh")
        local pose=o.CFrame
        local size=o.Size
        if legacy and legacy:IsA("SpecialMesh") and legacy.MeshType==Enum.MeshType.Head then
            shape="Head"
            pose=pose*CFrame.new(legacy.Offset)
            size=Vector3.new(o.Size.Y*legacy.Scale.X,o.Size.Y,o.Size.Y*legacy.Scale.Z)
        elseif legacy and legacy:IsA("SpecialMesh") and legacy.MeshType==Enum.MeshType.FileMesh then
            geometry=readMesh(o,legacy)
            shape="MeshPart"
            pose=pose*CFrame.new(legacy.Offset)
            if legacy.TextureId~="" then skip(o,"Texture") end
        elseif legacy then shape="LegacyMesh"
        elseif shape=="MeshPart" then
            geometry=readMesh(o)
            if o.TextureID~="" then skip(o,"Texture") end
        end
        if shape=="Block" or shape=="Head" or shape=="WedgePart" or shape=="Wedge" or shape=="Cylinder" or shape=="Ball" or geometry then
            table.insert(parts,{name=string.sub(o.Name,1,75),pose={pose:GetComponents()},size=vec(size),shape=shape,
                actor=actor and o:IsDescendantOf(actor) or nil,material=o.Material.Name,color=o.Color:ToHex(),alpha=1-o.Transparency,geometry=geometry})
        else skip(o,shape) end
        if shape=="MeshPart" then break end
    elseif o:IsA("Decal") or o:IsA("SurfaceAppearance") or o:IsA("LayerCollector") or o:IsA("Clothing") or o:IsA("ParticleEmitter") or o:IsA("Beam") or o:IsA("Trail") or o:IsA("Light") or o:IsA("Highlight") then
        skip(o,o.ClassName)
    end
end
return http:JSONEncode({camera={cf:GetComponents()},fov=opts.fov or cam.FieldOfView,parts=parts,nextIndex=cursor,total=#list,missing=count,examples=skipped,meshIssue=meshIssue,autoActor=costume and autoPath or nil})
