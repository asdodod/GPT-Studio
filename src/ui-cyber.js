// Original native Roblox components. No image asset IDs or copied game source.
export function cyberComponents(){return `-- CyberUI ModuleScript, client presentation only.
-- Panel returns {Root, Content, Edge}; position/size Root, parent useful content to Content.
-- Surface returns Root, Content for compatibility. Action returns a real TextButton.
local UI={}
local T={Surface=Color3.fromRGB(8,21,34),Top=Color3.fromRGB(16,40,59),Text=Color3.fromRGB(237,248,255),Muted=Color3.fromRGB(166,196,213),Border=Color3.fromRGB(66,107,130),Accent=Color3.fromRGB(120,226,237),OnAccent=Color3.fromRGB(16,24,32),Radius=4,Font=Enum.Font.GothamMedium,BodyFont=Enum.Font.GothamMedium}
local function corner(parent,radius)
 local c=Instance.new("UICorner");c.CornerRadius=UDim.new(0,radius);c.Parent=parent;return c
end
local function gradient(parent,top,bottom)
 local g=Instance.new("UIGradient");g.Color=ColorSequence.new(top,bottom);g.Rotation=90;g.Parent=parent;return g
end
local function edge(parent,color,thickness)
 local s=Instance.new("UIStroke");s.ApplyStrokeMode=Enum.ApplyStrokeMode.Border;s.Color=color;s.Thickness=thickness;s.Parent=parent;return s
end
function UI.Panel(parent,name,size,options)
 options=options or {};local radius=options.Radius or T.Radius;local padding=options.Padding or 12
 local root=Instance.new("Frame");root.Name=name;root.Size=size;root.BackgroundTransparency=1;root.BorderSizePixel=0;root.ClipsDescendants=false
 if options.Shadow then
  local shadow=Instance.new("Frame");shadow.Name="Depth";shadow.Size=UDim2.fromScale(1,1);shadow.Position=UDim2.fromOffset(0,2);shadow.BackgroundColor3=Color3.fromRGB(1,6,14);shadow.BackgroundTransparency=0.45;shadow.BorderSizePixel=0;shadow.ZIndex=1;corner(shadow,radius);shadow.Parent=root
 end
 local body=Instance.new("Frame");body.Name="Material";body.Size=UDim2.fromScale(1,1);body.BackgroundColor3=Color3.new(1,1,1);body.BackgroundTransparency=options.Transparency or 0.06;body.BorderSizePixel=0;body.ZIndex=2;corner(body,radius);gradient(body,T.Top,T.Surface);local stroke=edge(body,T.Border,1);stroke.Transparency=0.25;body.Parent=root
 local light=Instance.new("Frame");light.Name="TopLight";light.Position=UDim2.fromOffset(8,0);light.Size=UDim2.new(1,-16,0,1);light.BackgroundColor3=T.Accent;light.BackgroundTransparency=0.72;light.BorderSizePixel=0;light.ZIndex=3;light.Parent=root
 local content=Instance.new("Frame");content.Name="Content";content.BackgroundTransparency=1;content.Size=UDim2.new(1,-padding*2,1,-padding*2);content.Position=UDim2.fromOffset(padding,padding);content.ZIndex=4;content.Parent=root
 root.Parent=parent;return {Root=root,Content=content,Edge=stroke}
end
function UI.Surface(parent,name,size,options)local panel=UI.Panel(parent,name,size,options);return panel.Root,panel.Content end
function UI.Action(parent,text,size,callback,options)
 assert(type(callback)=="function", "Connect the actual game action")
 options=options or {};local secondary=options.Secondary
 local button=Instance.new("TextButton");button.Name="Action";button.Size=size;button.Text=text;button.TextSize=14;button.Font=Enum.Font.GothamBold;button.TextColor3=secondary and T.Text or T.OnAccent;button.BackgroundColor3=secondary and T.Surface or Color3.new(1,1,1);button.BorderSizePixel=0;button.AutoButtonColor=false
 corner(button,4);if not secondary then gradient(button,Color3.fromRGB(140,237,237),Color3.fromRGB(80,185,204))end;edge(button,secondary and T.Border or Color3.fromRGB(180,244,249),1)
 local bounds=Instance.new("UISizeConstraint");bounds.MinSize=Vector2.new(44,44);bounds.Parent=button
 local actual=callback
 callback=function(...)if not button:GetAttribute("Disabled") and not button:GetAttribute("Busy") then actual(...)end end
 button.Activated:Connect(callback);button.Parent=parent;return button
end
function UI.ItemCell(parent,name,size)
 local cell=Instance.new("TextButton");cell.Name=name;cell.Text="";cell.AutoButtonColor=false;cell.Size=size;cell.BackgroundColor3=Color3.new(1,1,1);cell.BorderSizePixel=0
 corner(cell,3);gradient(cell,Color3.fromRGB(16,35,52),Color3.fromRGB(7,19,32));local outline=edge(cell,T.Border,1);outline.Name="StateEdge";cell.Parent=parent
 -- Add an actual ViewportFrame and concise item name. Do not flatten the whole card into a PNG.
 return cell
end
function UI.Selected(cell,selected)
 local outline=cell:FindFirstChild("StateEdge")
 if outline then outline.Color=selected and T.Accent or T.Border;outline.Thickness=selected and 2 or 1 end
 cell:SetAttribute("Selected",selected)
end
UI.MotionDefaults={RevealSeconds=0.22,HoverSeconds=0.12,HoverScale=1.02,PressScale=0.98,Easing="Quint"}
${motionScope()}
-- Geometry/interaction helpers do not choose the screen's composition or information hierarchy.
${slotProjection()}
UI.Tokens=T
-- Usage: local root=CanvasGroup under your ScreenGui; local motion=UI.Motion(root,reducedMotion)
-- local panel=UI.Panel(root,"YourOffer",size); panel.Root.Position=...; label.Parent=panel.Content
-- local button=UI.Action(panel.Content,"Ready",size,onReady); motion:BindButton(button)
-- motion:Reveal(root,fromPosition,toPosition); motion:Destroy() on close, then destroy the owned GUI.
-- For transfer, pass ONLY an owned visual clone in a viewport, never the actual inventory item.
return UI
`;}

export function motionScope(){return `
function UI.Motion(root,reducedMotion,options)
 local motion={}
 for key,value in pairs(UI.MotionDefaults or {})do motion[key]=value end
 for key,value in pairs(options or {})do motion[key]=value end
 local immediate=reducedMotion or motion.Discrete
 local TweenService=game:GetService("TweenService")
 local RunService=game:GetService("RunService")
 local alive=true
 local connections,tweens,flights,buttons={},{},{},{}
 local scope={}
 function scope:Connect(signal,fn)
  if not alive then return nil end
  local c=signal:Connect(function(...)if alive then fn(...)end end);table.insert(connections,c);return c
 end
 function scope:Tween(target,duration,properties)
  if not alive then return end
  local old=tweens[target]
  if old then tweens[target]=nil;old.connection:Disconnect();old.tween:Cancel() end
  if immediate or duration<=0 then for name,value in pairs(properties)do target[name]=value end;return end
  local tween=TweenService:Create(target,TweenInfo.new(duration,Enum.EasingStyle[motion.Easing or "Quint"],Enum.EasingDirection.Out),properties)
  local record={tween=tween};tweens[target]=record
  record.connection=tween.Completed:Connect(function()
   if tweens[target]==record then tweens[target]=nil end
   record.connection:Disconnect()
  end)
  tween:Play()
 end
 function scope:Reveal(group,from,to)
  if not alive then return end
  assert(group:IsA("CanvasGroup"),"Reveal needs an owned CanvasGroup")
  group.Position=from;group.GroupTransparency=1
  self:Tween(group,motion.RevealSeconds or 0.22,{Position=to,GroupTransparency=0})
 end
 function scope:BindButton(button)
  if not alive or button:GetAttribute("DesignMotionBound") then return end
  button:SetAttribute("DesignMotionBound",true)
  local scale=button:FindFirstChildOfClass("UIScale")
  if not scale then scale=Instance.new("UIScale");scale.Parent=button end
  local hovered,focused,pressed=false,false,false
  local wasActive,wasSelectable=button.Active,button.Selectable
  table.insert(buttons,{button=button,active=wasActive,selectable=wasSelectable})
  local function paint()
   local blocked=button:GetAttribute("Disabled") or button:GetAttribute("Busy")
   local selected=button:GetAttribute("Selected")
   self:Tween(scale,pressed and 0.08 or (motion.HoverSeconds or 0.12),{Scale=blocked and 1 or pressed and (motion.PressScale or 0.98) or (hovered or focused) and (motion.HoverScale or 1.02) or 1})
   local stroke=button:FindFirstChildOfClass("UIStroke")
   if stroke then self:Tween(stroke,0.12,{Transparency=blocked and 0.65 or (hovered or focused or selected) and 0 or (motion.RestingStroke or 0.3)})end
   button.Active=not blocked and wasActive;button.Selectable=not blocked and wasSelectable
   button.TextTransparency=blocked and 0.38 or 0
  end
  self:Connect(button.MouseEnter,function()hovered=true;paint()end)
  self:Connect(button.MouseLeave,function()hovered=false;pressed=false;paint()end)
  self:Connect(button.SelectionGained,function()focused=true;paint()end)
  self:Connect(button.SelectionLost,function()focused=false;pressed=false;paint()end)
  local function activation(input)return input.UserInputType==Enum.UserInputType.MouseButton1 or input.UserInputType==Enum.UserInputType.Touch or input.KeyCode==Enum.KeyCode.ButtonA or input.KeyCode==Enum.KeyCode.Return or input.KeyCode==Enum.KeyCode.Space end
  self:Connect(button.InputBegan,function(input)if activation(input)then pressed=true;paint()end end)
  self:Connect(button.InputEnded,function(input)if activation(input)then pressed=false;paint()end end)
  self:Connect(button:GetAttributeChangedSignal("Disabled"),paint)
  self:Connect(button:GetAttributeChangedSignal("Busy"),paint)
  self:Connect(button:GetAttributeChangedSignal("Selected"),paint)
  paint()
 end
 function scope:CancelTransfer(key)
  local flight=flights[key]
  if flight then flights[key]=nil;if flight.connection then flight.connection:Disconnect()end;if flight.resize then flight.resize:Disconnect()end;flight.visual:Destroy() end
 end
 function scope:Transfer(key,visual,from,to,options)
  options=options or {}
  assert(type(key)=="string" and #key>0,"Give each transfer a stable slot key")
  assert(visual:IsA("Model") or visual:IsA("BasePart"),"Use an owned visual clone")
  self:CancelTransfer(key)
  if not alive then visual:Destroy();return end
  local count=0;for _ in pairs(flights)do count=count+1 end
  if count>=8 then visual:Destroy();return end
  local duration=math.max(0.08,math.min(options.Duration or 0.45,1))
  local arc=options.Arc or Vector3.new(0,0.6,0)
  local elapsed=0;local flight={visual=visual};flights[key]=flight
  local function place(cf)visual:PivotTo(cf)end
  local function complete()
   if flights[key]~=flight then return end
   scope:CancelTransfer(key)
   if alive and options.OnDone then options.OnDone()end -- Presentation only, never commit inventory here.
  end
  place(from)
  if immediate then place(to);complete();return end
  flight.connection=RunService.RenderStepped:Connect(function(dt)
   if not alive or flights[key]~=flight then return end
   if not visual.Parent then scope:CancelTransfer(key);return end
   elapsed=elapsed+math.max(0,dt)
   local t=math.min(elapsed/duration,1);local eased=1-(1-t)^3
   place(CFrame.new(arc*(4*eased*(1-eased)))*from:Lerp(to,eased))
   if t>=1 then complete()end
  end)
  return flight
 end
 function scope:TransferSlots(key,visual,overlay,camera,sourceSlot,targetSlot,options)
  options=options or {};local depth=options.Depth or 8
  local pose=visual:GetPivot().Rotation
  local from=CFrame.new(UI.SlotPosition(overlay,camera,sourceSlot,depth))*pose
  local to=CFrame.new(UI.SlotPosition(overlay,camera,targetSlot,depth))*pose
  local settings={Duration=options.Duration,OnDone=options.OnDone,Arc=options.Arc or camera.CFrame.UpVector*0.6}
  local flight=self:Transfer(key,visual,from,to,settings)
  if flight then flight.resize=overlay:GetPropertyChangedSignal("AbsoluteSize"):Connect(function()scope:CancelTransfer(key)end)end
 end
 function scope:Destroy()
  if not alive then return end;alive=false
  for _,c in ipairs(connections)do c:Disconnect()end
  for _,record in ipairs(buttons)do local button=record.button;if button.Parent then button:SetAttribute("DesignMotionBound",nil);button.Active=record.active;button.Selectable=record.selectable end end
  for target,record in pairs(tweens)do record.connection:Disconnect();record.tween:Cancel();tweens[target]=nil end
  local keys={};for key in pairs(flights)do table.insert(keys,key)end
  for _,key in ipairs(keys)do self:CancelTransfer(key)end
 end
 -- Only an active transfer creates a render connection.
 scope:Connect(root.Destroying,function()scope:Destroy()end)
 return scope
end
`;}

export function slotProjection(){return `function UI.SlotPosition(overlay,camera,slot,depth)
 local size=overlay.AbsoluteSize
 assert(size.X>0 and size.Y>0 and depth>0,"Measure the overlay before mapping slots")
 assert(camera.FieldOfViewMode==Enum.FieldOfViewMode.Vertical,"Use the UI3D vertical camera")
 local center=slot.AbsolutePosition+slot.AbsoluteSize*0.5-overlay.AbsolutePosition
 local halfY=depth*math.tan(math.rad(camera.FieldOfView)/2)
 return camera.CFrame:PointToWorldSpace(Vector3.new((center.X/size.X*2-1)*halfY*size.X/size.Y,(1-center.Y/size.Y*2)*halfY,-depth))
end`;}
