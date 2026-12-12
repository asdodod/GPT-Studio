import fs from 'node:fs/promises';
import path from 'node:path';
import {atomicJson} from './runtime.js';
import {randomUUID} from 'node:crypto';
import {validateBlueprint,blueprintWarnings,renderBlueprint} from './environment-blueprint.js';

export const ZONE_PHASES=['planned','layout','kit','built','reviewed'];
const id=s=>typeof s==='string'&&/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(s);
const text=(s,max=500)=>typeof s==='string'&&s.trim().length>0&&s.length<=max;
const vec=(v,positive=false)=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<=100000&&(!positive||n>0));
export function validateEnvironmentPlan(input){
 if(!text(input.brief,2000))throw new Error('brief must contain 1–2000 characters');
 if(!text(input.style,300))throw new Error('style must contain 1–300 characters');
 if(!Array.isArray(input.zones)||input.zones.length<2||input.zones.length>40)throw new Error('The saved plan needs 2–40 bounded zones. revise merges supplied zones by id; zones_mode:replace explicitly replaces the full list.');
 if(!Array.isArray(input.connections)||input.connections.length>100)throw new Error('connections must be an array of up to 100 links');
 const seen=new Set();
 for(const z of input.zones){
  if(!id(z.id)||seen.has(z.id)||!text(z.name,120)||!text(z.purpose)||!text(z.landmark)||!vec(z.center)||!vec(z.size,true)||!Array.isArray(z.assets)||z.assets.length>16||z.assets.some(a=>!text(a,160))||(z.phase!==undefined&&!ZONE_PHASES.includes(z.phase)))throw new Error('Invalid or duplicate zone; define purpose, landmark, center, size and asset families');
  seen.add(z.id);
 }
 if(!seen.has(input.entry))throw new Error('Entry must reference an actual zone');
 for(const c of input.connections)if(!seen.has(c.from)||!seen.has(c.to)||c.from===c.to||!['walk','stairs','bridge','ramp','underpass','teleport'].includes(c.kind)||!Number.isFinite(c.width)||c.width<1||c.width>128)throw new Error('Connections need distinct existing zones, kind and a width in studs');
 validateBlueprint(input);
 const reached=new Set([input.entry]);
 for(let i=0;i<input.zones.length;i++)for(const c of input.connections)if(reached.has(c.from)||reached.has(c.to)){reached.add(c.from);reached.add(c.to);}
 const warnings=[];
 for(const z of input.zones)if(!reached.has(z.id))warnings.push({kind:'unconnected_zone',zone:z.id});
 for(let i=0;i<input.zones.length;i++)for(const b of input.zones.slice(i+1)){
  const a=input.zones[i];
  const overlap=[0,1,2].map(k=>Math.min(a.center[k]+a.size[k]/2,b.center[k]+b.size[k]/2)-Math.max(a.center[k]-a.size[k]/2,b.center[k]-b.size[k]/2));
  if(overlap.every(v=>v>0)&&overlap[0]*overlap[2]>.4*Math.min(a.size[0]*a.size[2],b.size[0]*b.size[2]))warnings.push({kind:'zone_bounds_overlap_candidate',zones:[a.id,b.id],note:'May be intentional; review layout and elevation. Not a geometry collision.'});
 }
 for(const c of input.connections){
  const a=input.zones.find(z=>z.id===c.from),b=input.zones.find(z=>z.id===c.to);
  if(c.kind==='walk'&&Math.abs(a.center[1]-b.center[1])>4)warnings.push({kind:'walk_elevation_change',zones:[a.id,b.id],note:'Design an explicit ramp/stair/terrain transition and verify the actual route.'});
 }
 return warnings.concat(blueprintWarnings(input));
}
async function planFile(data,workspace){
 const folder=workspace||path.join(data,'planning');await fs.mkdir(folder,{recursive:true});
 const real=await fs.realpath(folder),file=path.join(real,'environment-plan.json');
 const stat=await fs.lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e;return null;});
 if(stat?.isSymbolicLink())throw new Error('Environment plan must not be a link');
 return file;
}
const summarize=plan=>({scope:'Planning/progress declarations only. Not a scene audit, visual inspection or completion certificate.',
 brief:plan.brief,style:plan.style,entry:plan.entry,warnings:validateEnvironmentPlan(plan),connections:plan.connections,
 zones:plan.zones,structures:plan.structures||[],unfinished:plan.zones.filter(z=>z.phase!=='reviewed').map(z=>z.id),
 next:'Finish and inspect one representative zone before copying its kit. Build remaining zones in connected batches; inspect each junction from both sides. Run placement_audit_code and actual views. Reviewed status records your evidence, not independent artistic certification.'});
const planQueues=new Map();
export async function environmentPlan(data,input={},workspace=process.env.STUDIO_CODEX_WORKSPACE){
 const file=await planFile(data,workspace);
 const operation=(planQueues.get(file)||Promise.resolve()).catch(()=>{}).then(()=>applyEnvironmentPlan(file,input));
 planQueues.set(file,operation);
 try{return await operation;}finally{if(planQueues.get(file)===operation)planQueues.delete(file);}
}
async function applyEnvironmentPlan(file,{action='read',zone_id,phase,review,zones_mode='merge',...input}={}){
 let plan=await fs.readFile(file,'utf8').then(JSON.parse).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
 if(action==='create'){
  if(plan)throw new Error('This chat already has an environment plan. Read/update its zones; do not overwrite ongoing work.');
  validateEnvironmentPlan(input);
  plan={version:1,brief:input.brief,style:input.style,entry:input.entry,connections:input.connections,structures:input.structures||[],zones:input.zones.map(z=>({...z,phase:'planned'}))};
 }else if(action==='revise'){
  if(!plan)throw new Error('Create the plan first');
  if(!['merge','replace'].includes(zones_mode))throw new Error('zones_mode must be merge or replace');
  const proposed={...plan,...input};
  if(input.zones!==undefined&&zones_mode==='merge'){
   if(!Array.isArray(input.zones)||input.zones.length>40)throw new Error('revise zones must be an array of at most 40 updates keyed by id');
   const updates=new Map();
   for(const zone of input.zones){if(!zone||!id(zone.id)||updates.has(zone.id))throw new Error('revise zones need unique valid ids');updates.set(zone.id,zone);}
   proposed.zones=plan.zones.map(old=>({...old,...updates.get(old.id)})).concat(input.zones.filter(zone=>!plan.zones.some(old=>old.id===zone.id)));
  }
  validateEnvironmentPlan(proposed);
  const clean=z=>{const {id,name,purpose,landmark,center,size,assets}=z;return {id,name,purpose,landmark,center,size,assets};};
  const changedConnections=JSON.stringify(proposed.connections)!==JSON.stringify(plan.connections);
  const dirty=new Set(proposed.zones.filter(z=>{const old=plan.zones.find(o=>o.id===z.id);return !old||JSON.stringify(clean(old))!==JSON.stringify(clean(z));}).map(z=>z.id));
  if(JSON.stringify(proposed.structures||[])!==JSON.stringify(plan.structures||[])){
   const a=new Map((plan.structures||[]).map(s=>[s.id,s])),b=new Map((proposed.structures||[]).map(s=>[s.id,s]));
   for(const key of new Set([...a.keys(),...b.keys()]))if(JSON.stringify(a.get(key))!==JSON.stringify(b.get(key))){if(a.get(key))dirty.add(a.get(key).zone_id);if(b.get(key))dirty.add(b.get(key).zone_id);}
  }
  const neighbors=new Set();for(const c of [...plan.connections,...proposed.connections]){if(dirty.has(c.from))neighbors.add(c.to);if(dirty.has(c.to))neighbors.add(c.from);}
  proposed.zones=proposed.zones.map(z=>{
   const old=plan.zones.find(o=>o.id===z.id);
   if(dirty.has(z.id))return {...clean(z),phase:'planned'};
   if((changedConnections||neighbors.has(z.id))&&old.phase==='reviewed')return {...clean(old),phase:'built'};
   return old;
  });
  plan=proposed;
 }else if(action==='update_zone'){
  if(!plan)throw new Error('Create the plan first');
  const z=plan.zones.find(z=>z.id===zone_id),next=ZONE_PHASES.indexOf(phase);
  if(!z||next<0)throw new Error('Choose an existing zone and phase');
  const before=ZONE_PHASES.indexOf(z.phase);
  if(next>before+1)throw new Error('Do not skip zone passes: layout → kit → built → reviewed');
  if(next===4&&(!review||!['gameplay_view','junctions','supports','joins','asset_route'].every(k=>text(review[k],1200))))throw new Error('Reviewed needs concrete observations for gameplay_view, junctions, supports, joins and asset_route');
  z.phase=phase;
  if(next===4)z.review=review;else delete z.review;
 }else if(action!=='read')throw new Error('Unknown environment plan action');
 if(!plan)return {status:'no_plan',next:'For a substantial map create connected zones with world-space envelopes, landmarks and asset families before large placement scripts.'};
 if(action!=='read'){plan.updatedAt=new Date().toISOString();await atomicJson(file,plan);}
 return {status:'plan_records',file,...summarize(plan)};
}
export async function environmentDrawing(data,{zone_id,route_index}={},workspace=process.env.STUDIO_CODEX_WORKSPACE){
 const plan=await environmentPlan(data,{action:'read'},workspace);
 if(plan.status==='no_plan')throw new Error('Create a coordinate plan before drawing it');
 const {svg,png,warnings,scope}=renderBlueprint(plan,{zone_id,route_index});
 const id=randomUUID(),folder=path.join(data,'assets',id);await fs.mkdir(folder,{recursive:true});
 await fs.writeFile(path.join(folder,'plan.svg'),svg);await fs.writeFile(path.join(folder,'preview.png'),png);
 await atomicJson(path.join(folder,'plan.json'),{brief:plan.brief,style:plan.style,entry:plan.entry,zones:plan.zones,connections:plan.connections,structures:plan.structures});
 await atomicJson(path.join(folder,'asset.json'),{kind:'environment-plan',label:zone_id?'Plan · '+zone_id:'Environment working plan'});
 return {png,report:{status:'plan_drawing',job_id:id,label:zone_id?'Plan · '+zone_id:'Environment working plan',files:['plan.svg','preview.png','plan.json'].map(name=>({name,path:path.join(folder,name)})),warnings,scope,zone_id:zone_id||null,route_index:route_index??null,next:'Inspect this real plan drawing before construction; revise the saved coordinates when the layout changes, redraw, then build from the same data. A schematic connection without waypoints is not a verified route.'}};
}
export async function environmentPlanContext(workspace){
 const file=path.join(workspace,'environment-plan.json');
 const stat=await fs.lstat(file).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
 if(!stat||!stat.isFile()||stat.size>512000)return '';
 try{
  const plan=await fs.readFile(file,'utf8').then(JSON.parse);validateEnvironmentPlan(plan);
  return '\n# Saved map work plan (records, not proof of inspection)\n'+JSON.stringify({brief:plan.brief,style:plan.style,connections:plan.connections,zones:plan.zones.map(({id,name,phase,center,size})=>({id,name,phase,center,size})),unfinished:plan.zones.filter(z=>z.phase!=='reviewed').map(z=>z.id)})+'\nRead environment_plan for details when working on this map. Preserve prior work and recheck affected junctions. A reviewed flag does not replace fresh scene evidence. Unrelated tasks must not resume map construction.\n';
 }catch{return '\nA saved environment-plan.json could not be parsed/validated. For map work inspect and repair its records; do not treat it as scene evidence. Unrelated tasks can proceed.\n';}
}
