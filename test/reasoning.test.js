import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ReasoningSummaryStream } from '../src/reasoning-summary.js';
import { normalizeItem, startCodexSession } from '../src/codex-session.js';
import { Workspace, summarizeEvent } from '../src/workspace.js';

test('Public summary fragments are bounded, separated and replaced by the authoritative final summary',()=>{
 const events=[],stream=new ReasoningSummaryStream(e=>events.push(e),{interval:100000});
 try{
  stream.started({id:'r',summary:[],content:['RAW PRIVATE CONTENT']});
  for(let i=0;i<100;i++)stream.delta({itemId:'r',summaryIndex:0,delta:'a'});
  stream.delta({itemId:'r',summaryIndex:1,delta:'Second section'});
  assert.equal(events.length,0);stream.flush();assert.equal(events.length,1);
  assert.equal(events[0].item.text,'a'.repeat(100)+'\n\nSecond section');
  stream.completed({id:'r',summary:['Final summary'],content:['RAW PRIVATE CONTENT']});
  assert.equal(events.at(-1).item.text,'Final summary');stream.flush();assert.equal(events.length,2);
  assert.ok(!JSON.stringify(events).includes('PRIVATE'));
  stream.delta({itemId:'huge',summaryIndex:99,delta:'ignored'});
  assert.equal(stream.items.size,0);
  stream.delta({itemId:'huge',summaryIndex:0,delta:'x'.repeat(40000)});stream.flush();
  assert.ok(events.at(-1).item.text.length<=16000);
  stream.completed({id:'huge',summary:[]});assert.equal(events.at(-1).item.text,'');
 }finally{stream.finish('interrupted');}
});

test('Stopping flushes an unfinished public summary once; raw-only items never enter chat history',()=>{
 const events=[],stream=new ReasoningSummaryStream(e=>events.push(e));
 stream.delta({itemId:'r',summaryIndex:0,delta:'Checking item placement.'});stream.finish('interrupted');stream.finish('interrupted');
 assert.equal(events.length,1);assert.equal(events[0].item.status,'interrupted');
 assert.equal(summarizeEvent(events[0]).role,'reasoning');
 assert.equal(summarizeEvent({type:'reasoning.updated',item:events[0].item}),null);
 const raw=normalizeItem({id:'raw',type:'reasoning',summary:[],content:['SECRET'],encrypted_content:'SECRET'});
 assert.equal(summarizeEvent({type:'item.completed',item:raw}),null);assert.ok(!JSON.stringify(raw).includes('SECRET'));
});

test('Session requests summaries and routes only public events without starting extra inference turns',async()=>{
 await fs.mkdir('.data/tests',{recursive:true});const folder=await fs.mkdtemp(path.resolve('.data/tests/reasoning-'));
 const schema=path.join(folder,'schema.json');await fs.writeFile(schema,'{"type":"object"}');
 let hooks,closed;const events=[],calls=[];
 const client={notify(){},close(){},async request(method,params){
  calls.push({method,params});
  if(method==='initialize')return {};
  if(method==='thread/start')return {thread:{id:'t'}};
  if(method==='turn/start')return {turn:{id:'turn'}};
  throw Error(method);
 }};
 const session=startCodexSession({cli:{file:'fake'},cwd:folder,assets:'fake-assets',prompt:'Build a menu',responseSchema:schema},e=>events.push(e),r=>{closed=r;},{discoverMcp:async()=>[],createClient:(_cli,_args,h)=>{hooks=h;return client;}});
 try{
  for(let i=0;i<100&&!calls.some(c=>c.method==='turn/start');i++)await new Promise(r=>setTimeout(r,5));
  assert.equal(calls.find(c=>c.method==='turn/start').params.summary,'concise');
  const emit=(method,params)=>hooks.onNotification(method,{threadId:'t',turnId:'turn',...params});
  emit('item/started',{item:{id:'r',type:'reasoning',summary:[],content:['SECRET']}});
  emit('item/reasoning/textDelta',{itemId:'r',delta:'SECRET'});
  emit('item/reasoning/summaryTextDelta',{itemId:'r',summaryIndex:0,delta:'Inspecting the menu.'});
  emit('item/completed',{item:{id:'r',type:'reasoning',summary:['Reviewing actual item previews.'],content:['SECRET']}});
  emit('item/reasoning/summaryTextDelta',{itemId:'r',summaryIndex:0,delta:'late fragment'});
  emit('item/completed',{item:{id:'r',type:'reasoning',summary:['duplicate']}});
  emit('turn/completed',{turn:{id:'turn',status:'completed'}});
  await new Promise(r=>setTimeout(r,5));
  assert.equal(closed.code,0);assert.equal(calls.filter(c=>c.method==='turn/start').length,1);
  const summaries=events.filter(e=>e.item?.type==='reasoning');assert.equal(summaries.length,1);
  assert.equal(summaries[0].item.text,'Reviewing actual item previews.');
  assert.ok(!JSON.stringify(events).includes('SECRET'));assert.ok(!JSON.stringify(events).includes('late fragment'));
  const workspace=new Workspace({data:folder});await workspace.store.init();const chat=await workspace.store.create();
  await workspace.recordEvent(chat,summaries[0]);await workspace.recordEvent(chat,{type:'reasoning.updated',item:summaries[0].item});
  assert.equal(chat.messages.length,1);assert.equal(chat.messages[0].role,'reasoning');
  const restored=new Workspace({data:folder});await restored.store.init();assert.equal(restored.store.get(chat.id).messages[0].text,summaries[0].item.text);
 }finally{session.close();}
});
