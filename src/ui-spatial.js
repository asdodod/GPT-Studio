// Original implementation guidance. Returned on demand, never injected into a place by this tool.
export function spatialReference() {
 return {
  purpose:'Reusable spatial UI guidance, independent of art direction and screen type. Choose the actual screen recipe and visual craft first, then add real 3D only where it supports that task. The trade examples below are not a universal menu template.',
  composition:{
   desktop:'Use safe margins and task-specific density. Trade can begin around participant/state/participant widths 34/26/34%, with the rest as gutters. Each side combines a compact avatar/identity region and comparable offer-slot grids. The center owns the mutual review/action state; the collection strip feeds slots below. Keep the game scene visible where it supports depth. These proportions are starting points, not a fixed template.',
   hierarchy:'Trade prioritizes participants, comparable offer slots and the current decision; avatar editing prioritizes the real character with compact navigation/details beside it. Do not apply a single product-hero-card layout to both. Use meaningful data density and quiet intentional empty states, never invented live offers.',
   narrow:'Reflow for the actual task: trade keeps both offers reviewable; settings retains useful control rows; avatar editing keeps character and controls reachable; HUD retains a clear playfield. Use tabs/stacking/scrollers when appropriate, not as a universal rule. Preserve readable text and 44 px touch targets; flatten perspective if needed.',
   treatment:'Use the selected direction’s construction: minimal value/space, crisp retro pixels, warm cozy material, tactile toy depth, restrained fantasy ornament, editorial type or coherent cyber/soft gradients as appropriate. There is no mandatory gradient, shadow, thin border, rounded card or central circle. Apply perspective only where it improves the task.'
  },
  architecture:[
   'ScreenGui + ViewportFrame/WorldModel is the default for readable controls with true 3D item/character previews. A viewport is a rectangular 3D window; GuiObject.Rotation only rotates in screen space and cannot create perspective yaw.',
   'For genuinely angled interactive panels, use client-owned anchored planes with SurfaceGuis in PlayerGui and Adornee pointing at those planes. Verify the visible face, Active/input behavior, raycast eligibility, canvas density and occlusion in Studio. Derive placement from the current camera and aspect ratio. Isolate this presentation from gameplay physics; restore any owned camera/input changes on close. Do not place SurfaceGui buttons inside a ViewportFrame and expect normal interaction.',
   'For an item flying between cards, use one transparent full-content ViewportFrame above the cards, with its own Camera and WorldModel, and a small bounded set of visual clones. It can draw 3D transfer motion beyond card clipping. It cannot draw interactive 2D controls. Use an orthographic-like narrow perspective lens, and convert source/target GuiObject.AbsolutePosition/AbsoluteSize centers into this overlay’s coordinates.',
   'To map an overlay-local pixel (x,y) at camera depth d: vertical half extent = d*tan(verticalFov/2), horizontal half extent = vertical half extent*overlayAspect. localX=(2*x/width-1)*horizontalHalf; localY=(1-2*y/height)*verticalHalf; world=camera.CFrame:PointToWorldSpace(Vector3.new(localX,localY,-d)). Subtract overlay.AbsolutePosition first; do not mix inset-adjusted and raw screen coordinates.',
   'Use actual authorized item models. Strip behavior from unparented visual clones, retain originals untouched. Consistent camera angle/light/material treatment matters more than spinning every thumbnail. Simplify thumbnail geometry and avoid live animation on all catalog cells.'
  ],
  motion:{
   opening:'180–260 ms Quad/Quint Out; move content only 12–20 px or a small scene depth, fade the owned group. Stagger major regions 25–40 ms, not every label. Keep the close route responsive.',
   interaction:'Hover/focus 100–140 ms; press 70–100 ms; scale at most about 1.02 or use an edge/value change. Focus must be visible without hover. Selected state persists independently of hover.',
   selection:'180–240 ms from collection to the local offer, using a visual clone. Keep authoritative slot contents bound to the real snapshot. Repeated input cancels/replaces the previous visual on that slot; it does not enqueue more copies.',
   completion:'Only after server-confirmed success, 350–550 ms travel along a shallow quadratic arc, then 100–160 ms settle/fade. Animate 1–3 representative objects, not an entire inventory. A small local accent pulse is enough; avoid confetti and large bloom unless requested.',
   lifecycle:'One controller owns input connections, tweens, delayed work and temporary models. Cancel old tweens before replacing them. Use a revision/token to invalidate delayed callbacks. Close, reopen, resize, disconnect and cancelled trades must clear visuals. A stale animation callback must never overwrite a newer snapshot. Reduced motion uses an immediate move or short fade; no mandatory parallax.'
  },
  tradeState:{
   flow:'editing → locally ready / partner ready → reviewing the same offer revision → server pending → completed, cancelled or failed. Render the actual server snapshot rather than deriving trade success from an animation.',
   invalidation:'Any offer change clears both confirmations for that revision. Show the changed item and require renewed review. Pending disables duplicate submissions while retaining meaningful status and a safe route when the server allows cancellation.',
   authority:'Use existing trade services/remotes when present. For a requested functional trade system, validate ownership, quantities, tradability, participant/session identity and offer revision on the server; lock/commit both inventories atomically with the game’s persistence strategy. The client never grants items. If the user asked for UI only, expose adapter callbacks and identify missing backend integration instead of inventing a successful exchange.',
   content:'Read actual player names, items, thumbnails and availability. With no inventory, render a designed empty state. Demo fixtures must be identified once by a compact mode badge and isolated from real inventory. Explain missing integration once at the affected action rather than repeating technical warnings on every card.'
  },
  verification:[
   'Inspect the initial screen, selection, both ready states, changed offer, pending, completion, cancellation, failure and reopening where runtime testing is authorized. UI-only adapters cannot prove backend correctness.',
   'Capture at least a settled desktop view, a supported narrow layout and representative movement frames. Check silhouette/crop, frame consistency, readable outline weight, focus, touch reach and actual loaded assets. A screenshot cannot prove animation smoothness.',
   'Repeat open/close and rapid selection. Verify temporary clones, render connections and duplicate actions do not accumulate. Stop rendering invisible previews; budget live 3D only for visible cells and the selected hero.'
  ],
  viewportModule:viewportModule(),
  scope:'Original recipes and editable ModuleScript source only. No GUI has been created or visually verified by this reference call.'
 };
}

export function viewportModule(){return `-- UI3D: own camera and visual clone per visible preview. Install as a client ModuleScript.
-- Mount into a dedicated ViewportFrame; keep the returned handle and Destroy on close/recycle.
local UI3D = {}

-- Points are bounding-box offsets expressed in camera axes; +Z points toward the camera.
-- Vertical FOV is in degrees. Both width and height constrain the distance.
function UI3D.FitDistance(points, aspect, fov, padding)
 assert(aspect > 0 and aspect < math.huge, "Preview needs a measured aspect ratio")
 assert(fov > 1 and fov < 120, "Use a deliberate vertical field of view")
 padding = padding or 1.12
 assert(padding >= 1 and padding <= 2, "Padding must keep the silhouette inside the frame")
 local tanY = math.tan(math.rad(fov) / 2)
 local distance = 0.5
 for _,p in ipairs(points) do
  distance = math.max(distance, p.Z + math.max(math.abs(p.X)/(tanY*aspect), math.abs(p.Y)/tanY)*padding, p.Z + 0.5)
 end
 return distance
end

function UI3D.Mount(viewport, source, options)
 options = options or {}
 assert(viewport:IsA("ViewportFrame"), "Use a dedicated ViewportFrame")
 assert(source:IsA("Model") or source:IsA("BasePart"), "Provide actual item geometry")
 local fov=options.FieldOfView or 30
 UI3D.FitDistance({},1,fov,options.Padding) -- Validate before creating or parenting anything.
 local back=options.Back or Vector3.new(3,2,6)
 assert(back.Magnitude > 0.001 and math.abs(back.Unit.Y) < 0.995, "Use a non-vertical camera direction")
 back=back.Unit
 local model = source:Clone()
 assert(model, "Source must be cloneable; do not change the original to force it")
 -- Remove behavior before parenting. A preview must never execute imported scripts.
 for _,item in ipairs(model:GetDescendants()) do
  if item:IsA("LuaSourceContainer") then item:Destroy() end
 end
 local parts = model:GetDescendants()
 table.insert(parts, model)
 local count = 0
 for _,item in ipairs(parts) do
  if item:IsA("BasePart") then
   count = count + 1
   item.Anchored=true; item.CanCollide=false; item.CanTouch=false; item.CanQuery=false
  end
 end
 if count == 0 then model:Destroy(); error("Preview model has no renderable parts") end
 local world=Instance.new("WorldModel"); world.Name="PreviewWorld"
 local camera=Instance.new("Camera"); camera.Name="PreviewCamera"
 camera.FieldOfViewMode=Enum.FieldOfViewMode.Vertical
 camera.FieldOfView=fov
 local previous=viewport.CurrentCamera
 world.Parent=viewport; model.Parent=world; camera.Parent=viewport
 viewport.CurrentCamera=camera
 viewport.Ambient=options.Ambient or Color3.fromRGB(150,150,160)
 viewport.LightColor=options.LightColor or Color3.fromRGB(255,244,228)
 viewport.LightDirection=options.LightDirection or Vector3.new(-1,-1,-1)
 local alive=true
 local connections={}
 local handle={Model=model, Camera=camera}
 function handle:Refresh()
  if not alive then return false end
  local pixels=viewport.AbsoluteSize
  if pixels.X < 1 or pixels.Y < 1 then return false end -- Wait for real layout, never divide by zero.
  local box,size
  if model:IsA("Model") then box,size=model:GetBoundingBox() else box,size=model.CFrame,model.Size end
  local center=box.Position
  local basis=CFrame.lookAt(center+back,center)
  local points={}
  for x=-1,1,2 do for y=-1,1,2 do for z=-1,1,2 do
   local corner=box:PointToWorldSpace(Vector3.new(size.X*x/2,size.Y*y/2,size.Z*z/2))
   table.insert(points,basis:VectorToObjectSpace(corner-center))
  end end end
  local distance=UI3D.FitDistance(points,pixels.X/pixels.Y,camera.FieldOfView,options.Padding)
  camera.CFrame=CFrame.lookAt(center+back*distance,center)
  camera.Focus=CFrame.new(center)
  return true
 end
 function handle:Destroy()
  if not alive then return end
  alive=false
  for _,connection in ipairs(connections) do connection:Disconnect() end
  if viewport.CurrentCamera==camera then viewport.CurrentCamera=previous end
  world:Destroy(); camera:Destroy()
 end
 table.insert(connections,viewport:GetPropertyChangedSignal("AbsoluteSize"):Connect(function() handle:Refresh() end))
 table.insert(connections,viewport.Destroying:Connect(function() handle:Destroy() end))
 handle:Refresh()
 return handle
end
-- After changing the preview pose/orientation, call handle:Refresh() at the settled pose.
-- No RenderStepped loop is created. Add owned motion only to a selected, visible preview.
return UI3D
`;}
