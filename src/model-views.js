import { randomUUID } from 'node:crypto';
import { Resvg } from '@resvg/resvg-js';
import { McpClient } from './mcp-client.js';
import { findStudioMcp } from './runtime.js';
import { discoverStudioWindows } from './studio-connection.js';

const axes = ['-Z', '+X', '+Z', '-X'];
const labels = ['Side', 'Plan', 'Front', 'Three-quarter'];
export const modelViewsTool = {
  name: 'model_views',
  description: 'Inspect a vehicle or prop in Studio Edit. Returns a sheet of side, plan, front and three-quarter screenshots, dimensions, intersecting parts and coplanar face candidates. Use after shaping and after repairs. Exact unique path under Workspace. Forward is local to the target pivot, Y up. No edits or playtest.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['studio_id', 'target'], properties: {
    studio_id: { type: 'string', maxLength: 200 },
    target: { type: 'string', description: 'Example: Workspace.Garage.Rover', maxLength: 300 },
    forward: { type: 'string', enum: axes }
  } },
  annotations: { readOnlyHint: true }
};

// Fit all corners with perspective and a margin. Invisible collisions and pivots
// should not zoom the camera out. The code never assigns CFrame to the camera.
export function modelViewCode(target, forward = '-Z') {
  if (typeof target !== 'string' || target.length > 300 || !/^Workspace(?:\.[^.\x00-\x1f]+){1,24}$/i.test(target)
      || !axes.includes(forward)) throw new Error('Choose a Workspace child and a valid local forward axis');
  const names = target.split('.').slice(1).map(name => JSON.stringify(name)).join(',');
  return `local obj = workspace
for _,name in ipairs({${names}}) do
    local match
    for _,child in ipairs(obj:GetChildren()) do
        if child.Name == name then assert(not match, "Ambiguous child: "..name) match = child end
    end
    obj = assert(match, "Missing child: "..name)
end
assert(obj:IsA("Model") or obj:IsA("BasePart"), "Choose a Model or BasePart")
local pivot = obj:GetPivot() * CFrame.Angles(0, math.rad(${-90 * axes.indexOf(forward)}), 0)
local parts = obj:GetDescendants()
assert(#parts <= 12000, "Choose a smaller assembly")
table.insert(parts, obj)
local corners = {}
local boxes = {}
local lo, hi
for _,part in ipairs(parts) do
    if part:IsA("BasePart") and part.Transparency < 1 then
        local cf = pivot:ToObjectSpace(part.CFrame)
        if #boxes < 800 then
            local block = part:IsA("Part") and part.Shape == Enum.PartType.Block and not part:FindFirstChildWhichIsA("DataModelMesh")
            local function v(p) return {p.X,p.Y,p.Z} end
            table.insert(boxes,{name=string.sub(part:GetFullName(),1,180).." #"..part.Color:ToHex().." @"..string.format("%.2f,%.2f,%.2f",part.Position.X,part.Position.Y,part.Position.Z),block=block,
                color=part.Color:ToHex(),pos=v(cf.Position),half=v(part.Size*0.5),
                axes={v(cf.RightVector),v(cf.UpVector),v(-cf.LookVector)}})
        end
        for x=-1,1,2 do for y=-1,1,2 do for z=-1,1,2 do
            local p = cf * (part.Size * Vector3.new(x,y,z) * 0.5)
            lo = lo and lo:Min(p) or p
            hi = hi and hi:Max(p) or p
            table.insert(corners,p)
        end end end
    end
end
assert(lo, "No visible parts")
local center, size = (lo+hi)*0.5, hi-lo
local cam = workspace.CurrentCamera
local aspect = cam.ViewportSize.X / math.max(cam.ViewportSize.Y,1)
local tanV = math.tan(math.rad(cam.FieldOfView*0.5))
local tanH = tanV * math.clamp(aspect,0.4,2.2)
local function xyz(p) return {p.X,p.Y,p.Z} end
local views = {}
for _,dir in ipairs({Vector3.new(1,0.035,0),Vector3.new(0,1,0.025),Vector3.new(0,0.045,-1),Vector3.new(0.72,0.38,-1)}) do
    local axis = dir.Unit
    local view = CFrame.lookAt(center,center-axis)
    local dist = 1
    for _,corner in ipairs(corners) do
        local q = view:PointToObjectSpace(corner)
        dist = math.max(dist, q.Z + math.max(1,1.17*math.abs(q.X)/tanH,1.17*math.abs(q.Y)/tanV))
    end
    table.insert(views,{camera_position=xyz(pivot*(center+axis*dist)),look_at_position=xyz(pivot*center)})
end
return game:GetService("HttpService"):JSONEncode({views=views,width=size.X,height=size.Y,length=size.Z,visibleParts=#corners/8,boxes=boxes})`;
}

const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const radius = (box,n) => box.axes.reduce((r,axis,i) => r + box.half[i]*Math.abs(dot(n,axis)),0);
// Separating axis test: face normals alone miss skew edge/edge separations.
// Exclude flush butt joints before looking for shared outward-facing surfaces.
function intersection(a,b) {
  const d = b.pos.map((n,i)=>n-a.pos[i]);
  let depth = Infinity;
  for (const n of [...a.axes,...b.axes,...a.axes.flatMap(u=>b.axes.map(v=>cross(u,v)))]) {
    const norm = Math.sqrt(dot(n,n));
    if (norm < 1e-6) continue;
    const overlap = (radius(a,n)+radius(b,n)-Math.abs(dot(n,d)))/norm;
    if (overlap <= 0.002) return;
    depth = Math.min(depth,overlap);
  }
  const solid = a.block && b.block;
  const flush = solid && a.axes.some((n,i)=>b.axes.some((m,j)=>
    Math.abs(dot(n,m)) > 0.999999 && Math.abs(Math.abs(dot(n,d))-Math.abs(a.half[i]-b.half[j])) < 0.005));
  if (!flush && depth < 0.05) return;
  return { a:a.name, b:b.name, depth:+depth.toFixed(3), kind:!solid?'boundsOnly':flush?'sharedFace':'penetration',
    differentColors:a.color!==b.color };
}

export function modelContacts(boxes,total=boxes.length) {
  const sorted = boxes.map(b=>{
    const r = radius(b,[1,0,0]);
    return { b, min:b.pos[0]-r, max:b.pos[0]+r };
  }).sort((a,b)=>a.min-b.min);
  const groups = { sharedFace:[], penetration:[], boundsOnly:[] };
  let comparisons=0;
  outer: for (const [i,a] of sorted.entries()) {
    for (let j=i+1;j<sorted.length && sorted[j].min<a.max;j++) {
      if (++comparisons>40000) break outer;
      const hit = intersection(a.b,sorted[j].b);
      if (hit) groups[hit.kind].push(hit);
    }
  }
  const result = { sampledParts:boxes.length, truncated:boxes.length<total || comparisons>40000 };
  for (const [kind,hits] of Object.entries(groups)) {
    hits.sort((a,b)=>Number(b.differentColors)-Number(a.differentColors)||b.depth-a.depth);
    const families=new Map();
    for (const hit of hits) {
      const colors=[hit.a,hit.b].map(name=>name.match(/#[a-f0-9]{6}/i)?.[0] || name).sort();
      const key=[...colors,hit.depth].join('/');
      if (!families.has(key)) families.set(key,{...hit,similarPairs:0});
      families.get(key).similarPairs++;
    }
    result[kind]={ count:hits.length, examples:Array.from(families.values()).slice(0,kind==='boundsOnly'?3:8) };
  }
  return result;
}

const text = r => (r.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n');
const vector = a => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite);
export async function modelViews({ studio_id, target, forward }, { resolveStudio = findStudioMcp, createClient = file => new McpClient(file) } = {}) {
  const code = modelViewCode(target, forward);
  if (typeof studio_id !== 'string' || !studio_id.trim() || studio_id.length > 200) throw new Error('Choose the intended Studio ID');
  const file = await resolveStudio();
  if (!file) throw new Error('Studio MCP unavailable');
  const client = createClient(file);
  async function call(name, args = {}) {
    const result = await client.request('tools/call', { name, arguments: { studio_id, ...args } }, 30000);
    if (result.isError) throw new Error(text(result).slice(0,500) || name + ' failed');
    return result;
  }
  try {
    await client.connect();
    const studios = await discoverStudioWindows(client, { studioId: studio_id });
    if (!studios.some(s => s.id === studio_id)) throw new Error('Selected Studio is unavailable');
    if (!text(await call('get_studio_state')).includes('Available DataModels: Edit')) throw new Error('Model views require Edit mode');
    const { views, width, height, length, visibleParts, boxes } = JSON.parse(text(await call('execute_luau', { datamodel_type: 'Edit', code })));
    if (!Array.isArray(views) || views.length !== labels.length || !views.every(v => vector(v.camera_position) && vector(v.look_at_position))
        || ![width,height,length,visibleParts].every(n => Number.isFinite(n) && n > 0)) throw new Error('Invalid model bounds');
    const contacts = modelContacts(boxes,visibleParts);
    const cells = [];
    for (const [i, { camera_position, look_at_position }] of views.entries()) {
      const result = await call('screen_capture', { camera_position, look_at_position, capture_id: 'ModelView_' + randomUUID() });
      const image = result.content?.find(b => b.type === 'image');
      if (!image?.data || image.data.length > 16*1024*1024) throw new Error('Missing or oversized model frame');
      const bytes = Buffer.from(image.data, 'base64');
      const mime = bytes.subarray(0,8).toString('hex') === '89504e470d0a1a0a' ? 'image/png' : bytes.subarray(0,3).toString('hex') === 'ffd8ff' ? 'image/jpeg' : null;
      if (!mime || mime !== image.mimeType) throw new Error('Invalid model frame');
      const x = i%2*720, y = Math.floor(i/2)*448;
      cells.push(`<image x="${x}" y="${y}" width="720" height="416" preserveAspectRatio="xMidYMid meet" xlink:href="data:${mime};base64,${bytes.toString('base64')}"/><text x="${x+12}" y="${y+439}" fill="#fff" font-family="sans-serif" font-size="18">${labels[i]}</text>`);
    }
    const sheet = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1440" height="896"><rect width="100%" height="100%" fill="#15171b"/>${cells.join('')}</svg>`).render().asPng();
    const report = { target, width, height, length, visibleParts, views: labels, contacts, scope: 'Edit only. SharedFace flags possible flicker. Penetration measures block overlap in studs. BoundsOnly includes non-blocks and can be false positives. Inspect candidates and intentional joints before any change. Recheck truncated groups separately. Judge outline, gaps and obstructions visually. Verify runtime separately when authorized.' };
    return { content: [{ type:'text', text: JSON.stringify(report) }, { type:'image', mimeType:'image/png', data:sheet.toString('base64') }] };
  } finally { client.close(); }
}
