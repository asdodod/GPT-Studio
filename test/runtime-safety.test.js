import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import fengari from 'fengari';
import {meshPersistenceAuditCode} from '../src/mesh-persistence-audit.js';
import {observePlaytestOwner,stopOwnedPlaytests} from '../src/playtest-cleanup.js';
import {startCodexSession} from '../src/codex-session.js';
const {lua,lauxlib,lualib,to_luastring,to_jsstring}=fengari;
function runLua(code){const L=lauxlib.luaL_newstate();lualib.luaL_openlibs(L);try{let s=lauxlib.luaL_loadstring(L,to_luastring(code));assert.equal(s,lua.LUA_OK,s?to_jsstring(lua.lua_tostring(L,-1)):'');s=lua.lua_pcall(L,0,0,0);assert.equal(s,lua.LUA_OK,s?to_jsstring(lua.lua_tostring(L,-1)):'');}finally{lua.lua_close(L);}}
const mock=`
Enum={MeshType={FileMesh='FileMesh'}}
local function part(name,source,id,class)
 local p={Name=name,MeshId=id,ClassName=class or 'MeshPart',MeshType='FileMesh'}
 function p:IsA(c)return self.ClassName==c end
 function p:GetFullName()return 'Workspace.Map.'..name end
 if source then p.MeshContent={SourceType={Name=source}} else setmetatable(p,{__index=function(_,key)if key=='MeshContent'then error('unsupported')end end})end
 return p
end
local list={part('Missing','None',''),part('Temporary','Object',''),part('Good','Uri','rbxassetid://12'),part('Failed','Uri','rbxassetid://13'),part('Unknown',nil,''),part('OldEmpty',nil,'','SpecialMesh')}
local sphere=part('NativeSphere',nil,'','SpecialMesh');sphere.MeshType='Sphere';table.insert(list,sphere)
local map={};function map:GetDescendants()return list end;function map:IsA()return false end
local work={FindFirstChild=function(_,name)assert(name=='Map');return map end}
local services={RunService={IsRunning=function()return true end,IsClient=function()return true end},ContentProvider={GetAssetFetchStatus=function(_,id)return {Name=id=='rbxassetid://13'and'Failure'or'Success'}end},HttpService={JSONEncode=function(_,v)return v end}}
game={FindFirstChild=function(_,n)assert(n=='Workspace');return work end,GetService=function(_,n)return services[n]end}
`;
test('Mesh inventory distinguishes actual client missing/object/fetch/unknown sources and caps coverage',()=>{
 runLua(mock+'\nlocal function audit()\n'+meshPersistenceAuditCode({root:'Workspace.Map'})+'\nend\nlocal r=audit();assert(r.mode=="Client" and r.meshes==6 and r.missing==2 and r.volatile==1 and r.failed_fetch==1 and r.unknown==1 and #r.issues==5 and not r.truncated)');
 runLua(mock+'\nlocal function audit()\n'+meshPersistenceAuditCode({root:'Workspace.Map',max_meshes:2})+'\nend\nlocal r=audit();assert(r.meshes==2 and r.truncated and r.missing==1 and r.volatile==1)');
 assert.throws(()=>meshPersistenceAuditCode({root:'Workspace.A;Destroy()'}));assert.throws(()=>meshPersistenceAuditCode({max_meshes:999999}));
});
const tool=(is_start,text='Game Started',studio_id='ours')=>({type:'mcp_tool_call',server:'Roblox_Studio',tool:'start_stop_play',arguments:{is_start,studio_id},result:{content:[{type:'text',text}]}});
test('Only confirmed app-started playtests create cleanup ownership',()=>{
 const owners=new Set();observePlaytestOwner(owners,tool(true,'Already running'));assert.equal(owners.size,0);
 observePlaytestOwner(owners,{...tool(true),result:{isError:true}});assert.equal(owners.size,0);
 observePlaytestOwner(owners,tool(true));assert.deepEqual([...owners],['ours']);
 observePlaytestOwner(owners,tool(false,'Stop failed'));assert.equal(owners.size,1);
 observePlaytestOwner(owners,tool(false,'Game Stopped'));assert.equal(owners.size,0);
});
function cleanupFixture({connected=true,stopWorks=true}={}){
 let stopped=false,closed=false;const calls=[];
 const client={async connect(){},close(){closed=true;},async request(_,{name,arguments:args}){calls.push({name,args});
  if(name==='list_roblox_studios')return {content:[{type:'text',text:JSON.stringify({studios:connected?[{id:'ours'},{id:'user-other'}]:[{id:'user-other'}]})}]};
  if(name==='get_studio_state')return {content:[{type:'text',text:'- Current Studio Mode: '+(stopped&&stopWorks?'Edit':'Play')}]};
  if(name==='start_stop_play'){assert.equal(args.studio_id,'ours');assert.equal(args.is_start,false);stopped=true;return {content:[{type:'text',text:'Game Stopped'}]};}throw Error(name);
 }};
 return {client,calls,get closed(){return closed;}};
}
test('Cleanup stops only its owned connected Studio and requires confirmed Edit state',async()=>{
 const f=cleanupFixture();const result=await stopOwnedPlaytests('fake',['ours'],{createClient:()=>f.client});assert.equal(result[0].status,'stopped');assert.ok(f.closed);assert.ok(f.calls.every(c=>!c.args?.studio_id||c.args.studio_id==='ours'));
 const absent=cleanupFixture({connected:false});assert.equal((await stopOwnedPlaytests('fake',['ours'],{createClient:()=>absent.client}))[0].status,'unavailable');assert.ok(!absent.calls.some(c=>c.name==='start_stop_play'));
 const failed=cleanupFixture({stopWorks:false});assert.equal((await stopOwnedPlaytests('fake',['ours'],{createClient:()=>failed.client}))[0].status,'failed');
});
test('Quota failure closes the model connection and cleans the owned playtest before reporting completion',async()=>{
 for(const cleanupStatus of ['stopped','failed']){
 await fs.mkdir('.data/tests',{recursive:true});const cwd=await fs.mkdtemp(path.resolve('.data/tests/quota-cleanup-'));const schema=path.join(cwd,'schema.json');await fs.writeFile(schema,'{}');
 let hooks,started=false,modelClosed=false,cleaned=false;const finished=[];
 const fake={notify(){},close(){modelClosed=true;},async request(method){if(method==='initialize')return {};if(method==='thread/start')return {thread:{id:'thread'}};if(method==='mcpServerStatus/list')return {data:[{name:'Roblox_Studio',tools:{get_studio_state:{},execute_luau:{},screen_capture:{}}}]};if(method==='turn/start'){started=true;return {turn:{id:'turn'}};}throw Error(method);}};
 const session=startCodexSession({cli:{file:'fake',prefix:[]},studio:'fake',cwd,assets:'fake',prompt:'Build',responseSchema:schema,language:'en'},()=>{},r=>finished.push(r),{discoverMcp:async()=>[],createClient:(_c,_a,h)=>{hooks=h;return fake;},cleanupPlaytests:async(_s,ids)=>{assert.ok(modelClosed);assert.deepEqual(ids,['ours']);cleaned=true;return [{studioId:'ours',status:cleanupStatus}];}});
 const until=async fn=>{for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,5));}throw Error('Timed out');};
 try{await until(()=>started);hooks.onNotification('item/completed',{threadId:'thread',item:{...tool(true),id:'start',type:'mcpToolCall'}});hooks.onNotification('turn/completed',{threadId:'thread',turn:{id:'turn',status:'failed',error:{message:'Usage limit'}}});await until(()=>finished.length===1);assert.ok(cleaned);assert.equal(finished[0].code,1);assert.equal(finished[0].error,'Usage limit');assert.equal(!!finished[0].localNotesAfter?.some(note=>note.en.includes('playtest')&&note.ru.includes('плейтест')),cleanupStatus==='failed');}finally{session.close();}
 }
});
