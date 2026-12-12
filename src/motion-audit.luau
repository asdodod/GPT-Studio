local run = game:GetService("RunService")
local http = game:GetService("HttpService")
local config = http:JSONDecode(__GPT_STUDIO_CONFIG__)
assert(run:IsRunning() and run:IsClient(), "Run this audit in the playing Client DataModel")

local function resolve(path)
    local node = game
    for name in string.gmatch(path, "[^%.]+") do
        if name ~= "game" then node = node and node:FindFirstChild(name) end
    end
    assert(node and (node == workspace or node:IsDescendantOf(workspace)), "Missing exact client instance: " .. path)
    return node
end

local omitted = {}
for _, path in ipairs(config.ignore) do table.insert(omitted, resolve(path)) end
local function inList(part, roots)
    for _, root in ipairs(roots) do
        if part == root or part:IsDescendantOf(root) then return true end
    end
    return false
end
local function visible(part)
    return (1-part.Transparency)*(1-part.LocalTransparencyModifier) > .05 and not inList(part, omitted)
end

local actors, actorModels = {}, {}
local result = {
    status = "sampled", audit = "gpt_studio_motion_v1", samples = 0, camera_samples = 0, set_query_limit_hits = 0,
    issues = {}, dropped_issues = 0, walks = {}, contacts = {}, rig_findings = {}, part_budget_exceeded = {},
    duration = 0, biggest_sample_gap = 0, missed_intervals = 0, requested_hz = config.sample_hz, start_delay = config.delay,
    scope = "Client bounding boxes plus standard R6 joint checks. Exact mesh occupancy, terrain voxels, non-queryable set geometry and aperture framing require visual review. Same-rig overlap is not sampled. Times are seconds after sampling starts."
}
for _, item in ipairs(config.actors) do
    local model = resolve(item.path)
    assert(model:IsA("Model"), "Actor must be a Model: " .. item.path)
    for _, other in ipairs(actorModels) do
        assert(not model:IsDescendantOf(other) and not other:IsDescendantOf(model), "Select disjoint actors")
    end
    table.insert(actorModels, model)
    local parts, accessories, motors = {}, {}, {}
    for _, part in ipairs(model:GetDescendants()) do
        if part:IsA("BasePart") and part.Name ~= "HumanoidRootPart" then
            if part:FindFirstAncestorOfClass("Accessory") or part:FindFirstAncestorOfClass("Tool") then
                table.insert(accessories, part)
            else
                table.insert(parts, part)
            end
        elseif part:IsA("Motor6D") then
            table.insert(motors, part)
        end
    end
    assert(#parts > 0, "No candidate body parts found: " .. item.path)
    if #parts > 24 or #accessories > 16 then table.insert(result.part_budget_exceeded, item.path) end
    while #parts > 24 do table.remove(parts) end
    while #accessories > 16 do table.remove(accessories) end
    local contacts = {}
    for _, contact in ipairs(item.contacts or {}) do
        local part = model:FindFirstChild(contact.part)
        assert(part and part:IsA("BasePart"), "Missing direct contact part: " .. item.path .. "." .. contact.part)
        local offset = contact.offset or {0,0,0}
        table.insert(contacts, {target=part, from=contact.from, to=contact.to, tolerance=contact.tolerance,
            offset=Vector3.new(offset[1],offset[2],offset[3]), max_drift=0, samples=0})
    end
    table.insert(actors, { path=item.path, model=model, parts=parts, accessories=accessories, motors=motors,
        contacts=contacts, walk=item.walk, distance=0, measured=0, steps=0 })
end

local r6Links = {
    {"HumanoidRootPart", "Torso"}, {"Torso", "Head"},
    {"Torso", "Left Arm"}, {"Torso", "Right Arm"}, {"Torso", "Left Leg"}, {"Torso", "Right Leg"}
}
local function inspectRig(actor)
    local humanoid = actor.model:FindFirstChildOfClass("Humanoid")
    if not humanoid or humanoid.RigType ~= Enum.HumanoidRigType.R6 then return end
    local root = actor.model:FindFirstChild("HumanoidRootPart")
    local anchoredBodies = root and root:IsA("BasePart") and root.Anchored and 1 or 0
    for _, link in ipairs(r6Links) do
        local parent, child = actor.model:FindFirstChild(link[1]), actor.model:FindFirstChild(link[2])
        local finding
        if not parent or not parent:IsA("BasePart") or not child or not child:IsA("BasePart") then
            finding = "missing_body_part"
        else
            if child.Anchored then anchoredBodies = anchoredBodies + 1 end
            finding = "missing_motor"
            for _, motor in ipairs(actor.motors) do
                if (motor.Part0 == parent and motor.Part1 == child) or (motor.Part0 == child and motor.Part1 == parent) then
                    if motor.Enabled then finding = nil; break end
                    finding = "disabled_motor"
                end
            end
        end
        if finding then table.insert(result.rig_findings, {kind=finding, actor=actor.path, parts=link}) end
    end
    if anchoredBodies > 1 then
        table.insert(result.rig_findings, {kind="independently_anchored_body_parts", actor=actor.path, count=anchoredBodies})
    end
end

local query
if #config.scene_roots > 0 then
    query = OverlapParams.new()
    query.FilterType = Enum.RaycastFilterType.Include
    local scene = {}
    for _, path in ipairs(config.scene_roots) do table.insert(scene, resolve(path)) end
    query.FilterDescendantsInstances = scene
    query.RespectCanCollide = false
    query.MaxParts = 24
end

local function radius(axis, basis, size)
    return (math.abs(axis:Dot(basis[1]))*size.X + math.abs(axis:Dot(basis[2]))*size.Y + math.abs(axis:Dot(basis[3]))*size.Z) * .5
end
local function overlap(a, sa, b, sb)
    local delta = b.Position - a.Position
    if delta.Magnitude >= (sa.Magnitude + sb.Magnitude) * .5 then return false end
    local aa, bb = {a.RightVector,a.UpVector,a.LookVector}, {b.RightVector,b.UpVector,b.LookVector}
    local function separating(axis)
        return math.abs(delta:Dot(axis)) >= radius(axis, aa, sa) + radius(axis, bb, sb) - .008
    end
    for i = 1, 3 do
        if separating(aa[i]) or separating(bb[i]) then return false end
        for j = 1, 3 do
            local cross = aa[i]:Cross(bb[j])
            if cross.Magnitude > .0001 and separating(cross.Unit) then return false end
        end
    end
    return true
end
local function inset(size)
    return Vector3.new(math.max(.02, size.X-.08), math.max(.02, size.Y-.08), math.max(.02, size.Z-.08))
end

local period = 1 / config.sample_hz
local gapLimit = math.max(.15, 2.5 * period)
local active = {}
local function issue(kind, owner, obstacle, t, sampleParts)
    local key = kind .. "|" .. owner .. "|" .. obstacle
    local old = active[key]
    if old and t - old.last <= period * 2.1 then
        if old.last ~= t then old.samples = old.samples + 1; old.last = t end
        return
    end
    if #result.issues >= 48 then result.dropped_issues = result.dropped_issues + 1; return end
    local row = { kind=kind, actor=owner, other=obstacle, first=t, last=t, samples=1, parts=sampleParts }
    active[key] = row
    table.insert(result.issues, row)
end
local function sceneClash(cf, size, owner, partName, kind, t)
    if not query then return end
    local candidates = workspace:GetPartBoundsInBox(cf, size, query)
    if #candidates == query.MaxParts then result.set_query_limit_hits = result.set_query_limit_hits + 1 end
    for _, obstacle in ipairs(candidates) do
        if obstacle:IsA("BasePart") and visible(obstacle) and not inList(obstacle, actorModels)
            and overlap(cf, size, obstacle.CFrame, obstacle.Size) then
            issue(kind, owner, obstacle:GetFullName(), t, {partName, obstacle.Name})
        end
    end
end
local function actorsClash(a, b)
    for _, pa in ipairs(a) do
        for _, pb in ipairs(b) do
            if overlap(pa.cf, pa.size, pb.cf, pb.size) then return {pa.name, pb.name} end
        end
    end
    return nil
end
local function sampleContacts(actor, t)
    for _, contact in ipairs(actor.contacts) do
        if t >= contact.from and t <= contact.to and contact.target:IsDescendantOf(actor.model) then
            local p = contact.target.CFrame:PointToWorldSpace(contact.offset)
            contact.anchor = contact.anchor or p
            local drift = (p-contact.anchor).Magnitude
            contact.max_drift = math.max(contact.max_drift,drift)
            contact.samples = contact.samples + 1
            if drift > contact.tolerance then
                issue("planted_contact_drift", actor.path, contact.target.Name,t,{contact.target.Name})
            end
        end
    end
end

local function sample(t)
    result.samples = result.samples + 1
    local camera = config.camera and workspace.CurrentCamera
    local lens, lensSize
    if camera then
        lens, lensSize = camera.CFrame * CFrame.new(0, 0, -.12), Vector3.new(.22, .22, .38)
        result.camera_samples = result.camera_samples + 1
        sceneClash(lens, lensSize, "CurrentCamera", "lens", "camera_in_set", t)
    end
    local occupied = {}
    for _, actor in ipairs(actors) do
        if actor.model:IsDescendantOf(workspace) then
            local root = actor.model:FindFirstChild("HumanoidRootPart") or actor.model.PrimaryPart
            local pos = root and root:IsA("BasePart") and root.Position or actor.model:GetPivot().Position
            if actor.walk and actor.previous and t > actor.previousTime then
                local a, b = math.max(actor.previousTime, actor.walk.from), math.min(t, actor.walk.to)
                if b > a then
                    local dt = b-a
                    local delta = pos - actor.previous
                    local speed = Vector3.new(delta.X, 0, delta.Z).Magnitude / (t - actor.previousTime)
                    actor.distance = actor.distance + speed * dt
                    actor.measured = actor.measured + dt
                    actor.steps = actor.steps + 1
                    if speed > math.max(40,(actor.walk.max_speed or actor.walk.min_speed)*3)
                        and delta.Magnitude > 1 then
                        issue("jump_in_walk", actor.path, "horizontal root",t)
                    end
                end
            end
            actor.previous, actor.previousTime = pos, t
            sampleContacts(actor,t)
            local body = {}
            for _, part in ipairs(actor.parts) do
                if part:IsDescendantOf(actor.model) and visible(part) then
                    local cf, size = part.CFrame, inset(part.Size)
                    table.insert(body, {cf=cf, size=size, name=part.Name})
                    sceneClash(cf, size, actor.path, part.Name, "actor_in_set", t)
                    if lens and overlap(lens, lensSize, cf, size) then
                        issue("camera_in_actor", actor.path, "CurrentCamera", t, {part.Name})
                    end
                end
            end
            if lens then
                for _, part in ipairs(actor.accessories) do
                    if part:IsDescendantOf(actor.model) and visible(part) and overlap(lens, lensSize, part.CFrame, inset(part.Size)) then
                        issue("camera_in_actor", actor.path, "CurrentCamera", t, {part.Name})
                    end
                end
            end
            local cf, size = actor.model:GetBoundingBox()
            for _, other in ipairs(occupied) do
                if overlap(cf, size, other.cf, other.size) then
                    local hit = actorsClash(body, other.body)
                    if hit then issue("actor_in_actor", actor.path, other.path, t, hit) end
                end
            end
            table.insert(occupied, {path=actor.path, cf=cf, size=size, body=body})
        else
            actor.previous = nil
            issue("actor_missing_during_playback", actor.path, "", t)
        end
    end
end

if config.delay > 0 then task.wait(config.delay) end
for _, actor in ipairs(actors) do inspectRig(actor) end
local start = os.clock()
local elapsed = 0
sample(0)
for _ = 1, math.ceil(config.duration*config.sample_hz)+1 do
    if elapsed >= config.duration or not run:IsRunning() then break end
    task.wait(period)
    local now = os.clock()-start
    local gap = now-elapsed
    result.biggest_sample_gap = math.max(result.biggest_sample_gap, gap)
    if gap > gapLimit then result.missed_intervals = result.missed_intervals + 1 end
    elapsed = now
    sample(now)
end
result.duration = elapsed
result.actual_hz = elapsed > 0 and (result.samples-1)/elapsed or 0
result.coverage_incomplete = result.missed_intervals > 0 or elapsed < config.duration
for _, actor in ipairs(actors) do
    for _, contact in ipairs(actor.contacts) do
        table.insert(result.contacts,{
            actor=actor.path, part=contact.target.Name, from=contact.from, to=contact.to, samples=contact.samples,
            max_drift=contact.max_drift, tolerance=contact.tolerance,
            status=contact.samples<2 and "incomplete" or (contact.max_drift>contact.tolerance and "sliding" or "within_range")
        })
    end
    if actor.walk then
        local w = actor.walk
        local speed = actor.measured > 0 and actor.distance/actor.measured or 0
        local status = "incomplete"
        if actor.measured >= (w.to-w.from)*.9 then
            status = "within_range"
            if speed < w.min_speed then status = "too_slow"
            elseif w.max_speed and speed > w.max_speed then status = "too_fast" end
        end
        table.insert(result.walks, {
            actor=actor.path, from=w.from, to=w.to, measured=actor.measured, intervals=actor.steps, horizontal_studs=actor.distance,
            studs_per_second=speed, min_speed=w.min_speed, max_speed=w.max_speed, status=status
        })
    end
end
return http:JSONEncode(result)
