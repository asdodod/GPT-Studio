// Original coordinate-based planning diagram. It depicts plan data, not the Studio scene.
import {Resvg} from '@resvg/resvg-js';
const vector=v=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<=100000);
const label=s=>typeof s==='string'&&s.trim()&&s.length<=160;
export function validateBlueprint(plan){
 if(plan.structures!==undefined&&(!Array.isArray(plan.structures)||plan.structures.length>96))throw new Error('Use up to 96 main structure/obstacle envelopes, not every decorative part');
 const ids=new Set();
 for(const s of plan.structures||[]){
  if(!/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(s.id)||ids.has(s.id)||!label(s.name)||!vector(s.center)||!vector(s.size)||s.size.some(v=>v<=0)||!Number.isFinite(s.yaw??0)||Math.abs(s.yaw??0)>360||!['building','wall','bridge','stairs','platform','landmark','vegetation'].includes(s.kind)||!plan.zones.some(z=>z.id===s.zone_id)||(s.obstacle!==undefined&&typeof s.obstacle!=='boolean'))throw new Error('Structure envelopes need a unique ID, zone, name, kind, center, positive size and yaw in degrees');
  ids.add(s.id);
 }
 for(const c of plan.connections){
  if(c.waypoints!==undefined&&(!Array.isArray(c.waypoints)||c.waypoints.length<2||c.waypoints.length>32||c.waypoints.some(p=>!vector(p))))throw new Error('Use 2–32 actual world feet-height waypoints per connection');
  if(c.headroom!==undefined&&(!Number.isFinite(c.headroom)||c.headroom<3||c.headroom>20))throw new Error('Headroom must be 3–20 studs');
 }
}
function local(point,s){const x=point[0]-s.center[0],z=point[2]-s.center[2],a=(s.yaw||0)*Math.PI/180;return [x*Math.cos(a)-z*Math.sin(a),point[1]-s.center[1],x*Math.sin(a)+z*Math.cos(a)];}
// Segment against expanded OBB: conservative corridor/body candidates, not CSG.
export function corridorIntersection(a,b,width,headroom,s){
 const p=local(a,s),q=local(b,s),min=[-s.size[0]/2-width/2,-s.size[1]/2-headroom,-s.size[2]/2-width/2],max=[s.size[0]/2+width/2,s.size[1]/2-.08,s.size[2]/2+width/2];
 let enter=0,leave=1;
 for(let i=0;i<3;i++){
  const d=q[i]-p[i];if(Math.abs(d)<1e-9){if(p[i]<=min[i]||p[i]>=max[i])return null;continue;}
  let x=(min[i]-p[i])/d,y=(max[i]-p[i])/d;if(x>y)[x,y]=[y,x];enter=Math.max(enter,x);leave=Math.min(leave,y);if(enter>=leave)return null;
 }
 return {enter,leave,at:a.map((v,i)=>v+(b[i]-v)*(enter+leave)/2)};
}
export function blueprintWarnings(plan){
 const warnings=[];
 for(const s of plan.structures||[]){
  const z=plan.zones.find(z=>z.id===s.zone_id);if(!z)continue;
  const a=(s.yaw||0)*Math.PI/180,c=Math.abs(Math.cos(a)),n=Math.abs(Math.sin(a));
  const half=[c*s.size[0]/2+n*s.size[2]/2,s.size[1]/2,n*s.size[0]/2+c*s.size[2]/2];
  if(s.center.some((v,i)=>Math.abs(v-z.center[i])+half[i]>z.size[i]/2+.05))warnings.push({kind:'structure_outside_zone_candidate',structure:s.id,zone:z.id,at:s.center,note:'Occupied envelope extends beyond its assigned zone. Shared bridges/boundaries may be intentional; inspect neighboring routes and the full footprint.'});
 }
 for(const [route,c] of plan.connections.entries()){
  if(!c.waypoints)continue;
  for(const [end,zoneId] of [[0,c.from],[c.waypoints.length-1,c.to]]){
   const p=c.waypoints[end],z=plan.zones.find(z=>z.id===zoneId);
   if(z&&p.some((n,i)=>Math.abs(n-z.center[i])>z.size[i]/2+2))warnings.push({kind:'route_endpoint_outside_zone',route,zone:zoneId,at:p});
  }
  if(c.kind==='teleport')continue;
  for(const s of plan.structures||[]){
   if(s.obstacle===false)continue;
   for(let i=0;i<c.waypoints.length-1;i++){
    const hit=corridorIntersection(c.waypoints[i],c.waypoints[i+1],c.width,c.headroom??7,s);
    if(hit){warnings.push({kind:'planned_corridor_obstruction_candidate',route,segment:i,structure:s.id,at:hit.at,note:'Expanded envelope candidate. Inspect intended openings/steps and actual Studio geometry; do not auto-delete.'});break;}
   }
  }
 }
 return warnings;
}
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const fmt=n=>Number(n.toFixed(1)).toString();
const palette=['#cae1f1','#e7dfc8','#d8e9d4','#e3d9ee','#f0d8ce','#d1e9e3'];
export function renderBlueprint(plan,{zone_id,route_index}={}){
 validateBlueprint(plan);
 const zone=zone_id?plan.zones.find(z=>z.id===zone_id):null;
 if(zone_id&&!zone)throw new Error('Choose an existing zone for the detail drawing');
 if(route_index!==undefined&&(!Number.isInteger(route_index)||route_index<0||route_index>=plan.connections.length))throw new Error('Choose an existing connection index for the profile');
 const zones=zone?[zone]:plan.zones;
 const structures=(plan.structures||[]).filter(s=>!zone||s.zone_id===zone.id);
 const extents=zones.flatMap(z=>[[z.center[0]-z.size[0]/2,z.center[2]-z.size[2]/2],[z.center[0]+z.size[0]/2,z.center[2]+z.size[2]/2]]);
 if(!zone)for(const c of plan.connections)for(const p of c.waypoints||[])extents.push([p[0],p[2]]);
 const lo=[0,1].map(i=>Math.min(...extents.map(p=>p[i]))),hi=[0,1].map(i=>Math.max(...extents.map(p=>p[i])));
 const width=hi[0]-lo[0],depth=hi[1]-lo[1],scale=Math.min(810/Math.max(width,1),650/Math.max(depth,1));
 const cx=(lo[0]+hi[0])/2,cz=(lo[1]+hi[1])/2;
 const x=v=>475+(v-cx)*scale,y=v=>442+(v-cz)*scale;
 const targetGrid=Math.max(width,depth)/12||1,unit=10**Math.floor(Math.log10(targetGrid));
 const grid=[1,2,5,10].find(n=>n*unit>=targetGrid)*unit;
 const lines=[],bodies=[],routes=[],labels=[],markers=[];
 for(let v=Math.ceil(lo[0]/grid)*grid,n=0;v<=hi[0]&&n<100;v+=grid,n++)lines.push(`<path d="M${x(v)} 110V785"/><text x="${x(v)+3}" y="802">${fmt(v)}</text>`);
 for(let v=Math.ceil(lo[1]/grid)*grid,n=0;v<=hi[1]&&n<100;v+=grid,n++)lines.push(`<path d="M55 ${y(v)}H895"/><text x="12" y="${y(v)+4}">${fmt(v)}</text>`);
 for(const [i,z] of zones.entries()){
  const color=palette[plan.zones.indexOf(z)%palette.length],w=z.size[0]*scale,h=z.size[2]*scale;
  bodies.push(`<rect x="${x(z.center[0])-w/2}" y="${y(z.center[2])-h/2}" width="${w}" height="${h}" fill="${color}" fill-opacity=".45" stroke="#8496a3" stroke-dasharray="6 4"/>`);
  labels.push(`<text x="${x(z.center[0])-w/2+7}" y="${y(z.center[2])-h/2+17}" font-size="13" font-weight="600">${escape(z.id)} · ${fmt(z.size[0])} × ${fmt(z.size[2])} · Y ${fmt(z.center[1])}</text>`);
 }
 for(const s of structures){
  const w=s.size[0]*scale,h=s.size[2]*scale,fill=s.kind==='bridge'?'#cfad79':s.kind==='stairs'?'#d5d0bf':'#c0c7ce';
  bodies.push(`<g transform="translate(${x(s.center[0])} ${y(s.center[2])}) rotate(${-s.yaw||0})"><rect x="${-w/2}" y="${-h/2}" width="${w}" height="${h}" fill="${fill}" stroke="#596571" stroke-width="1.5"/>${s.kind==='stairs'?Array.from({length:8},(_,i)=>`<path d="M${-w/2} ${-h/2+h*i/8}h${w}" stroke="#7d796c"/>`).join(''):''}</g>`);
  labels.push(`<text x="${x(s.center[0])+5}" y="${y(s.center[2])-5}" font-size="12" paint-order="stroke" stroke="#fff" stroke-width="3">${escape(s.id)}</text>`);
 }
 const visible=plan.connections.map((c,index)=>({c,index})).filter(({c})=>!zone||c.from===zone.id||c.to===zone.id);
 for(const {c,index} of visible){
  const way=c.waypoints||[plan.zones.find(z=>z.id===c.from).center,plan.zones.find(z=>z.id===c.to).center];
  const points=way.map(p=>`${x(p[0])},${y(p[2])}`).join(' ');
  routes.push(`<polyline points="${points}" fill="none" stroke="${c.waypoints?'#36a899':'#949ca5'}" stroke-opacity=".23" stroke-width="${Math.max(2,c.width*scale)}" stroke-linejoin="round"/><polyline points="${points}" fill="none" stroke="${c.waypoints?'#167d70':'#767f8a'}" stroke-width="2" stroke-dasharray="${c.waypoints?'8 4':'3 6'}"/>`);
  const p=way[Math.floor(way.length/2)];labels.push(`<text x="${x(p[0])+7}" y="${y(p[2])+15}" font-size="12" paint-order="stroke" stroke="#fff" stroke-width="3">R${index}: ${escape(c.kind)}, w ${c.width}</text>`);
 }
 const warnings=blueprintWarnings(plan);
 for(const w of warnings)markers.push(`<circle cx="${x(w.at[0])}" cy="${y(w.at[2])}" r="8" fill="#d74d44" stroke="white" stroke-width="2"/>`);
 const selected=route_index!==undefined?plan.connections[route_index]:(visible.find(({c})=>c.waypoints)?.c||visible[0]?.c);
 let profile='<text x="938" y="168">No connection profile</text>';
 if(selected){
  const points=selected.waypoints||[plan.zones.find(z=>z.id===selected.from).center,plan.zones.find(z=>z.id===selected.to).center];
  const distances=[0];for(let i=1;i<points.length;i++)distances.push(distances.at(-1)+Math.hypot(points[i][0]-points[i-1][0],points[i][2]-points[i-1][2]));
  const minY=Math.min(...points.map(p=>p[1])),maxY=Math.max(...points.map(p=>p[1]))+(selected.headroom??7),span=Math.max(1,distances.at(-1));
  const px=d=>946+d/span*288,py=v=>330-(v-minY)/Math.max(1,maxY-minY)*145;
  const line=points.map((p,i)=>`${px(distances[i])},${py(p[1])}`).join(' '),head=points.map((p,i)=>`${px(distances[i])},${py(p[1]+(selected.headroom??7))}`).join(' ');
  profile=`<text x="938" y="158" font-weight="600">R${plan.connections.indexOf(selected)}: ${escape(selected.from)} → ${escape(selected.to)}</text><path d="M938 340H1242M938 175V340" stroke="#a3adb5"/><polyline points="${head}" fill="none" stroke="#88bdb5" stroke-dasharray="4 4"/><polyline points="${line}" fill="none" stroke="#147f70" stroke-width="3"/>${points.map((p,i)=>`<circle cx="${px(distances[i])}" cy="${py(p[1])}" r="4" fill="#147f70"/>`).join('')}<text x="946" y="365">Length ${fmt(span)} · feet Y ${fmt(minY)}–${fmt(Math.max(...points.map(p=>p[1])))}</text><text x="946" y="386">Width ${selected.width} · headroom ${selected.headroom??7}</text><text x="946" y="408" fill="#687681">${selected.waypoints?'Explicit feet-height waypoints':'SCHEMATIC: zone-center connection'}</text>`;
 }
 const legend=structures.slice(0,14).map((s,i)=>`<text x="938" y="${463+i*21}" font-size="12">${escape(s.id)} · ${escape(s.kind)} · Y ${fmt(s.center[1]-s.size[1]/2)}–${fmt(s.center[1]+s.size[1]/2)}</text>`).join('');
 const entry=plan.zones.find(z=>z.id===plan.entry);
 if(!zone||zone.id===entry.id)markers.push(`<circle cx="${x(entry.center[0])}" cy="${y(entry.center[2])}" r="12" fill="#167e59" stroke="white" stroke-width="2"/><text x="${x(entry.center[0])+17}" y="${y(entry.center[2])+5}" font-weight="600">ENTRY</text>`);
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="940" viewBox="0 0 1280 940"><rect width="1280" height="940" fill="#f7f8f7"/><style>text{font-family:'Segoe UI',sans-serif;fill:#263442;font-size:14px}</style><text x="28" y="35" font-size="23" font-weight="700">WORKING PLAN${zone?' · '+escape(zone.name):''}</text><text x="28" y="61">${escape(plan.brief.slice(0,130))}</text><text x="28" y="85" fill="#687681">World studs · top X/Z · ${escape(plan.style.slice(0,80))} · exact plan coordinates, not a Studio capture</text><rect x="8" y="100" width="904" height="717" fill="white" stroke="#b5bfc5"/><g stroke="#e5e9ec" stroke-width="1" fill="#8b969f">${lines.join('')}</g><defs><clipPath id="map"><rect x="55" y="110" width="840" height="675"/></clipPath></defs><g clip-path="url(#map)">${bodies.join('')}${routes.join('')}${labels.join('')}${markers.join('')}</g><text x="938" y="126" font-size="18" font-weight="600">ROUTE HEIGHT PROFILE</text>${profile}<text x="938" y="438" font-weight="600">OCCUPIED ENVELOPES</text>${legend}<text x="28" y="845">${warnings.length} planned route/envelope candidates · ${structures.length} structures · ${visible.length} connections · grid ${grid} studs</text><text x="28" y="871">Green: reserved walking corridor / entry. Red: inspect possible route or endpoint conflict.</text><text x="28" y="896">Dashed grey connections are schematic until waypoints are supplied. Envelopes do not prove actual mesh collisions.</text><text x="28" y="921">Build from these coordinates, then check real supports, openings, headroom, route continuity and client playback in Studio.</text></svg>`;
 const output=svg.replace(';font-size:14px','').replace('<g stroke="#e5e9ec" stroke-width="1" fill="#8b969f">','<g stroke="#e5e9ec" stroke-width="1" fill="#8b969f" font-size="12">');
 return {svg:output,png:new Resvg(output).render().asPng(),warnings,scope:'Coordinate-based plan, conservative envelope candidates and a selected route-height profile. Not a Studio screenshot, exact collision solver or proof of build completion.'};
}
