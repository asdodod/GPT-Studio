local http=game:GetService("HttpService")
local players=game:GetService("Players")
local lighting=game:GetService("Lighting")
local cam=workspace.CurrentCamera
local opts=http:JSONDecode(OPTIONS)
local root=Instance.new("Model")
root.Name=TOKEN
local pivot=opts.anchor and CFrame.new(unpack(opts.anchor))*CFrame.Angles(0,math.rad(opts.facing),0) or CFrame.new(0,12000,0)
local function prop(v)
    local part=Instance.new("Part")
    part.Anchored=true
    part.CanCollide=false
    part.Size=Vector3.new(unpack(v.size))
    part.Color=Color3.fromHex(v.color)
    part.CFrame=pivot*CFrame.new(unpack(v.position))*CFrame.Angles(math.rad(v.rotate[1]),math.rad(v.rotate[2]),math.rad(v.rotate[3]))
    part.TopSurface=v.studs and Enum.SurfaceType.Studs or Enum.SurfaceType.Smooth
    part.BottomSurface=Enum.SurfaceType.Smooth
    part.Material=Enum.Material.SmoothPlastic
    part.Parent=root
end
local rig,sourceName
local applied={}
if opts.autoAvatar then
    -- Resolve the selection in the same call that clones it. Paths alone
    -- cannot distinguish two actors with the same name.
    local candidate
    local function consider(model)
        if model and model:IsA("Model") and model:IsDescendantOf(workspace)
           and model:FindFirstChildOfClass("Humanoid") and model:FindFirstChild("HumanoidRootPart") then
            assert(not candidate or candidate==model,"Ambiguous avatar. Specify a target or select one character.")
            candidate=model
            return true
        end
    end
    local ok,selected=pcall(function() return game:GetService("Selection"):Get() end)
    if ok then
        for _,obj in ipairs(selected) do
            while obj and obj~=workspace do
                if consider(obj) then break end
                obj=obj.Parent
            end
        end
    end
    if not candidate then
        for _,obj in ipairs(workspace:GetDescendants()) do
            if obj:IsA("Humanoid") then consider(obj.Parent) end
        end
    end
    assert(candidate,"No avatar in Workspace. Provide the intended Roblox username, userId or Studio model.")
    sourceName=candidate:GetFullName()
    rig=assert(candidate:Clone(),"Cannot clone selected avatar")
elseif opts.target then
    local item=workspace
    for _,name in ipairs(opts.target) do
        local found
        for _,obj in ipairs(item:GetChildren()) do
            if obj.Name==name then assert(not found,"Ambiguous object") found=obj end
        end
        item=assert(found,"Object not found")
    end
    assert(item:IsA("Model") or item:IsA("BasePart"),"Select a Model or BasePart")
    sourceName=item:GetFullName()
    rig=assert(item:Clone(),"Cannot clone")
elseif opts.username or opts.userId then
    local id=opts.userId or players:GetUserIdFromNameAsync(opts.username)
    sourceName=tostring(id)
    local desc=players:GetHumanoidDescriptionFromUserIdAsync(id)
    rig=players:CreateHumanoidModelFromDescriptionAsync(desc,Enum.HumanoidRigType[opts.rig])
end
if rig then
    if opts.avatar then
        assert(rig:IsA("Model") and rig:FindFirstChildOfClass("Humanoid") and rig:FindFirstChild("HumanoidRootPart"),"Select a Roblox avatar with a Humanoid and HumanoidRootPart")
        if opts.action and opts.action~="keep" then
            local jump=opts.action=="leap"
            local run=opts.action=="run"
            local r6=rig:FindFirstChildOfClass("Humanoid").RigType==Enum.HumanoidRigType.R6
            local angles={
                Neck={jump and 18 or run and 12 or 4,-16,-6},
                RightShoulder={jump and 119 or run and 82 or 9,1,jump and 26 or 10},
                LeftShoulder={jump and -18 or run and -53 or -8,0,jump and -60 or -12},
                RightHip={jump and -24 or run and -39 or -4,8,jump and 19 or 6},
                LeftHip={jump and 84 or run and 55 or 7,-8,-9},
            }
            angles[r6 and "RootJoint" or "Waist"]={jump and -23 or run and -16 or -4,12,jump and 15 or 5}
            if not r6 then
                angles.RightElbow={run and 48 or 15,0,0}
                angles.LeftElbow={run and 67 or 23,0,0}
                angles.RightKnee={run and -45 or -12,0,0}
                angles.LeftKnee={jump and -30 or -12,0,0}
            end
            for _,joint in ipairs(rig:GetDescendants()) do
                local key=string.gsub(joint.Name," ","")
                if (joint:IsA("Motor6D") or joint:IsA("AnimationConstraint")) and angles[key]
                   and not opts.pose[key] and not opts.pose[joint.Name] then opts.pose[key]=angles[key] end
            end
        end
    end
    local parts=rig:GetDescendants()
    table.insert(parts,rig)
    for _,obj in ipairs(parts) do
        if obj:IsA("LuaSourceContainer") or obj:IsA("BillboardGui") or obj:IsA("Highlight") or obj:IsA("SelectionBox") then obj:Destroy()
        elseif obj:IsA("BasePart") then obj.Anchored=true
        elseif obj:IsA("Humanoid") then obj.DisplayDistanceType=Enum.HumanoidDisplayDistanceType.None end
    end
    if opts.plate then
        rig:PivotTo(rig:GetPivot()+Vector3.new(0,12000,0))
    else
        rig:PivotTo(pivot)
    end
    local done={}
    local function rotation(joint)
        local key=string.gsub(joint.Name," ","")
        local a=opts.pose[joint.Name] or opts.pose[key]
        if not a then return CFrame.identity end
        applied[key]=true
        return CFrame.Angles(math.rad(a[1]),math.rad(a[2]),math.rad(a[3]))
    end
    local function offset(joint,cf)
        local delta=rotation(joint)
        -- Legacy R6 motor bases differ on opposite sides. New avatar poses
        -- use parent axes so positive X swings either arm toward -Z.
        if opts.avatar then return CFrame.new(cf.Position)*delta*cf.Rotation end
        return cf*delta
    end
    local function pose(part)
        if done[part] then return end
        done[part]=true
        for _,joint in ipairs(parts) do
            if joint:IsA("AnimationConstraint") and joint.Attachment0 and joint.Attachment1 and joint.Attachment0.Parent==part then
                local child=joint.Attachment1.Parent
                child.CFrame=part.CFrame*offset(joint,joint.Attachment0.CFrame)*joint.Attachment1.CFrame:Inverse()
                pose(child)
            elseif joint:IsA("JointInstance") and joint.Part0==part and joint.Part1 then
                joint.Part1.CFrame=part.CFrame*offset(joint,joint.C0)*joint.C1:Inverse()
                pose(joint.Part1)
            elseif joint:IsA("Weld") and joint.Part1==part and joint.Part0 and joint.Name=="AccessoryWeld" then
                joint.Part0.CFrame=part.CFrame*joint.C1*joint.C0:Inverse()
            end
        end
    end
    if not opts.plate and rig:FindFirstChild("HumanoidRootPart") and (not opts.avatar or next(opts.pose)) then pose(rig.HumanoidRootPart) end
    if opts.avatar then
        for k in pairs(opts.pose) do
            assert(applied[(string.gsub(k," ",""))],"Unknown or disconnected avatar joint: "..k)
        end
    end
    for _,obj in ipairs(parts) do
        if obj:IsA("Constraint") or obj:IsA("JointInstance") or obj:IsA("NoCollisionConstraint") or obj:IsA("WeldConstraint") then obj:Destroy()
        elseif obj:IsA("Attachment") then obj:Destroy() end
    end
    rig.Parent=root
end
for _,v in ipairs(opts.props) do prop(v) end
local function vec(v) return {v.X,v.Y,v.Z} end
local landmarks={}
local center,eye,shot,plateInfo
if opts.scene then
    for _,item in ipairs(workspace:GetChildren()) do
        if #landmarks>=45 then break end
        if item:IsA("Model") or item:IsA("BasePart") then
            table.insert(landmarks,{name=string.sub(item.Name,1,100),position=vec(item:GetPivot().Position)})
        end
    end
    eye=opts.camera and Vector3.new(unpack(opts.camera)) or cam.CFrame.Position
    center=opts.look and Vector3.new(unpack(opts.look)) or eye+cam.CFrame.LookVector*50
    shot=opts.camera and CFrame.lookAt(eye,center) or cam.CFrame
else
local cf,size=root:GetBoundingBox()
center=cf.Position
local radius=size.Magnitude*0.5
assert(radius>0 and radius<200,"Invalid stage size")
local direction=CFrame.Angles(0,math.rad(opts.yaw),0)*CFrame.Angles(math.rad(opts.pitch),0,0)
eye=center+direction.LookVector*radius*opts.distance/math.sin(math.rad(opts.fov*.5))
shot=CFrame.lookAt(eye,center)
if opts.plate or opts.avatar then
    local shift=Vector3.new(0,12000,0)
    local view
    if opts.avatar then
        local aim=opts.look and Vector3.new(unpack(opts.look)) or center-shift
        local pos=opts.camera and Vector3.new(unpack(opts.camera)) or aim+Vector3.new(0,.12,-1)*radius*2.2
        view=CFrame.lookAt(pos,aim)*CFrame.Angles(0,0,math.rad(opts.roll))
    else
        view=CFrame.new(unpack(opts.plate))
    end
    eye=view.Position+shift
    local distance=(center-eye).Magnitude
    assert(distance>0.1,"Actor too close to camera")
    shot=CFrame.lookAt(eye,center)
    local slope=0
    for _,part in ipairs(root:GetDescendants()) do
        if part:IsA("BasePart") and part.Transparency<1 then
            local rel=shot:ToObjectSpace(part.CFrame)
            for i=0,7 do
                local corner=rel*(part.Size*Vector3.new(i%2-.5,math.floor(i/2)%2-.5,math.floor(i/4)-.5))
                assert(corner.Z<-.1,"Actor crosses camera")
                slope=math.max(slope,math.max(math.abs(corner.X),math.abs(corner.Y))/-corner.Z)
            end
        end
    end
    local frameFov=opts.fov
    opts.fov=math.clamp(math.deg(2*math.atan(slope*1.1)),2,100)
    plateInfo={camera={(shot-shift):GetComponents()},fov=opts.fov,depth=distance}
    if opts.avatar then
        local shadows={}
        local humanoid=rig:FindFirstChildOfClass("Humanoid")
        for _,p in ipairs(rig:GetChildren()) do
            if p:IsA("BasePart") and p.Transparency<1 and p.Name~="HumanoidRootPart" then
                local head=p.Name=="Head"
                table.insert(shadows,{name=p.Name,shape=head and "Head" or "Block",actor=true,
                    color=p.Color:ToHex(),material="Plastic",alpha=1-p.Transparency,
                    size=head and vec(Vector3.one*p.Size.Y*1.2) or vec(p.Size),pose={(p.CFrame-shift):GetComponents()}})
            end
        end
        assert(#shadows>0 and #shadows<=64,"Expected visible avatar body parts")
        plateInfo={camera={view:GetComponents()},fov=frameFov,view=plateInfo.camera,captureFov=opts.fov,
            depth=distance,parts=shadows,avatar={source=sourceName,rig=humanoid.RigType.Name,pose=opts.pose,shadowProxies=#shadows}}
    end
end
local back=Instance.new("Part")
back.Name="KeyBackdrop"
back.Size=Vector3.new(1800,1200,1)
back.CFrame=shot*CFrame.new(0,0,-(eye-cf.Position).Magnitude-2*radius)
back.Anchored=true
back.CanCollide=false
back.CastShadow=false
back.Color=Color3.fromHex(opts.key)
back.Material=Enum.Material.Neon
back.Parent=root
end
local atmosphere=lighting:FindFirstChildOfClass("Atmosphere")
root:SetAttribute("eye",cam.CFrame)
root:SetAttribute("focus",cam.Focus)
root:SetAttribute("fov",cam.FieldOfView)
root:SetAttribute("exposure",lighting.ExposureCompensation)
root:SetAttribute("brightness",lighting.Brightness)
if atmosphere then root:SetAttribute("density",atmosphere.Density) end
root.Parent=workspace
task.delay(70,function()
    if root.Parent then RESTORE end
end)
if not plateInfo then shot=shot*CFrame.Angles(0,0,math.rad(opts.roll or 0)) end
cam.CFrame=shot
cam.Focus=CFrame.new(center)
if opts.fov then cam.FieldOfView=opts.fov end
if opts.brightness then lighting.Brightness=opts.brightness end
if opts.exposure then lighting.ExposureCompensation=opts.exposure end
if atmosphere and opts.density then atmosphere.Density=opts.density end
task.wait(.55)
for _,v in ipairs(root:GetDescendants()) do
    if v:IsA("NoCollisionConstraint") or v:IsA("Constraint") or v:IsA("WeldConstraint") then v:Destroy() end
end
task.wait(.2)
return http:JSONEncode({camera_position=vec(eye),look_at_position=vec(center),landmarks=landmarks,plateInfo=plateInfo})
