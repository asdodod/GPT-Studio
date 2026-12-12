import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./r6-motion.luau', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

export function r6MotionCode() {
  return {
    status: 'studio_code',
    module: 'ReplicatedStorage.GPTStudioR6Motion',
    install_code: `local storage = game:GetService("ReplicatedStorage")
local name = "GPTStudioR6Motion"
local source = [==[${source}]==]
local existing = storage:FindFirstChild(name)
if existing then
    assert(existing:IsA("ModuleScript") and existing.Source == source, "A different module already uses this name; preserve it")
    return existing:GetFullName()
end
local module = Instance.new("ModuleScript")
module.Name = name
module.Source = source
module.Parent = storage
return module:GetFullName()`,
    usage: `-- Dedicated R6 cinematic actor in neutral pose; root anchored, other body parts unanchored.
-- Stop other animation writers on this actor before binding. Author in a scene-local timeline.
local Motion = require(game.ReplicatedStorage.GPTStudioR6Motion)
local rig = Motion.bind(actor)
local walk = Motion.planWalk(startFloorPoint, endFloorPoint, 5, rig.legLength)
-- Call on the shot clock. Times clamp before the walk and after arrival.
local pose = rig:walk(walk, elapsed)
-- When stopped, optionally build an authored reach, hold and release with a timed weight.
-- local hand, miss = rig:reach(pose, "right", propContactPoint, reachWeight)
-- Use miss at full weight to choose actor/prop placement. Use hand as the held prop grip frame.
rig:apply(pose)
-- rig:restore() on cancel or when releasing the joint writer.`,
    scope: 'Straight level R6 walk with planted foot roll and a bounded single-joint reach. The take and the camera remain editable. Inspect the actual joints, contacts, speed and frames on the target actor. Author turns and acting for the shot.',
  };
}
