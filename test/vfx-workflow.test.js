import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {Resvg} from '@resvg/resvg-js';
import fengari from 'fengari';
import {stageTextures,PREVIEW_PREFIX} from '../src/texture-preview.js';
import {captureOptions,captureVfx,installPlayer,playerSource} from '../src/vfx-workflow.js';
import {flameReference} from '../src/vfx-flame.js';
const root=path.resolve('.data/vfx-workflow-tests');await fs.mkdir(root,{recursive:true});
const png=new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="10" fill="white"/></svg>').render().asPng();
const result=v=>({content:[{type:'text',text:typeof v==='string'?v:JSON.stringify(v)}]});
test('Local staging uses content hashes, preserves originals and rejects invalid Studio before writing',async()=>{
 const data=await fs.mkdtemp(path.join(root,'stage-')),id=randomUUID(),folder=path.join(data,'assets',id),content=path.join(data,'content');await fs.mkdir(folder,{recursive:true});await fs.mkdir(path.join(content,'textures'),{recursive:true});
 await fs.writeFile(path.join(folder,'Mask.png'),png);await fs.writeFile(path.join(folder,'asset.json'),'{}');let closed=0;
 const deps={resolveRoots:async()=>[content],resolveStudio:async()=>'mock',createClient:()=>({connect:async()=>{},close(){closed++;},request:async()=>result({studios:[{id:'studio'}]})})};
 const options={job_id:id,files:['Mask.png'],studio_id:'studio'};
 const a=await stageTextures(data,options,deps),b=await stageTextures(data,options,deps);
 assert.equal(a.files[0].previewId,b.files[0].previewId);assert.match(a.files[0].previewId,/gpt-studio\/[a-f0-9]{64}\.png$/);
 assert.deepEqual(await fs.readFile(path.join(content,'textures','gpt-studio',a.files[0].sha256+'.png')),png);
 assert.ok(flameReference({flame_texture:a.files[0].previewId}).code.includes(PREVIEW_PREFIX));
 await assert.rejects(stageTextures(data,{...options,studio_id:'other'},deps),/not connected/);assert.equal(closed,3);
});
test('VFX capture validates ascending bounded moments and camera pairs',()=>{
 assert.equal(captureOptions({effect:'ReplicatedStorage.VFX.Fire'}).moments.length,6);
 for(const o of [{effect:'bad";error()'},{effect:'X',moments:[.2,.1]},{effect:'X',moments:[0,Infinity]},{effect:'X',camera_position:[0,1,2]},{effect:'X',at:[0,NaN,0]}])assert.throws(()=>captureOptions(o));
});
function mockStudio({failFrame=false,foreign=false}={}){
 let cleanup=0,closed=0,screens=0;
 return {get cleanup(){return cleanup;},get closed(){return closed;},deps:{resolveStudio:async()=>'mock',createClient:()=>({connect:async()=>{},close(){closed++;},async request(method,p){
  if(method==='tools/list')return {tools:['execute_luau','screen_capture','get_studio_state'].map(name=>({name}))};
  if(p.name==='list_roblox_studios')return result({studios:[{id:'studio'}]});
  if(p.name==='get_studio_state')return result('Available DataModels: Edit');
  if(p.name==='screen_capture'){screens++;if(failFrame)throw new Error('capture disconnected');return {content:[{type:'image',mimeType:'image/png',data:png.toString('base64')}]};}
  const code=p.arguments.code;
  if(code.includes('GPTStudioSourceHash')&&!code.includes('SetAttribute'))return result(foreign?{source:'return {}',managed:null}:{missing:true});
  if(code.includes('cleaned=')){cleanup++;return result({cleaned:true});}
  if(code.includes('duration=h.duration'))return result({duration:.5,warnings:[]});
  if(code.includes('trails=trails'))return result({time:screens===0?0:.6,finished:screens>0,trails:1});
  return result({status:'installed'});
 }})}};
}
test('Capture returns labeled real-image sheet, actual ended status and cleans its owned clone',async()=>{
 const mock=mockStudio(),r=await captureVfx(root,{studio_id:'studio',effect:'ReplicatedStorage.VFX.Fire',moments:[0,.6]},mock.deps);
 assert.equal(r.report.cleaned,true);assert.equal(r.report.frames[1].finished,true);assert.equal(r.content[1].type,'image');assert.equal(mock.cleanup,1);assert.equal(mock.closed,1);assert.match(r.report.warnings[0],/Trail/);
});
test('Capture failure still requests cleanup and closes its MCP process',async()=>{
 const mock=mockStudio({failFrame:true});await assert.rejects(captureVfx(root,{studio_id:'studio',effect:'Workspace.Fire',moments:[0,.6]},mock.deps),/disconnected/);assert.equal(mock.cleanup,1);assert.equal(mock.closed,1);
});
test('Installer preserves edited/foreign module source',async()=>{
 const mock=mockStudio({foreign:true});await assert.rejects(installPlayer({studio_id:'studio'},mock.deps),/preserved/);assert.equal(mock.closed,1);
});
test('Original shared-clock player compiles independently of Luau-only syntax',()=>{
 const {lua,lauxlib,lualib,to_luastring,to_jsstring}=fengari;const L=lauxlib.luaL_newstate();lualib.luaL_openlibs(L);
 let n=lauxlib.luaL_loadstring(L,to_luastring('game={GetService=function()return {}end};local function module()\n'+playerSource+'\nend;local p=module();assert(p.VERSION==1 and p.ActiveCount()==0 and type(p.Play)=="function")'));
 if(n===lua.LUA_OK)n=lua.lua_pcall(L,0,0,0);assert.equal(n,lua.LUA_OK,n?to_jsstring(lua.lua_tostring(L,-1)):'');lua.lua_close(L);
});
