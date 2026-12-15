import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import fengari from 'fengari';
import {gamePlan,gamePlanContext} from '../src/game-plan.js';
import {gameFocus,gameDirection,GameReview} from '../src/game-review.js';
import {gameProbe} from '../src/game-probe.js';

test('Realistic world instructions stay separate from stylized game and standalone menu tasks',()=>{
  const f=gameFocus('Сделай огромную РП игру с гиперреализмом');
  assert.equal(f.realism,true);
  assert.match(gameDirection(f),/REALISTIC ENVIRONMENT/);
  assert.ok(gameFocus('Build a roleplay experience').full);
  assert.ok(!gameFocus('построй карту для хоррора').full);
  assert.ok(!gameFocus('сделай мультяшную игру про сад').realism);
  assert.deepEqual(gameFocus('сделай только меню для рп игры'),{});
  assert.match(new GameReview().prompt(f,'A'),/occlusion/);
});

test('Feature authority and reset policy persist and incomplete contracts fail before saving',async t=>{
  const dir=await fs.mkdtemp(path.resolve('.data/journey-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const feature={id:'role',goal:'choose a role',check:'only the selected role is active',owner:'RoleService'};
  const input={action:'create',hook:'choose',loop:'deliver',retry:'another path',features:[feature]};
  await assert.rejects(gamePlan(input,dir),/owner and reset/);
  feature.reset='Keep progress and clear local effects';
  await gamePlan(input,dir);
  assert.equal((await gamePlan({action:'read'},dir)).features[0].reset,feature.reset);
  assert.match(await gamePlanContext(dir),/RoleService/);
});

const args={side:'Client',stage:'action',checkpoint:'gate',samples:3,intervalMs:100,checks:[
  {path:'LocalCharacter.Root',metric:'planarSpeed',op:'gte',expected:'4',at:'any'},
  {path:'CurrentCamera',metric:'fov',op:'lte',expected:'75',at:'all'},
  {path:'CurrentCamera',metric:'fov',op:'eq',expected:'70',at:'last'},
  {path:'LocalPlayer.Hint',metric:'shown',op:'eq',expected:'true',at:'all'}
]};
test('Reject unsupported sample windows, stage injection and client metrics on server',()=>{
  for(const patch of [{samples:3.5},{samples:41},{intervalMs:49},{samples:12,intervalMs:400},{stage:'bad"data'},{side:'Server'},{checks:[{...args.checks[0],at:'no'}]}]){
    assert.throws(()=>gameProbe({...args,...patch}));
  }
});
test('Timed Luau records transient failures, hidden parents and character replacement',()=>{
  const {code}=gameProbe(args);
  const mock=`
  function string.split(s) local t={} for k in s:gmatch("[^.]+") do t[#t+1]=k end return t end
  local frame=1
  local parent={Enabled=true,IsA=function(_,class)return class=="LayerCollector" end}
  local hint={Name="Hint",Visible=true,Parent=parent,AbsoluteSize={X=5,Y=6},IsA=function(_,class)return class=="GuiObject" end}
  local player={GetChildren=function()return {hint}end}
  local function step()
    local speed=frame==2 and 5 or 0
    workspace={CurrentCamera={FieldOfView=frame==2 and 80 or 70}}
    player.Character={GetChildren=function()return {{Name="Root",AssemblyLinearVelocity={X=speed,Y=90,Z=0}}}end}
    parent.Enabled=frame~=2
  end
  step()
  os.clock=function()return (frame-1)/10 end
  task={wait=function(s)assert(s==0.1) frame=frame+1 step() end}
  game={GetService=function()return {
    LocalPlayer=player, IsRunning=function()return true end,IsClient=function()return true end,
    JSONDecode=function(_,s)
      assert(s==[=[${JSON.stringify(args.checks)}]=])
      return {${args.checks.map(check=>'{'+Object.entries(check).map(([key,val])=>key+'='+JSON.stringify(val)).join(',')+'}').join(',')}}
    end,
    JSONEncode=function(_,r)
      local c=r.checks
      assert(r.stage=="action" and r.failures==2 and r.samples==3 and r.elapsedMs==200)
      assert(c[1].pass and c[1].firstPassMs==100 and c[1].max==5)
      assert(not c[2].pass and c[2].firstFailMs==100 and c[2].max==80 and c[2].min==70)
      assert(c[3].pass and not c[4].pass and c[4].firstFailure=="false")
    end
  }end}
  `;
  const {lua,lauxlib,lualib,to_luastring,to_jsstring}=fengari;
  const state=lauxlib.luaL_newstate();
  try{
    lualib.luaL_openlibs(state);
    const status=lauxlib.luaL_dostring(state,to_luastring(mock+code));
    assert.equal(status,lua.LUA_OK,status===lua.LUA_OK?undefined:to_jsstring(lua.lua_tostring(state,-1)));
  }finally{lua.lua_close(state);}
});

test('A failed retest invalidates stage coverage and other places remain separate',()=>{
  const review=new GameReview();
  const report=pass=>review.observe({type:'mcp_tool_call',server:'Roblox_Studio',tool:'execute_luau',
    arguments:{studio_id:'A',datamodel_type:'Client'},result:{content:[{type:'text',text:JSON.stringify({
      kind:'game_probe_v1',side:'Client',checkpoint:'gate',stage:'action',checks:[{pass}]})}]}});
  report(true);
  assert.deepEqual(review.missingStages('A'),['entry','recovery','replay']);
  assert.equal(review.missingStages('B').length,4);
  report(false);
  assert.equal(review.missingStages('A').length,4);
  assert.match(review.missingEvidence({full:true},'A').at(-1).ru,/повтор/);
});
