local Motion = {}
local Rig = {}
Rig.__index = Rig

local function smooth(t)
    t = math.clamp(t, 0, 1)
    return t * t * (3 - 2 * t)
end

local function travel(u, ramp)
    if u < ramp then return u * u / (2 * ramp * (1 - ramp)) end
    if u > 1 - ramp then return 1 - (1 - u)^2 / (2 * ramp * (1 - ramp)) end
    return (u - ramp / 2) / (1 - ramp)
end

-- from and to are floor points under the center of the rig. This is one straight,
-- level take. Footfall positions stay fixed in world space until the next swing.
function Motion.planWalk(from, to, speed, legLength)
    local delta = to - from
    local distance = delta.Magnitude
    assert(math.abs(delta.Y) < .001 and distance >= .5 and distance <= 80, "Use a straight level walk of .5–80 studs")
    local scale = legLength / 2
    speed = speed or 5 * scale
    assert(speed >= 2.5 * scale and speed <= 7 * scale, "Use a walk speed appropriate to the rig scale")
    local steps = math.max(2, math.ceil(distance / (1.65 * scale)) + 1)
    local ramp = math.min(.25, .8 / steps)
    local duration = (distance + .85 * scale) / speed
    local facing = CFrame.lookAt(from, to)
    local stepLength = distance / steps
    local landings = {{}, {}}
    local last = {0, 0}
    for index = 1, steps do
        local side = index % 2 + 1
        local finish = index / steps
        local target = index >= steps - 1 and distance or math.min(distance, distance * travel(finish, ramp) + .45 * stepLength)
        table.insert(landings[side], {start=(index - .90) / steps, finish=finish, from=last[side], to=target})
        last[side] = target
    end

    local function foot(events, u)
        local distanceAlong = 0
        for _, step in ipairs(events) do
            if u < step.start then break end
            if u < step.finish then
                local phase = (u - step.start) / (step.finish - step.start)
                return step.from + (step.to - step.from) * smooth(phase), .24 * scale * math.sin(math.pi * phase)^2
            end
            distanceAlong = step.to
        end
        return distanceAlong, 0
    end

    return {
        duration=duration,
        sample=function(seconds)
            local u = math.clamp(seconds / duration, 0, 1)
            local left, leftLift = foot(landings[1], u)
            local right, rightLift = foot(landings[2], u)
            local effort = math.min(smooth(u / ramp), smooth((1 - u) / ramp))
            return facing, distance * travel(u, ramp), left, right, leftLift, rightLift, effort, stepLength
        end,
    }
end

local bindings = {
    {"body", "HumanoidRootPart", "Torso"}, {"head", "Torso", "Head"},
    {"leftArm", "Torso", "Left Arm"}, {"rightArm", "Torso", "Right Arm"},
    {"leftLeg", "Torso", "Left Leg"}, {"rightLeg", "Torso", "Right Leg"},
}

-- Bind a dedicated cinematic actor with a neutral rest pose and an anchored root.
-- An Animator or script must not write the six joints while this take owns them.
function Motion.bind(model)
    local humanoid = model:FindFirstChildOfClass("Humanoid")
    assert(humanoid and humanoid.RigType == Enum.HumanoidRigType.R6, "Use an R6 character")
    local root = model:FindFirstChild("HumanoidRootPart")
    assert(root and root:IsA("BasePart") and root.Anchored, "Anchor the cinematic actor's root only")
    local motors = model:GetDescendants()
    local self = setmetatable({root=root, initialRoot=root.CFrame, joints={}}, Rig)
    for _, names in ipairs(bindings) do
        local part0, part1 = model:FindFirstChild(names[2]), model:FindFirstChild(names[3])
        assert(part0 and part1 and not part1.Anchored, "Missing or anchored R6 body part: " .. names[3])
        local found
        for _, node in ipairs(motors) do
            if node:IsA("Motor6D") and node.Part0 == part0 and node.Part1 == part1 and node.Enabled then
                assert(not found, "Duplicate active joint for " .. names[3])
                found = node
            end
        end
        assert(found, "Missing active R6 Motor6D for " .. names[3])
        self.joints[names[1]] = {motor=found, c0=found.C0, c1=found.C1, transform=found.Transform, size=part1.Size}
    end
    local body = self.joints.body
    self.restTorso = body.c0 * body.c1:Inverse()
    for _, key in ipairs({"leftLeg", "rightLeg"}) do
        local leg = self.joints[key]
        local rest = self.restTorso * leg.c0 * leg.c1:Inverse()
        leg.sole = (rest * CFrame.new(0, -leg.size.Y / 2, 0)).Position
        leg.hip = (self.restTorso * leg.c0).Position
    end
    self.legLength = (self.joints.leftLeg.size.Y + self.joints.rightLeg.size.Y) / 2
    return self
end

local function turnAtBind(joint, pitch, yaw, roll)
    return CFrame.new(joint.c0.Position) * CFrame.Angles(pitch, yaw, roll) * joint.c0.Rotation
end

local function footFrame(leg, facing, rootAlong, footAlong, lift)
    local angle = math.atan2(footAlong - rootAlong, leg.size.Y)
    -- Roll on heel/toe without letting an underside corner pass into the floor.
    local edge = (angle < 0 and -1 or 1) * leg.size.Z / 2
    return facing * CFrame.new(leg.sole.X, lift, -footAlong + leg.sole.Z + edge)
        * CFrame.Angles(angle, 0, 0) * CFrame.new(0, leg.size.Y / 2, -edge)
end

function Rig:walk(plan, seconds)
    local facing, along, left, right, leftLift, rightLift, effort, step = plan.sample(seconds)
    local j = self.joints
    local leftFrame = footFrame(j.leftLeg, facing, along, left, leftLift)
    local rightFrame = footFrame(j.rightLeg, facing, along, right, rightLift)
    local leftHip, rightHip = (leftFrame * j.leftLeg.c1).Y, (rightFrame * j.rightLeg.c1).Y
    local leftSupport = 1 - .9 * smooth(leftLift / (.12 * self.legLength))
    local rightSupport = 1 - .9 * smooth(rightLift / (.12 * self.legLength))
    local weight = leftSupport + rightSupport
    local height = ((leftHip - j.leftLeg.hip.Y) * leftSupport + (rightHip - j.rightLeg.hip.Y) * rightSupport) / weight
    local shift = (rightSupport - leftSupport) / weight
    local swing = math.clamp((right - left) / math.max(.5, step * 1.4), -1, 1) * effort
    local rootFrame = facing * CFrame.new(shift * .085 * self.legLength, height - facing.Y, -along)
    local torsoC0 = turnAtBind(j.body, -.085 * effort, -.065 * swing, -.045 * shift)
    local torso = rootFrame * torsoC0 * j.body.c1:Inverse()
    return {
        root=rootFrame, torso=torso,
        body=torsoC0, head=turnAtBind(j.head, .05 * effort, .045 * swing, .025 * shift),
        leftArm=turnAtBind(j.leftArm, .30 * swing, 0, -.075 * effort),
        rightArm=turnAtBind(j.rightArm, -.30 * swing, 0, .075 * effort),
        leftLeg=torso:ToObjectSpace(leftFrame * j.leftLeg.c1),
        rightLeg=torso:ToObjectSpace(rightFrame * j.rightLeg.c1),
    }
end

-- Aim the rigid R6 arm around its existing shoulder pivot. Move the actor or the
-- prop to make contact. This never lengthens an arm to reach an arbitrary marker.
function Rig:reach(pose, side, target, weight)
    assert(side == "left" or side == "right", "Specify left or right")
    local key = side .. "Arm"
    local arm = self.joints[key]
    local initial = pose[key]
    local base = pose.torso * initial
    local gripOffset = CFrame.new(0, -arm.size.Y / 2, 0)
    local grip = (base * arm.c1:Inverse() * gripOffset).Position
    local liveDirection, targetDirection = grip - base.Position, target - base.Position
    assert(targetDirection.Magnitude > .001, "The grip target must be away from the shoulder")
    local localRotation = CFrame.fromRotationBetweenVectors(base:VectorToObjectSpace(liveDirection.Unit), base:VectorToObjectSpace(targetDirection.Unit))
    pose[key] = initial:Lerp(initial * localRotation, math.clamp(weight or 1, 0, 1))
    local hand = pose.torso * pose[key] * arm.c1:Inverse() * gripOffset
    return hand, (hand.Position - target).Magnitude
end

function Rig:apply(pose)
    self.root.CFrame = pose.root
    for key, joint in pairs(self.joints) do
        joint.motor.C0 = pose[key]
        joint.motor.Transform = CFrame.identity
    end
end

function Rig:restore()
    self.root.CFrame = self.initialRoot
    for _, joint in pairs(self.joints) do
        joint.motor.C0 = joint.c0
        joint.motor.Transform = joint.transform
    end
end

return Motion
