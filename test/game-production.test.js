import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import fengari from 'fengari';
import {gamePlan,gamePlanContext} from '../src/game-plan.js';
import {gameFocus,gameDirection,GameReview} from '../src/game-review.js';
import {gameProbe} from '../src/game-probe.js';
import {modelContacts,modelViewCode,modelViews} from '../src/model-views.js';
import {needsVisualReview} from '../src/studio-vision.js';

test('A game with UI and animation keeps its vehicle and playtest brief on resume',()=>{
  const request='Создай полноценную игру в Roblox Studio. Стартовый самолёт. Интерфейс, анимации и магазин.';
  const focus=gameFocus('продолжай',[request,'что с самолетом','переделай']);
  assert.deepEqual(focus,{full:true,model:'aircraft'});
  assert.match(gameDirection(focus),/model_views/);
  assert.match(gameDirection(focus),/game_plan/);
  assert.equal(gameDirection(gameFocus('исправь только интерфейс',[request])),'');
  assert.equal(gameDirection(gameFocus('make a ground plane')),'');
  assert.equal(gameDirection(gameFocus('сделай меню магазина машин')),'');
  assert.equal(needsVisualReview('что с самолетом'),true);
  assert.equal(needsVisualReview('Create a tycoon'),true);
});
test('Game plan preserves chat progress, rejects cycles and reopens downstream checks',async t=>{
  const dir=await fs.mkdtemp(path.resolve('.data/game-test-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const run=args=>gamePlan(args,dir);
  const features=['build','launch','replay'].map((id,i,ids)=>({id,goal:'Player can '+id,check:id+' succeeds twice',depends:i?[ids[i-1]]:[]}));
  const create={action:'create',hook:'choose a route',loop:'drive and repair',retry:'try a shortcut',features};
  assert.deepEqual((await run(create)).readyToWork,['build']);
  await assert.rejects(run(create),/already exists/);
  await assert.rejects(run({action:'revise',features:[{...features[0],depends:['replay']}]}),/Circular/);
  const progress=(id,state)=>run({action:'update',id,state,observation:'Checked in second round'});
  await assert.rejects(progress('build','tested'),/Build/);
  await progress('launch','built');
  await assert.rejects(progress('launch','tested'),/dependency/);
  for(const f of features){await progress(f.id,'built');await progress(f.id,'tested');}
  assert.match(await gamePlanContext(dir),/"readyToWork":\[\]/);
  const plan=await run({action:'revise',features:[{...features[0],goal:'snap to grid'}]});
  assert.deepEqual(plan.features.map(f=>f.state),['planned','built','built']);
  assert.deepEqual((await run({action:'read'})).readyToWork,['build']);
});

const box=(name,pos,half,angle=0)=>({name,pos,half,block:true,color:name,axes:[
  [Math.cos(angle),0,Math.sin(angle)],[0,1,0],[-Math.sin(angle),0,Math.cos(angle)]
]});
test('Wing trim sharing an outer face is flagged, fitted adjacent panels are clear',()=>{
  const paint=box('red',[0,0,-1.25],[1.5,.36,.25]);
  const wing=box('yellow',[0,0,0],[1.5,.35,1.5]);
  const hits=modelContacts([wing,paint]);
  assert.equal(hits.sharedFace.examples[0].depth,.5);
  assert.equal(hits.sharedFace.examples[0].differentColors,true);
  const split=box('yellow',[0,0,.25],[1.5,.35,1.25]);
  assert.equal(modelContacts([split,paint]).sharedFace.count,0);
  assert.equal(modelContacts([wing,{...paint,block:false}]).boundsOnly.count,1);
  assert.equal(modelContacts([paint],1000).truncated,true);
});
test('Oriented blocks distinguish parallel gaps from penetrating interiors',()=>{
  const part=box('A',[0,0,0],[2,.5,.15],Math.PI/4);
  const gap=box('B',[.4,0,-.4],[2,.5,.15],Math.PI/4);
  assert.equal(modelContacts([part,gap]).sharedFace.count,0);
  assert.equal(modelContacts([part,box('C',[0,0,0],[1,.4,.1],-Math.PI/4)]).penetration.count,1);
  assert.throws(()=>modelViewCode('Workspace'));
  assert.throws(()=>modelViewCode('Workspace.Example','+Y'));
  assert.match(modelViewCode('Workspace.A"B'),/A\\"B/);
});
test('Model review waits for selected Studio and refuses a running game',async()=>{
  let n=0,closed=false;
  const client={async connect(){},close(){closed=true;},async request(_,{name}){
    if(name==='list_roblox_studios')return {structuredContent:{studios:[{id:++n===1?'other':'chosen'}]}};
    assert.equal(name,'get_studio_state');
    return {content:[{type:'text',text:'Available DataModels: Client, Server'}]};
  }};
  await assert.rejects(modelViews({target:'Workspace.Test',studio_id:'chosen'},{resolveStudio:()=>true,createClient:()=>client}),/Edit mode/);
  assert.equal(n,2);assert.ok(closed);
});
test('Runtime assertions handle a missing part, failed value, nested path and rejected duplicate',()=>{
  const checks=[{path:'Workspace.Counter',metric:'value',op:'eq',expected:'2'},
    {path:'Workspace.Previous',metric:'exists',op:'eq',expected:'false'},
    {path:'Workspace.Counter',metric:'value',op:'lte',expected:'1'}];
  const args={side:'Server',checkpoint:'replay',checks};
  const {code}=gameProbe(args);
  assert.throws(()=>gameProbe({...args,checks:[{...checks[0],path:'LocalPlayer'}]}));
  assert.throws(()=>gameProbe({...args,checks:[{...checks[0],op:'gte',expected:'NaN'}]}));
  const mock=`
  function string.split(s) local t={} for k in s:gmatch("[^.]+") do t[#t+1]=k end return t end
  workspace={GetChildren=function()return {{Name="Counter",Value=2}}end}
  game={GetService=function() return {
    IsRunning=function()return true end,IsServer=function()return true end,
    JSONDecode=function(_,s)
      assert(s==[=[${JSON.stringify(checks)}]=])
      return {{path="Workspace.Counter",metric="value",op="eq",expected="2"},
       {path="Workspace.Previous",metric="exists",op="eq",expected="false"},
       {path="Workspace.Counter",metric="value",op="lte",expected="1"}}
    end,
    JSONEncode=function(_,r) assert(r.side=="Server" and r.failures==1 and r.checks[1].pass and r.checks[2].pass and not r.checks[3].pass) end
  }end}
  `;
  const {lua,lauxlib,lualib,to_luastring,to_jsstring}=fengari;
  const state=lauxlib.luaL_newstate();
  try{
    lualib.luaL_openlibs(state);
    const result=lauxlib.luaL_dostring(state,to_luastring(mock+code));
    assert.equal(result,lua.LUA_OK,result===lua.LUA_OK?undefined:to_jsstring(lua.lua_tostring(state,-1)));
  }finally{lua.lua_close(state);}
});
test('Review separates studios, counts only executed probes and clears failures only on recheck',()=>{
  const log=new GameReview();
  const run=(side,pass)=>log.observe({type:'mcp_tool_call',server:'Roblox_Studio',tool:'execute_luau',arguments:{studio_id:'A',datamodel_type:side},result:{content:[{type:'text',text:JSON.stringify({kind:'game_probe_v1',side,checkpoint:'win',checks:[{pass}]})}]}});
  run('Server',false);run('Client',true);
  assert.equal(log.failures('B'),0);assert.equal(log.failures('A'),1);
  assert.match(log.prompt({full:true},'A'),/Server\/win/);
  run('Server',true);assert.equal(log.failures('A'),0);
});
