import { motionScope, slotProjection } from './ui-cyber.js';

export function directionComponents(p,craft){
 const c=hex=>`Color3.fromRGB(${hex.slice(1).match(/../g).map(s=>parseInt(s,16)).join(',')})`;
 const b=craft.build,m=craft.motion,outline=c(p.palette[b.borderPalette||'border']);
 const surfacePaint=b.surfaceGradient?`body.BackgroundColor3=Color3.new(1,1,1);gradient(body,${c(b.surfaceGradient[0])},${c(b.surfaceGradient[1])})`:'body.BackgroundColor3=T.Surface';
 const motion=`{RevealSeconds=${m.reveal},HoverSeconds=${m.hover},HoverScale=${m.scale},PressScale=${m.press},Easing="${m.easing}",Discrete=${!!m.discrete},RestingStroke=${b.border?0.2:1}}`;
 return `-- Native original ${p.id} primitives; composition belongs to the actual screen/task.
-- Parent labels/layout to Panel.Content; position/size Panel.Root. Use owned Sibling ZIndex behavior
-- or assign descendant ZIndex explicitly when integrating into an existing Global collector.
local UI={}
local T={Surface=${c(p.palette.surface)},Text=${c(p.palette.text)},Muted=${c(p.palette.muted)},Accent=${c(p.palette.accent)},OnAccent=${c(p.palette.onAccent)},Border=${outline},Radius=${p.radius},Font=Enum.Font.${p.font},BodyFont=Enum.Font.${p.id==='retro'?'Arcade':'GothamMedium'}}
local function corner(parent,radius)local o=Instance.new("UICorner");o.CornerRadius=UDim.new(0,radius);o.Parent=parent end
local function gradient(parent,top,bottom)local o=Instance.new("UIGradient");o.Color=ColorSequence.new(top,bottom);o.Rotation=90;o.Parent=parent end
local function stroke(parent,color,thickness)local o=Instance.new("UIStroke");o.ApplyStrokeMode=Enum.ApplyStrokeMode.Border;o.Color=color;o.Thickness=thickness;o.Parent=parent;return o end
function UI.Panel(parent,name,size,options)
 options=options or {};local radius=options.Radius or T.Radius;local padding=options.Padding or ${b.padding}
 local root=Instance.new("Frame");root.Name=name;root.Size=size;root.BackgroundTransparency=1;root.BorderSizePixel=0
 ${b.shadow?`if options.Shadow~=false then local depth=Instance.new("Frame");depth.Name="Depth";depth.Size=UDim2.fromScale(1,1);depth.Position=UDim2.fromOffset(0,${b.shadow});depth.BackgroundColor3=T.Border;depth.BackgroundTransparency=0.55;depth.BorderSizePixel=0;depth.ZIndex=1;corner(depth,radius);depth.Parent=root end`:'-- This direction uses value/space rather than a permanent drop shadow.'}
 local body=Instance.new("Frame");body.Name="Material";body.Size=UDim2.fromScale(1,1);body.BorderSizePixel=0;body.ZIndex=2;corner(body,radius);${surfacePaint};body.Parent=root
 ${b.border?'local outline=stroke(body,T.Border,'+b.border+')':'local outline=nil'}
 ${b.ornament==='top'?'local line=Instance.new("Frame");line.Name="TopLight";line.Size=UDim2.new(1,-16,0,1);line.Position=UDim2.fromOffset(8,0);line.BackgroundColor3=T.Accent;line.BackgroundTransparency=0.55;line.BorderSizePixel=0;line.ZIndex=3;line.Parent=root':b.ornament==='stripe'?'local mark=Instance.new("Frame");mark.Name="AccentMarker";mark.Size=UDim2.fromOffset(24,3);mark.Position=UDim2.fromOffset(12,0);mark.BackgroundColor3=T.Accent;mark.BorderSizePixel=0;mark.ZIndex=3;mark.Parent=root':b.ornament==='corners'?'for _,right in ipairs({false,true})do local mark=Instance.new("Frame");mark.Name="CornerAccent";mark.Size=UDim2.fromOffset(12,1);mark.Position=right and UDim2.new(1,-16,0,4) or UDim2.fromOffset(4,4);mark.BackgroundColor3=T.Accent;mark.BorderSizePixel=0;mark.ZIndex=3;mark.Parent=root end':'-- No ornamental frame for this direction.'}
 local content=Instance.new("Frame");content.Name="Content";content.BackgroundTransparency=1;content.Position=UDim2.fromOffset(padding,padding);content.Size=UDim2.new(1,-padding*2,1,-padding*2);content.ZIndex=4;content.Parent=root
 root.Parent=parent;return {Root=root,Content=content,Edge=outline}
end
function UI.Surface(parent,name,size,options)local panel=UI.Panel(parent,name,size,options);return panel.Root,panel.Content end
function UI.Action(parent,text,size,callback,options)
 assert(type(callback)=="function","Connect the actual game action")
 options=options or {};local secondary=options.Secondary
 local button=Instance.new("TextButton");button.Name="Action";button.Size=size;button.Text=text;button.TextSize=${p.type.button};button.Font=T.Font;button.TextColor3=secondary and T.Text or T.OnAccent;button.BackgroundColor3=secondary and T.Surface or T.Accent;button.BorderSizePixel=0;button.AutoButtonColor=false;corner(button,T.Radius)
 ${p.gradient?`if not secondary then button.BackgroundColor3=Color3.new(1,1,1);gradient(button,${c(p.gradient[0])},${c(p.gradient[1])})end`:'-- Flat primary action is intentional for this direction.'}
 local outline=stroke(button,T.Border,${Math.max(1,b.border)});outline.Transparency=${b.border?0.2:1}
 local bounds=Instance.new("UISizeConstraint");bounds.MinSize=Vector2.new(44,44);bounds.Parent=button
 local actual=callback;callback=function(...)if not button:GetAttribute("Disabled") and not button:GetAttribute("Busy")then actual(...)end end
 button.Activated:Connect(callback);button.Parent=parent;return button
end
function UI.ItemCell(parent,name,size)
 local cell=Instance.new("TextButton");cell.Name=name;cell.Text="";cell.Size=size;cell.BackgroundColor3=T.Surface;cell.BorderSizePixel=0;cell.AutoButtonColor=false;corner(cell,T.Radius)
 local outline=stroke(cell,T.Border,${Math.max(1,b.border)});outline.Name="StateEdge";outline.Transparency=${b.border?0.2:1};cell.Parent=parent;return cell
end
function UI.Selected(cell,selected)
 local outline=cell:FindFirstChild("StateEdge")
 if outline then outline.Color=selected and T.Accent or T.Border;outline.Thickness=selected and 2 or ${Math.max(1,b.border)};outline.Transparency=selected and 0 or ${b.border?0.2:1} end
 cell:SetAttribute("Selected",selected)
end
UI.MotionDefaults=${motion}
${motionScope()}
${slotProjection()}
UI.Tokens=T
-- Bind real callbacks/state, own all motion and Destroy on close. These helpers do not build a screen.
return UI
`;
}
