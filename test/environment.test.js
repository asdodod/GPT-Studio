import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import fengari from 'fengari';
import {environmentPlan,environmentPlanContext,validateEnvironmentPlan,ZONE_PHASES} from '../src/environment-plan.js';
import {placementAuditCode} from '../src/placement-audit.js';
import {buildConfigArgs} from '../src/codex.js';
const plan={brief:'A large connected mountain settlement',style:'Vernacular timber',entry:'lower',zones:[
 {id:'lower',name:'Arrival',purpose:'Entry and gathering',landmark:'Gatehouse',center:[0,0,0],size:[80,30,80],assets:['Timber building kit']},
 {id:'upper',name:'Upper terrace',purpose:'Homes',landmark:'Lookout',center:[120,20,0],size:[80,30,80],assets:['Blender roof and railing kit']}
],connections:[{from:'lower',to:'upper',kind:'stairs',width:8}]};
async function folder(){await fs.mkdir('.data/tests',{recursive:true});return fs.mkdtemp(path.resolve('.data/tests/environment-'));}
const review={gameplay_view:'Entrance silhouette inspected at player height.',junctions:'Stair endpoints inspected from both directions.',supports:'Foundation contacts inspected.',joins:'Roof and rail joins checked.',asset_route:'Original Blender kit imported and visually inspected.'};
test('Large-map plan flags connectivity/elevation/overlap without certifying actual geometry',()=>{
 assert.deepEqual(validateEnvironmentPlan(plan),[]);
 assert.ok(validateEnvironmentPlan({...plan,connections:[]}).some(w=>w.kind==='unconnected_zone'));
 assert.ok(validateEnvironmentPlan({...plan,connections:[{...plan.connections[0],kind:'walk'}]}).some(w=>w.kind==='walk_elevation_change'));
 const overlap=structuredClone(plan);overlap.zones[1].center=[4,0,0];assert.ok(validateEnvironmentPlan(overlap).some(w=>w.kind==='zone_bounds_overlap_candidate'));
 assert.throws(()=>validateEnvironmentPlan({...plan,connections:[{...plan.connections[0],to:'unknown'}]}));
 const invalid=structuredClone(plan);invalid.zones[0].size[0]=NaN;assert.throws(()=>validateEnvironmentPlan(invalid));
});
test('Plan survives resume, prevents skipped passes and invalidates moved-zone neighbors',async()=>{
 const data=await folder(),cwd=path.join(data,'chat-a'),other=path.join(data,'chat-b');
 let result=await environmentPlan(data,{action:'create',...plan},cwd);assert.equal(result.unfinished.length,2);
 await assert.rejects(()=>environmentPlan(data,{action:'create',...plan},cwd),/already/);
 await assert.rejects(()=>environmentPlan(data,{action:'update_zone',zone_id:'lower',phase:'reviewed',review},cwd),/skip/);
 for(const phase of ZONE_PHASES.slice(1))await Promise.all(['lower','upper'].map(zone_id=>environmentPlan(data,{action:'update_zone',zone_id,phase,review},cwd)));
 result=await environmentPlan(data,{},cwd);assert.equal(result.unfinished.length,0);assert.ok(result.scope.includes('declarations'));
 const context=await environmentPlanContext(cwd);assert.ok(context.includes('Upper terrace'));assert.ok(context.includes('Unrelated tasks'));
 const revised=structuredClone(plan);revised.zones[1].center[0]=150;
 result=await environmentPlan(data,{action:'revise',zones:revised.zones},cwd);
 assert.equal(result.zones.find(z=>z.id==='upper').phase,'planned');assert.equal(result.zones.find(z=>z.id==='lower').phase,'built');
 assert.ok(!result.zones.find(z=>z.id==='lower').review);assert.equal((await environmentPlan(data,{},other)).status,'no_plan');
 await fs.writeFile(path.join(cwd,'environment-plan.json'),'{broken');assert.ok((await environmentPlanContext(cwd)).includes('could not be parsed'));
});
test('Reviewed plan pass needs concrete observations and route audit validates bounded inputs',async()=>{
 const data=await folder();await environmentPlan(data,{action:'create',...plan},data);
 for(const phase of ['layout','kit','built'])await environmentPlan(data,{action:'update_zone',zone_id:'lower',phase},data);
 await assert.rejects(()=>environmentPlan(data,{action:'update_zone',zone_id:'lower',phase:'reviewed',review:{}},data),/observations/);
 const route={name:'Stair to upper street',points:[[0,0,0],[12,4,0]],width:8};
 for(const input of [{},{root:'Workspace.X;Destroy()',routes:[route]},{routes:[{...route,points:[[0,NaN,0],[1,0,0]]}]},{routes:[{...route,width:1000}]},{routes:[route],max_samples:100000},{support_paths:['Workspace.A\nB']}])assert.throws(()=>placementAuditCode(input));
 const code=placementAuditCode({root:'Workspace.Тест',routes:[route],support_paths:['Workspace.Тест.Дом']});
 const {lua,lauxlib,to_luastring,to_jsstring}=fengari;const state=lauxlib.luaL_newstate();
 try{const status=lauxlib.luaL_loadstring(state,to_luastring(code));assert.equal(status,lua.LUA_OK,status?to_jsstring(lua.lua_tostring(state,-1)):'');}finally{lua.lua_close(state);}
});
test('Partial zone revisions preserve other districts, invalidate junction reviews and reject broken replacements atomically',async()=>{
 const data=await folder();await environmentPlan(data,{action:'create',...plan},data);
 for(const phase of ZONE_PHASES.slice(1))for(const zone_id of ['lower','upper'])await environmentPlan(data,{action:'update_zone',zone_id,phase,review},data);
 const changed=await environmentPlan(data,{action:'revise',zones:[{id:'upper',center:[140,20,0]}]},data);
 assert.equal(changed.zones.length,2);assert.equal(changed.zones[1].name,'Upper terrace');assert.equal(changed.zones[1].phase,'planned');assert.equal(changed.zones[0].phase,'built');assert.ok(!changed.zones[0].review);
 const before=await fs.readFile(path.join(data,'environment-plan.json'),'utf8');
 for(const zones of [[{id:'upper',center:[NaN,20,0]}],[{id:'upper'},{id:'upper'}],[{id:'new'}]])await assert.rejects(()=>environmentPlan(data,{action:'revise',zones},data));
 await assert.rejects(()=>environmentPlan(data,{action:'revise',zones_mode:'replace',zones:[changed.zones[1]]},data),/2–40/);
 assert.equal(await fs.readFile(path.join(data,'environment-plan.json'),'utf8'),before);
 const third={...plan.zones[1],id:'third',center:[250,20,0]};
 assert.equal((await environmentPlan(data,{action:'revise',zones:[third]},data)).zones.length,3);
 const replaced=await environmentPlan(data,{action:'revise',zones_mode:'replace',zones:changed.zones},data);assert.equal(replaced.zones.length,2);
});
test('MCP policy excludes Assistant geometry generation and isolates planning to the task workspace',()=>{
 const config=buildConfigArgs({studio:'StudioMCP.exe',assets:'assets.js',cwd:'C:\\App Data\\Chats\\one'});
 const studio=config.find(s=>s.startsWith('mcp_servers.Roblox_Studio='));
 assert.ok(studio.includes('disabled_tools=["generate_mesh","generate_procedural_model","subagent"]'));
 assert.ok(config.find(s=>s.startsWith('mcp_servers.studio_assets=')).includes('STUDIO_CODEX_WORKSPACE="C:\\\\App Data\\\\Chats\\\\one"'));
});
