export function guiAuditCode({root='PlayerGui',screen_name='',player_name=''}={}){
 if(!['PlayerGui','StarterGui'].includes(root)||[screen_name,player_name].some(s=>typeof s!=='string'||s.length>128||/[\x00-\x1f]/.test(s)))throw new Error('Invalid GUI scope');
 return `-- Read-only GUI audit. Use actual Studio code execution; no GUI is changed.
local Players=game:GetService("Players")
local scope
if ${JSON.stringify(root)}=="StarterGui" then scope=game:GetService("StarterGui") else
 local name=${JSON.stringify(player_name)}
 local player=Players.LocalPlayer
 if name~="" then player=Players:FindFirstChild(name) end
 if not player and name=="" then local list=Players:GetPlayers();if #list==1 then player=list[1] end end
 assert(player,"Choose an actual player or use StarterGui for a structural audit")
 scope=player:FindFirstChildOfClass("PlayerGui");assert(scope,"PlayerGui is unavailable")
end
local targetName=${JSON.stringify(screen_name)}
if targetName~="" then scope=scope:FindFirstChild(targetName);assert(scope and scope:IsA("ScreenGui"),"ScreenGui not found in scope") end
local items=scope:GetDescendants();assert(#items<=8000,"Scope too large; select one ScreenGui")
local findings,texts={},{};local measured=0;local screenCount=0;local enabledCount=0
local function flag(code,item,message,other)
 if #findings<200 then table.insert(findings,{code=code,path=item:GetFullName(),message=message,other=other and other:GetFullName() or nil}) end
end
local function shown(item)
 if item.TextTransparency>=.99 or item.Text=="" then return false end
 local parent=item
 while parent do
  if parent:IsA("GuiObject") and not parent.Visible then return false end
  if parent:IsA("ScreenGui") and not parent.Enabled then return false end
  parent=parent.Parent
 end
 return true
end
local function screen(item) local p=item.Parent;while p do if p:IsA("ScreenGui") then return p end;p=p.Parent end end
if scope:IsA("ScreenGui") then screenCount=1;if scope.Enabled then enabledCount=1 end end
for _,item in ipairs(items) do
 if item:IsA("ScreenGui") then screenCount=screenCount+1;if item.Enabled then enabledCount=enabledCount+1 end end
 if (item:IsA("TextLabel") or item:IsA("TextButton") or item:IsA("TextBox")) and shown(item) then
  local copy=string.lower(item.Text)
  for _,phrase in ipairs({"wasd", "space to jump", "click to play", "welcome to the ultimate", "use wasd"}) do
   if string.find(copy,phrase,1,true) and not item:GetAttribute("GPTStudioContextHint") then flag("copy_review",item,"Review permanent tutorial/filler text; keep only a requested or genuinely useful contextual hint");break end
  end
  local size=item.AbsoluteSize;local pos=item.AbsolutePosition;local gui=screen(item)
  if size.X>0 and size.Y>0 and gui and gui.AbsoluteSize.X>0 and gui.AbsoluteSize.Y>0 then
   measured=measured+1
   if item.TextFits==false then flag("text_clipped",item,"Text does not fit; check wrapping, font size and intended truncation") end
   if item.TextSize<12 and not item.TextScaled then flag("small_text_review",item,"Small text; inspect legibility at the real device size") end
   -- Compare absolute rectangles in the ScreenGui's coordinate space, including its inset.
   local origin=gui.AbsolutePosition
   if pos.X<origin.X-1 or pos.Y<origin.Y-1 or pos.X+size.X>origin.X+gui.AbsoluteSize.X+1 or pos.Y+size.Y>origin.Y+gui.AbsoluteSize.Y+1 then flag("outside_screen",item,"Visible text extends beyond ScreenGui bounds") end
   if #texts<250 then table.insert(texts,{item=item,gui=gui,x=pos.X,y=pos.Y,w=size.X,h=size.Y,z=item.ZIndex or 1}) end
  end
 end
end
for i=1,#texts do for j=i+1,#texts do
 local a,b=texts[i],texts[j]
 if a.gui==b.gui and a.z==b.z and not a.item:IsDescendantOf(b.item) and not b.item:IsDescendantOf(a.item) then
  local w=math.min(a.x+a.w,b.x+b.w)-math.max(a.x,b.x);local h=math.min(a.y+a.h,b.y+b.h)-math.max(a.y,b.y)
  if w>3 and h>3 and w*h>math.min(a.w*a.h,b.w*b.h)*.2 then flag("text_overlap_review",a.item,"Text rectangles overlap; inspect intentional overlays, strokes and actual glyphs before changing anything",b.item) end
 end
end end
return game:GetService("HttpService"):JSONEncode({scope=scope:GetFullName(),screenGuis=screenCount,enabledScreenGuis=enabledCount,measuredTextObjects=measured,layoutMeasured=measured>0,overlapSampleCapped=#texts==250,findings=findings,requiresVisualReview=true,note="Heuristic review candidates only, no automatic deletion. Zero findings does not prove good design or functional gameplay. StarterGui/edit-mode measurements may be unavailable; inspect active PlayerGui and screenshots during authorized playtests."})
`;
}
