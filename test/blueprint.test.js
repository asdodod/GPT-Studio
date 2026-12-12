import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {renderBlueprint,blueprintWarnings,corridorIntersection} from '../src/environment-blueprint.js';
import {environmentPlan,environmentDrawing,ZONE_PHASES} from '../src/environment-plan.js';
import {summarizeEvent,Workspace} from '../src/workspace.js';
const plan={brief:'Two-level pavilion <script> & route test',style:'Timber and stone',entry:'arrival',zones:[
 {id:'arrival',name:'Arrival',purpose:'Approach',landmark:'Entry canopy',center:[0,0,-20],size:[40,20,40],assets:[]},
 {id:'garden',name:'Garden',purpose:'Exit',landmark:'Garden court',center:[0,0,20],size:[40,20,40],assets:[]}
],connections:[{from:'arrival',to:'garden',kind:'underpass',width:6,headroom:7,waypoints:[[0,0,-20],[0,0,20]]}],structures:[
 {id:'gallery',name:'Gallery deck',zone_id:'arrival',kind:'bridge',center:[0,6,0],size:[28,2,8],yaw:0}
]};
async function folder(){await fs.mkdir('.data/tests',{recursive:true});return fs.mkdtemp(path.resolve('.data/tests/blueprint-'));}
test('Corridor envelope checks distinguish a low bridge from usable headroom and walking on its deck',()=>{
 assert.ok(blueprintWarnings(plan).some(w=>w.kind==='planned_corridor_obstruction_candidate'));
 const clear=structuredClone(plan);clear.structures[0].center[1]=12;
 assert.ok(!blueprintWarnings(clear).some(w=>w.kind==='planned_corridor_obstruction_candidate'));
 assert.equal(corridorIntersection([0,7,-20],[0,7,20],6,7,plan.structures[0]),null);
 const rotated={...plan.structures[0],center:[0,2,0],size:[3,4,12],yaw:45};
 assert.ok(corridorIntersection([-20,0,0],[20,0,0],4,7,rotated));
 const wrongEnd=structuredClone(plan);wrongEnd.connections[0].waypoints[1]=[500,0,500];assert.ok(blueprintWarnings(wrongEnd).some(w=>w.kind==='route_endpoint_outside_zone'));
 const outside=structuredClone(plan);outside.structures[0]={...outside.structures[0],center:[18,0,-20],size:[8,2,8],yaw:45};
 assert.ok(blueprintWarnings(outside).some(w=>w.kind==='structure_outside_zone_candidate'));
 outside.structures[0].center[0]=0;assert.ok(!blueprintWarnings(outside).some(w=>w.kind==='structure_outside_zone_candidate'));
});
test('Drawing uses exact plan coordinates/profile, escapes labels and renders a real bounded PNG',()=>{
 const result=renderBlueprint(plan);
 assert.ok(result.svg.includes('&lt;script&gt; &amp; route test'));assert.ok(!result.svg.includes('<script>'));
 assert.ok(result.svg.includes('ROUTE HEIGHT PROFILE'));assert.ok(result.svg.includes('Gallery')||result.svg.includes('gallery'));
 assert.equal(result.png.readUInt32BE(16),1280);assert.equal(result.png.readUInt32BE(20),940);
 const detail=renderBlueprint(plan,{zone_id:'arrival',route_index:0});assert.ok(detail.png.length>10000);
 assert.throws(()=>renderBlueprint(plan,{zone_id:'missing'}));assert.throws(()=>renderBlueprint(plan,{route_index:99}));
 const schematic=structuredClone(plan);delete schematic.connections[0].waypoints;assert.ok(renderBlueprint(schematic).svg.includes('SCHEMATIC'));
});
test('Saved plan drawings are real persistent image assets; history stores references without image payloads',async()=>{
 const data=await folder(),workspace=path.join(data,'workspaces','one');
 await environmentPlan(data,{action:'create',...plan},workspace);
 const drawing=await environmentDrawing(data,{},workspace),id=drawing.report.job_id;
 const app=new Workspace({data});await app.init();
 assert.ok((await app.listAssets()).some(a=>a.id===id&&a.kind==='environment-plan'&&a.preview));
 const image=await app.assetImage(id);assert.ok(image.startsWith('data:image/png;base64,'));await assert.rejects(()=>app.assetImage('../settings'));
 const event={type:'item.completed',item:{type:'mcp_tool_call',server:'studio_assets',tool:'environment_plan',result:{content:[{type:'text',text:JSON.stringify({...drawing.report,longField:'x'.repeat(18000)})},{type:'image',data:'not-persisted-binary'}]}}};
 const message=summarizeEvent(event);assert.equal(message.artifact.id,id);assert.equal(message.artifact.type,'environment-plan');assert.ok(!JSON.stringify(message).includes('not-persisted-binary'));assert.ok(message.detail.length<=16000);
 event.item.result.isError=true;assert.ok(!summarizeEvent(event).artifact);
});
test('Moving a planned bridge invalidates its zone and reviewed adjacent junction',async()=>{
 const data=await folder();await environmentPlan(data,{action:'create',...plan},data);
 const review=Object.fromEntries(['gameplay_view','junctions','supports','joins','asset_route'].map(k=>[k,'Actual view inspected for '+k]));
 for(const phase of ZONE_PHASES.slice(1))for(const zone_id of ['arrival','garden'])await environmentPlan(data,{action:'update_zone',zone_id,phase,review},data);
 const moved=structuredClone(plan.structures);moved[0].center[1]=12;
 const result=await environmentPlan(data,{action:'revise',structures:moved},data);
 assert.equal(result.zones.find(z=>z.id==='arrival').phase,'planned');assert.equal(result.zones.find(z=>z.id==='garden').phase,'built');
 assert.ok(!result.warnings.some(w=>w.kind==='planned_corridor_obstruction_candidate'));
});
