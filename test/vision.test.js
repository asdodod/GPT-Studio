import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { StudioVision, needsVisualReview, visualReviewInput } from '../src/studio-vision.js';
import { startCodexSession } from '../src/codex-session.js';
import { summarizeEvent } from '../src/workspace.js';
import { FailureReview } from '../src/failure-review.js';
const base=path.resolve('.data/tests');await fs.mkdir(base,{recursive:true});
const folder=()=>fs.mkdtemp(path.join(base,'vision-'));
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aH1sAAAAASUVORK5CYII=';
const until=async predicate=>{for(let i=0;i<300;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,5));}throw new Error('Condition timed out');};

test('Failure history detects completed MCP errors and nonzero commands without storing image payloads',()=>{
 const failures=new FailureReview();
 failures.observe({type:'mcp_tool_call',status:'completed',result:{isError:true,content:[{type:'text',text:'No module named PIL'},{type:'image',data:'binary-secret'}]},server:'studio_assets',tool:'texture_build'});
 assert.equal(summarizeEvent({type:'item.completed',item:{type:'mcp_tool_call',status:'completed',result:{isError:true}}}).status,'failed');
 failures.observe({type:'command_execution',status:'completed',exitCode:1,aggregated_output:'Failed command'});
 failures.observe({type:'mcp_tool_call',result:{content:[{type:'text',text:'Success'}]}});
 assert.equal(failures.revision,2);assert.ok(failures.prompt().includes('No module named PIL'));assert.ok(!failures.prompt().includes('binary-secret'));
 for(let n=0;n<20;n++)failures.observe({type:'file_change',status:'failed'});
 assert.equal(failures.entries.length,10);
});

test('Studio capture uses actual image bytes and reuses the baseline camera without scene/play edits',async()=>{
 const cwd=await folder(),calls=[];let closed=false;
 const fake={async connect(){},close(){closed=true;},async request(method,{name,arguments:args}){calls.push({method,name,args});
  if(name==='list_roblox_studios')return{content:[{type:'text',text:JSON.stringify({studios:[{id:'s1'}]})}]};
  if(name==='get_studio_state')return{content:[{type:'text',text:'Available DataModels: Edit'}]};
  if(name==='execute_luau')return{content:[{type:'text',text:JSON.stringify({camera_position:[1,2,3],look_at_position:[4,5,6]})}]};
  if(name==='screen_capture')return{content:[{type:'image',mimeType:'image/png',data:png}]};throw Error(name);
 }};
 const vision=new StudioVision({studio:'fake',cwd,createClient:()=>fake});
 try{const before=await vision.capture('before'),after=await vision.capture('after','s1');assert.notEqual(before.path,after.path);assert.deepEqual(await fs.readFile(before.path),Buffer.from(png,'base64'));assert.equal(after.studioId,'s1');
  const captures=calls.filter(call=>call.name==='screen_capture');assert.equal(captures.length,2);for(const c of captures){assert.deepEqual(c.args.camera_position,[1,2,3]);assert.deepEqual(c.args.look_at_position,[4,5,6]);}
  assert.equal(calls.filter(call=>call.name==='execute_luau').length,2);assert.ok(calls.every(call=>!['start_stop_play','insert_asset'].includes(call.name)));assert.ok(calls.find(call=>call.name==='execute_luau').args.code.includes('return game:GetService'));
 }finally{vision.close();}assert.ok(closed);
});

test('Capture refuses ambiguous Studio selection, invalid images and non-Edit state',async()=>{
 for(const failure of ['ambiguous','image','play']){
  const cwd=await folder(),calls=[];
  const client={async connect(){},close(){},async request(_,{name}){calls.push(name);let value;
   if(name==='list_roblox_studios')value=JSON.stringify({studios:failure==='ambiguous'?[{id:'s1'},{id:'s2'}]:[{id:'s1'}]});
   if(name==='get_studio_state')value=failure==='play'?'Available DataModels: Client':'Available DataModels: Edit';
   if(name==='execute_luau')value='null';if(name==='screen_capture')return{content:[{type:'image',mimeType:'image/png',data:'invalid'}]};return{content:[{type:'text',text:value}]};}};
  const vision=new StudioVision({studio:'fake',cwd,createClient:()=>client});try{await assert.rejects(()=>vision.capture('before'));assert.ok(!calls.includes('start_stop_play'));assert.equal((await fs.readdir(cwd)).length,0);}finally{vision.close();}
 }
});

test('Result capture can follow the actual selected view without falsely claiming a matched angle',async()=>{
 const cwd=await folder(),poses=[];
 const client={async connect(){},close(){},async request(_,{name,arguments:args}){
  if(name==='list_roblox_studios')return{content:[{type:'text',text:'{"studios":[{"id":"s1"}]}'}]};
  if(name==='get_studio_state')return{content:[{type:'text',text:'Available DataModels: Edit'}]};
  if(name==='execute_luau')return{content:[{type:'text',text:'{"camera_position":[1,2,3],"look_at_position":[4,5,6]}'}]};
  if(name==='screen_capture'){poses.push(args);return{content:[{type:'image',mimeType:'image/png',data:png}]};}throw Error(name);
 }};
 const vision=new StudioVision({studio:'fake',cwd,createClient:()=>client});try{
  const before=await vision.capture('before');const selected={camera_position:[10,20,30],look_at_position:[0,0,0]};const after=await vision.capture('after','s1',selected);
  assert.deepEqual(poses[1].camera_position,selected.camera_position);assert.equal(after.comparable,false);
  assert.ok(visualReviewInput({before,after,pass:1,task:'Check lighting'})[0].text.includes('angles may differ'));
 }finally{vision.close();}
});

async function fixture({capture,visualReview=true,...options}={}){
 const cwd=await folder(),schema=path.join(cwd,'response.json');await fs.writeFile(schema,'{"type":"object"}');
 let hooks,turns=0,visionClosed=false;const calls=[],events=[],closed=[],shots=[];
 const emit=(method,params)=>hooks.onNotification(method,{threadId:'thread-A',...params});
 const fake={notify(){},close(){},async request(method,params){calls.push({method,params});if(method==='initialize')return{};if(['thread/start','thread/resume'].includes(method))return{thread:{id:'thread-A'}};
  if(method==='mcpServerStatus/list')return {data:[{name:'Roblox_Studio',tools:{get_studio_state:{},execute_luau:{},screen_capture:{}}}]};
  if(method==='turn/start'){const id='turn-'+ ++turns;emit('turn/started',{turn:{id}});return{turn:{id}};}
  if(method==='turn/steer')return{turnId:params.expectedTurnId};if(method==='turn/interrupt'){emit('turn/completed',{turn:{id:params.turnId,status:'interrupted'}});return{};}throw Error(method);
 }};
 const vision={async capture(stage,preferred){shots.push({stage,preferred});if(capture)return capture(stage,shots.length);return{path:path.join(cwd,stage+'-'+shots.length+'.png'),stage,studioId:'s1'};},close(){visionClosed=true;}};
 const session=startCodexSession({cli:{file:'fake',prefix:[]},studio:'fake-studio',assets:'fake-assets',cwd,prompt:'Build a moody night garden; keep the night atmosphere',visualReview,responseSchema:schema,images:['user-reference.png'],threadId:'thread-A',...options},event=>events.push(event),result=>closed.push(result),{discoverMcp:async()=>[],createClient:(_,__,value)=>{hooks=value;return fake;},createVision:()=>vision});
 const final=(id,text)=>emit('item/completed',{item:{id,type:'agentMessage',phase:'final_answer',text:JSON.stringify({title:'Garden',response:text})}});
 const complete=(n,status='completed')=>emit('turn/completed',{turn:{id:'turn-'+n,status}});
 const edit=id=>emit('item/completed',{item:{id,type:'mcpToolCall',server:'Roblox_Studio',tool:'execute_luau',arguments:{studio_id:'s1'},result:{content:[{type:'text',text:'Edited'}]}}});
 return{session,calls,events,closed,shots,final,complete,edit,emit,get turns(){return turns;},get visionClosed(){return visionClosed;}};
}

test('An accepted GFX steer replaces the build review and uses only the new image',async()=>{
 const f=await fixture();
 try{
  await until(()=>f.turns===1);
  await f.session.steer({prompt:'YouTube thumbnail, Blender only',thumbnailPrompt:'GFX instructions',images:['latest.png']});
  assert.match(f.calls.find(c=>c.method==='turn/steer').params.input[0].text,/GFX instructions/);
  assert.ok(f.visionClosed);
  const sceneId='b33dcafe-0000-0000-0000-000000000002';
  f.emit('item/completed',{item:{id:'draft',type:'mcpToolCall',server:'studio_assets',tool:'thumbnail_blender',result:{content:[{type:'text',text:JSON.stringify({sceneId})}]}}});
  f.final('first','draft');f.complete(1);
  await until(()=>f.turns===2);
  const input=f.calls.filter(c=>c.method==='turn/start')[1].params.input;
  assert.match(input[0].text,/Blender-only/);
  assert.doesNotMatch(input[0].text,/night garden/);
  assert.equal(input[1].path,'latest.png');
  assert.equal(input.length,4);
  f.final('final','Checked');f.complete(2);
  await until(()=>f.closed.length===1);
  assert.equal(f.shots.length,1);
 }finally{f.session.close();}
});

test('A transfer reminder does not consume the GFX review and a changed render gets one more check',async()=>{
 const f=await fixture({visualReview:false,thumbnailPrompt:'GFX',prompt:'Make avatar art'});
 try{
  await until(()=>f.turns===1);
  f.edit('stage');f.final('staged','staged');f.complete(1);
  await until(()=>f.turns===2);
  const inputs=()=>f.calls.filter(c=>c.method==='turn/start').at(-1).params.input;
  assert.match(inputs()[0].text,/handoff/);
  for(const n of [2,3,4]){
   const sceneId='b33dcafe-0000-0000-0000-00000000000'+n;
   f.emit('item/completed',{item:{id:'proof'+n,type:'mcpToolCall',server:'studio_assets',tool:'thumbnail_blender',arguments:{},result:{content:[{type:'text',text:JSON.stringify({sceneId,review:{transfer:{imported:6}}})}]}}});
   f.final('answer'+n,'reviewed');f.complete(n);
   if(n===4)break;
   await until(()=>f.turns===n+1);
   assert.match(inputs()[0].text,/avatar identity/);
   assert.ok(inputs()[2].path.includes(sceneId));
  }
  await until(()=>f.closed.length===1);
  assert.deepEqual(f.events.filter(e=>e.item?.type==='agent_message').map(e=>e.item.id),['answer4']);
 }finally{f.session.close();}
});

test('A GFX draft gets one whole-frame review with current references before final response',async()=>{
 const f=await fixture({visualReview:false,thumbnailPrompt:'GFX',prompt:'Make a cover'});
 try{
  await until(()=>f.turns===1);
  const sceneId='b33dcafe-0000-0000-0000-000000000001';
  const render=id=>f.emit('item/completed',{item:{id,type:'mcpToolCall',server:'studio_assets',tool:'thumbnail_blender',arguments:{},result:{content:[{type:'text',text:JSON.stringify({sceneId,quality:'draft'})}]}}});
  render('first');
  await f.session.steer({prompt:'Match this framing',images:['new.png']});
  f.final('draft','Premature');f.complete(1);
  await until(()=>f.turns===2);
  const input=f.calls.filter(c=>c.method==='turn/start')[1].params.input;
  assert.match(input[0].text,/whole frame/);
  assert.match(input[0].text,/Match this framing/);
  assert.equal(input[1].path,'new.png');
  assert.ok(input[2].path.endsWith(path.join('thumbnail','renders',sceneId,'render.png')));
  assert.ok(input[3].path.endsWith(path.join('thumbnail','renders',sceneId,'feed.png')));
  render('second');f.final('verified','Reviewed');f.complete(2);
  await until(()=>f.closed.length===1);
  assert.equal(f.turns,2);
  assert.deepEqual(f.events.filter(e=>e.item?.type==='agent_message').map(e=>e.item.id),['verified']);
 }finally{f.session.close();}
});

test('Original final is held until same-thread image review completes, preserving atmosphere and reference images',async()=>{
 const f=await fixture();try{
  await until(()=>f.turns===1);const initial=f.calls.find(c=>c.method==='turn/start').params;assert.equal(initial.input[1].path,'user-reference.png');assert.ok(initial.input[2].path.includes('before-1'));
  f.edit('edit1');f.final('draft','Premature done');assert.equal(f.events.filter(e=>e.item?.type==='agent_message').length,0);f.complete(1);
  await until(()=>f.turns===2);assert.equal(f.closed.length,0);const review=f.calls.filter(c=>c.method==='turn/start')[1].params;
  assert.equal(review.threadId,'thread-A');assert.equal(review.input.filter(i=>i.type==='localImage').length,2);assert.ok(review.input[0].text.includes('moody night garden'));assert.ok(review.input[0].text.includes('Preserve the requested atmosphere'));assert.ok(review.input[0].text.includes('does not cover the entire map'));
  f.final('reviewed','Inspected and corrected');f.complete(2);await until(()=>f.closed.length===1);
  const answers=f.events.filter(e=>e.type==='item.completed'&&e.item?.type==='agent_message');assert.equal(answers.length,1);assert.ok(answers[0].item.text.includes('Inspected and corrected'));assert.ok(!answers[0].item.text.includes('Premature done'));assert.equal(f.closed[0].code,0);assert.ok(f.visionClosed);
 }finally{f.session.close();}
});

test('An edit during review forces a fresh second image review and caps automatic passes',async()=>{
 const f=await fixture();try{await until(()=>f.turns===1);f.final('a','Draft');f.complete(1);await until(()=>f.turns===2);f.edit('edit-during-review');f.final('b','Repaired');f.complete(2);await until(()=>f.turns===3);
  assert.equal(f.shots.length,3);assert.ok(f.calls.filter(c=>c.method==='turn/start')[2].params.input[0].text.includes('last automatic review'));
  f.final('c','Verified after correction');f.complete(3);await until(()=>f.closed.length===1);assert.equal(f.turns,3);assert.equal(f.closed[0].code,0);
 }finally{f.session.close();}
});

test('Fresh native capture after review edits avoids redundant automatic pass',async()=>{
 const f=await fixture();try{await until(()=>f.turns===1);f.final('a','Draft');f.complete(1);await until(()=>f.turns===2);f.edit('change');
  f.emit('item/completed',{item:{id:'fresh-native-image',type:'mcpToolCall',server:'Roblox_Studio',tool:'screen_capture',arguments:{studio_id:'s1'},result:{content:[{type:'image',mimeType:'image/png',data:png}]}}});
  f.final('b','Inspected the fresh view');f.complete(2);await until(()=>f.closed.length===1);assert.equal(f.turns,2);assert.equal(f.shots.length,2);
 }finally{f.session.close();}
});

test('Failed capture cannot be silently claimed as visual verification',async()=>{
 const f=await fixture({capture:async()=>{throw Error('Studio offline');}});try{await until(()=>f.turns===1);f.final('a','Work complete');f.complete(1);await until(()=>f.closed.length===1);assert.equal(f.turns,1);const answer=f.events.find(e=>e.item?.type==='agent_message');assert.ok(answer.item.text.includes('Studio offline'));assert.ok(answer.item.text.includes('Автоматическая визуальная проверка не завершена'));
 }finally{f.session.close();}
});

test('Stop during automatic capture cancels the review and never reveals the draft',async()=>{
 let release;const gate=new Promise(resolve=>release=resolve);
 const f=await fixture({capture:async(stage,n)=>{if(n===2)await gate;return{path:stage+'.png',studioId:'s1'};}});
 try{await until(()=>f.turns===1);f.final('draft','Not reviewed');f.complete(1);await until(()=>f.shots.length===2);f.session.stop();await until(()=>f.closed.length===1);assert.equal(f.closed[0].code,130);release();await new Promise(r=>setTimeout(r,15));assert.equal(f.turns,1);assert.equal(f.events.filter(e=>e.item?.type==='agent_message').length,0);assert.ok(f.visionClosed);
 }finally{release();f.session.close();}
});

test('Stopping before the initial frame arrives never starts inference',async()=>{
 let release;const gate=new Promise(resolve=>release=resolve);
 const f=await fixture({capture:async()=>{await gate;return{path:'before.png',studioId:'s1'};}});
 try{await until(()=>f.shots.length===1);f.session.stop();await until(()=>f.closed.length===1);release();await new Promise(r=>setTimeout(r,15));assert.equal(f.turns,0);assert.equal(f.closed[0].code,130);assert.ok(f.visionClosed);
 }finally{release();f.session.close();}
});

test('A failed review discards the successful-looking draft',async()=>{
 const f=await fixture();try{await until(()=>f.turns===1);f.final('a','Looks finished');f.complete(1);await until(()=>f.turns===2);f.complete(2,'failed');await until(()=>f.closed.length===1);assert.equal(f.closed[0].code,1);assert.equal(f.events.filter(e=>e.item?.type==='agent_message').length,0);
 }finally{f.session.close();}
});

test('Further work after the final automatic frame reports the unchecked result instead of looping',async()=>{
 const f=await fixture();try{await until(()=>f.turns===1);f.final('a','Draft');f.complete(1);await until(()=>f.turns===2);f.edit('first-change');f.final('b','Repaired');f.complete(2);await until(()=>f.turns===3);f.edit('late-change');f.final('c','Further changed');f.complete(3);await until(()=>f.closed.length===1);
  assert.equal(f.turns,3);const answer=f.events.find(e=>e.item?.type==='agent_message');assert.ok(answer.item.localNotesAfter.some(note=>note.en.includes('after the last inspected frame')&&note.ru.includes('После последнего просмотренного кадра')));assert.ok(!answer.item.text.includes('Draft'));
 }finally{f.session.close();}
});

test('A user correction during the capture gap reaches the review turn and remains effective',async()=>{
 let release;const gate=new Promise(resolve=>release=resolve);
 const f=await fixture({capture:async(stage,n)=>{if(n===2)await gate;return{path:stage+'.png',studioId:'s1'};}});
 try{await until(()=>f.turns===1);f.final('draft','Draft');f.complete(1);await until(()=>f.shots.length===2);const correction=f.session.steer({prompt:'Keep the floor readable but retain night',images:[]});release();const result=await correction;assert.equal(result.turnId,'turn-2');assert.ok(f.calls.some(c=>c.method==='turn/steer'&&c.params.input[0].text.includes('retain night')));assert.equal(f.closed.length,0);
 }finally{release();f.session.stop();await until(()=>f.closed.length===1);}
});

test('A map style image attached during the turn remains available to the automatic review',async()=>{
 const f=await fixture();
 try {
  await until(()=>f.turns===1);
  await f.session.steer({prompt:'Вот такой стиль карты сделай',images:['map-style.png']});
  const steering=f.calls.find(c=>c.method==='turn/steer').params.input;
  assert.deepEqual(steering.filter(i=>i.type==='localImage').map(i=>i.path),['map-style.png']);
  assert.match(steering[0].text,/User map reference attached/);
  f.final('draft','Draft');f.complete(1);await until(()=>f.turns===2);
  const review=f.calls.filter(c=>c.method==='turn/start')[1].params.input;
  assert.equal(review.at(-1).path,'map-style.png');
  assert.match(review[0].text,/MAP REFERENCE REVIEW/);
  assert.match(review[0].text,/comparable player height/);
 }finally{f.session.stop();await until(()=>f.closed.length===1);}
});

test('Full game review keeps model and runtime checks even when a long request also mentions UI',async()=>{
 const f=await fixture();
 try {
  await until(()=>f.turns===1);
  await f.session.steer({prompt:'Создай игру про самолёт. '+ 'Детали. '.repeat(1000)+'Интерфейс магазина',images:[]});
  f.edit('model-change');f.final('draft-game','Draft');f.complete(1);
  await until(()=>f.turns===2);
  const review=f.calls.filter(c=>c.method==='turn/start')[1].params.input[0].text;
  assert.match(review,/MODEL REVIEW/);assert.match(review,/GAMEPLAY REVIEW/);
  f.final('game-check','Done');f.complete(2);await until(()=>f.closed.length===1);
  const answer=f.events.find(e=>e.item?.type==='agent_message').item;
  assert.ok(answer.localNotesAfter.some(n=>n.en.includes('four-view')));
  assert.ok(answer.localNotesAfter.some(n=>n.en.includes('client and server')));
 } finally {f.session.close();}
});

test('Visual intent and history labels remain scoped and never persist image payloads',()=>{
 assert.ok(needsVisualReview('Настрой свет под атмосферу'));assert.ok(needsVisualReview('Сделай лестницу'));assert.ok(!needsVisualReview('Explain a JSON syntax error'));assert.ok(needsVisualReview('',true));
 const message=summarizeEvent({type:'visual_review',stage:'after',status:'captured',path:'frame.png',data:'private-image-data'});assert.equal(message.role,'tool');assert.ok(message.detail.includes('frame.png'));assert.ok(!message.detail.includes('private-image-data'));
});


test('Tool failures are reviewed inside the existing visual pass with no extra inference turn',async()=>{
 const f=await fixture();try{
  await until(()=>f.turns===1);
  f.emit('item/completed',{item:{id:'broken-texture',type:'mcpToolCall',server:'studio_assets',tool:'texture_build',status:'completed',result:{isError:true,content:[{type:'text',text:'No module named PIL'}]}}});
  f.final('draft-errors','Done');f.complete(1);await until(()=>f.turns===2);
  const prompt=f.calls.filter(c=>c.method==='turn/start')[1].params.input[0].text;
  assert.ok(prompt.includes('ERROR REPAIR CHECKLIST'));assert.ok(prompt.includes('No module named PIL'));
  f.final('checked-errors','Removed unsupported import and regenerated the maps');f.complete(2);await until(()=>f.closed.length===1);assert.equal(f.turns,2);
 }finally{f.session.close();}
});

test('Nonvisual failures hold the final answer for one bounded repair review and warn about new failures',async()=>{
 const f=await fixture({visualReview:false});try{
  await until(()=>f.turns===1);
  f.emit('item/completed',{item:{id:'cmd-failed',type:'commandExecution',status:'completed',exitCode:1,aggregatedOutput:'Import failed'}});
  f.final('cmd-draft','Premature success');assert.equal(f.events.filter(e=>e.item?.type==='agent_message').length,0);f.complete(1);
  await until(()=>f.turns===2);assert.ok(f.calls.filter(c=>c.method==='turn/start')[1].params.input[0].text.includes('MANDATORY ERROR REPAIR REVIEW'));
  f.emit('item/completed',{item:{id:'cmd-failed-again',type:'commandExecution',status:'failed',exitCode:1}});
  f.final('cmd-reviewed','The remaining import is blocked');f.complete(2);await until(()=>f.closed.length===1);
  assert.equal(f.turns,2);const answer=f.events.find(e=>e.item?.type==='agent_message').item.text;assert.ok(answer.includes('Проверка исправления ошибок не завершена'));
 }finally{f.session.close();}
});

test('Stopping an error repair pass never reveals a held success draft',async()=>{
 const f=await fixture({visualReview:false});try{
  await until(()=>f.turns===1);f.emit('item/completed',{item:{id:'e1',type:'mcpToolCall',result:{isError:true},tool:'texture_build'}});
  f.final('bad-draft','Success');f.complete(1);await until(()=>f.turns===2);f.session.stop();await until(()=>f.closed.length===1);
  assert.equal(f.closed[0].code,130);assert.equal(f.events.filter(e=>e.item?.type==='agent_message').length,0);
 }finally{f.session.close();}
});


test('New asset failures join the second visual review and the review cap reports remaining errors',async()=>{
 const f=await fixture();const fail=id=>f.emit('item/completed',{item:{id,type:'mcpToolCall',server:'studio_assets',tool:'texture_build',result:{isError:true,content:[{type:'text',text:'Cannot create texture'}]}}});
 try{
  await until(()=>f.turns===1);fail('f1');f.final('a1','Draft');f.complete(1);await until(()=>f.turns===2);
  fail('f2');f.final('a2','Still repairing');f.complete(2);await until(()=>f.turns===3);
  fail('f3');f.final('a3','The last operation remains blocked');f.complete(3);await until(()=>f.closed.length===1);
  assert.equal(f.turns,3);assert.ok(f.events.find(e=>e.item?.type==='agent_message').item.text.includes('После последней проверки возникли новые ошибки'));
 }finally{f.session.close();}
});
