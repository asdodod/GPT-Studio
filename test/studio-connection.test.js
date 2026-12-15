import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverStudioWindows, ensureStudioTools, discoveredEditStudio} from '../src/studio-connection.js';
import {mapResponsesRequest} from '../src/responses-bridge.js';
import {startCodexSession} from '../src/codex-session.js';
import fs from 'node:fs/promises';
import path from 'node:path';
const full=['get_studio_state','execute_luau','screen_capture'];
test('Connect waits when the MCP process initially returns an empty list', async () => {
  const place = { id: 'place-1' };
  const pauses = [];
  let calls = 0;
  const client = { async request(method, params) {
    assert.equal(method, 'tools/call');
    assert.equal(params.name, 'list_roblox_studios');
    if (++calls < 3) return { content: [{ type: 'text', text: '{"studios":[]}' }] };
    return { structuredContent: { studios: [place] } };
  } };
  assert.deepEqual(await discoverStudioWindows(client, { wait: async ms => pauses.push(ms) }), [place]);
  assert.deepEqual(pauses, [400, 800]);
  assert.equal(calls, 3);
});

test('Connect distinguishes an unavailable window from a failed list request', async () => {
  let calls = 0;
  const client = { async request() {
    calls++;
    return { content: [{ type: 'text', text: '{"studios":[]}' }] };
  } };
  const wait = async () => {};
  assert.deepEqual(await discoverStudioWindows(client, { wait }), []);
  assert.equal(calls, 6);
  client.request = async () => ({ isError: true, content: [{ type: 'text', text: 'Failed to list' }] });
  await assert.rejects(discoverStudioWindows(client, { wait }), /STUDIO_DISCOVERY_FAILED/);
});
function fixture(snapshots){const calls=[];let n=0;return {calls,async request(method,params){calls.push({method,params});if(method==='config/mcpServer/reload')return{};const tools=snapshots[Math.min(n++,snapshots.length-1)];return {data:[{name:'Roblox_Studio',tools:Object.fromEntries(tools.map(t=>[t,{}]))}]};}};}
test('Ready thread catalog needs no reload and scopes inspection to the actual thread',async()=>{
 const c=fixture([full]);const r=await ensureStudioTools(c,'thread');assert.equal(r.reloaded,false);assert.equal(c.calls.length,1);assert.equal(c.calls[0].params.threadId,'thread');assert.equal(c.calls[0].params.serverName,'Roblox_Studio');
});
test('Two-tool bootstrap catalog is refreshed once before use',async()=>{
 const c=fixture([['list_roblox_studios','set_active_studio'],full]);const r=await ensureStudioTools(c,'thread',{wait:async()=>{}});assert.equal(r.reloaded,true);assert.equal(c.calls.filter(x=>x.method==='config/mcpServer/reload').length,1);assert.deepEqual(r.missing,[]);
});
test('Unavailable editor catalog fails with recovery instructions after bounded retries',async()=>{
 const c=fixture([['list_roblox_studios','set_active_studio']]);await assert.rejects(ensureStudioTools(c,'thread',{wait:async()=>{}}),{messageKey:'STUDIO_CATALOG_INCOMPLETE',messageArgs:{tools:full.join(', ')}});assert.equal(c.calls.length,5);assert.equal(c.calls.filter(x=>x.method==='config/mcpServer/reload').length,1);
});
test('Stop during discovery never advances to reloading or another request',async()=>{
 const c=fixture([full]);let stopped=false;const request=c.request.bind(c);c.request=async(...args)=>{const r=await request(...args);stopped=true;return r;};await assert.rejects(ensureStudioTools(c,'thread',{cancelled:()=>stopped}),/TASK_STOPPED/);assert.equal(c.calls.length,1);
});
test('Session with a partial Studio catalog never sends turn/start to a model',async()=>{
 await fs.mkdir('.data/tests',{recursive:true});const cwd=await fs.mkdtemp(path.resolve('.data/tests/connection-'));const schema=path.join(cwd,'response.json');await fs.writeFile(schema,'{}');
 let turns=0,reloads=0;const closed=[];
 const fake={close(){},notify(){},async request(method){
  if(method==='initialize')return{};
  if(method==='thread/resume')return{thread:{id:'existing'}};
  if(method==='config/mcpServer/reload'){reloads++;return{};}
  if(method==='mcpServerStatus/list')return {data:[{name:'Roblox_Studio',tools:{list_roblox_studios:{},set_active_studio:{}}}]};
  if(method==='turn/start'){turns++;return{turn:{id:'bad'}};}throw Error(method);
 }};
 const session=startCodexSession({cli:{file:'fake',prefix:[]},studio:'fake',assets:'fake',threadId:'existing',cwd,prompt:'Fix the game',responseSchema:schema},()=>{},result=>closed.push(result),{discoverMcp:async()=>[],createClient:()=>fake});
 try{for(let i=0;i<250&&!closed.length;i++)await new Promise(r=>setTimeout(r,5));assert.equal(closed.length,1);assert.equal(closed[0].code,1);assert.equal(closed[0].messageKey,'STUDIO_CATALOG_INCOMPLETE');assert.equal(turns,0);assert.equal(reloads,1);}finally{session.close();}
});

test('Studio discovery only reuses a single valid Edit window',()=>{
  const item={tool:'list_roblox_studios',server:'Roblox_Studio',status:'completed'};
  const place={id:'window-1',mode:'Edit',name:'Untrusted text'};
  const from=studios=>discoveredEditStudio({...item,result:{structuredContent:{studios}}});
  assert.equal(from([place]),'window-1');
  for(const list of [[],[place,place],[{...place,mode:'Play'}],[{...place,id:'bad"\ntext'}]])assert.equal(from(list),undefined);
  assert.equal(discoveredEditStudio({...item,result:{isError:true,structuredContent:{studios:[place]}}}),undefined);
});

test('OpenRouter reuses a verified place across progress, restores lookup on a correction and a closed place',async t=>{
  const cwd=await fs.mkdtemp(path.join((await import('node:os')).tmpdir(),'router-studio-'));
  const schema=path.join(cwd,'schema.json');
  await fs.writeFile(schema,'{}');
  const namespace='mcp__Roblox_Studio';
  const methods=['list_roblox_studios','get_studio_state','execute_luau'];
  const body={instructions:'Original',tools:[{type:'namespace',name:namespace,tools:methods.map(name=>({name,type:'function'}))}],
    input:[{type:'function_call',name:methods[0],call_id:'call1',namespace},{type:'function_call_output',call_id:'call1',output:'result'}]};
  let notify, getStudio, seq=0;
  const ready=Promise.withResolvers();
  const session=startCodexSession({cli:{file:'fake',prefix:[]},provider:'openrouter',studio:'fake',model:'test/model',env:{},cwd,prompt:'Inspect',assets:'fake',responseSchema:schema},()=>{},()=>{},{
    discoverMcp:async()=>[],
    createResponsesBridge:async(_,key,opts)=>{getStudio=opts.getStudio;return {endpoint:'http://127.0.0.1',token:'test',close(){}};},
    createClient:(_,args,hooks)=>{
      notify=hooks.onNotification;
      return {close(){},notify(){},async request(method){
        if(method==='initialize')return {};
        if(method==='thread/start')return {thread:{id:'t'}};
        if(method==='mcpServerStatus/list')return fixture([full]).request(method,{});
        if(method==='turn/start'){ready.resolve();return {turn:{id:'turn'}};}
        if(method==='turn/steer')return {turnId:'turn'};
        throw Error(method);
      }};
    }
  });
  t.after(async()=>{session.close();await fs.rm(cwd,{recursive:true,force:true,maxRetries:5})});
  await ready.promise;
  const request=()=>mapResponsesRequest(body,'openrouter',getStudio()).body;
  const tool=name=>notify('item/completed',{threadId:'t',item:{id:String(++seq),type:'mcpToolCall',server:'Roblox_Studio',tool:name,
    result:{content:[{type:'text',text:JSON.stringify({studios:[{id:'place-1',mode:'Edit',name:'Untrusted text'}]})}]}}});
  assert.equal(request().tools.length,3);
  tool(methods[0]);
  assert.deepEqual(request().tools.map(t=>t.name),methods.slice(1).map(s=>namespace+'__'+s));
  assert.match(request().instructions,/^Original.*studio_id="place-1"/s);
  assert.doesNotMatch(request().instructions,/Untrusted text/);
  assert.equal(request().input[0].name,namespace+'__'+methods[0]);
  assert.deepEqual(request().input[1],body.input[1]);
  tool(methods[1]);
  assert.equal(request().tools.length,2);
  await session.steer({prompt:'Switch places'});
  assert.equal(request().tools.length,3);
  tool(methods[0]);tool('close_place');
  assert.equal(request().tools.length,3);
});

test('OpenRouter stops identical Studio discovery loops but permits progress between calls',async t=>{
  await fs.mkdir('.data/tests',{recursive:true});
  const cwd=await fs.mkdtemp(path.resolve('.data/tests/loop-'));
  t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  const schema=path.join(cwd,'schema.json');
  await fs.writeFile(schema,'{}');
  let notify, turns=0;
  const events=[];
  const result=await new Promise(resolve=>{
    const session=startCodexSession({cli:{file:'fake',prefix:[]},provider:'openrouter',studio:'fake',model:'test/model',env:{},cwd,prompt:'Inspect',assets:'fake',responseSchema:schema},e=>events.push(e),resolve,{
      discoverMcp:async()=>[],
      createResponsesBridge:async()=>({endpoint:'http://127.0.0.1',token:'test',close(){}}),
      createClient:(_,args,hooks)=>{
        assert.match(args.find(a=>a.startsWith('mcp_servers.Roblox_Studio=')),/required=false/);
        notify=hooks.onNotification;
        return {close(){},notify(){},async request(method){
          if(method==='initialize')return {};
          if(method==='thread/start')return {thread:{id:'t'}};
          if(method==='mcpServerStatus/list')return fixture([full]).request(method,{});
          if(method==='turn/start'){
            turns++;
            setImmediate(()=>{
              for(const [i,tool] of ['list_roblox_studios','get_studio_state','list_roblox_studios','list_roblox_studios','list_roblox_studios'].entries()){
                notify('item/completed',{threadId:'t',item:{id:String(i),type:'mcpToolCall',server:'Roblox_Studio',tool,result:{content:[]}}});
              }
            });
            return {turn:{id:'turn'}};
          }
          throw Error(method);
        }};
      }
    });
    const timeout=setTimeout(()=>session.close(),2000);
    t.after(()=>clearTimeout(timeout));
  });
  assert.equal(result.messageKey,'STUDIO_LOOP');
  assert.equal(turns,1);
  assert.equal(events.filter(e=>e.type==='item.completed').length,4);
});
