import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import psd from 'ag-psd';
import {indexFolders,library,cleanName} from '../src/thumb-library.js';
import {project,thumbnailCall} from '../src/thumb-project.js';
import {chroma,media,render} from '../src/thumb-render.js';
import {passLayers} from '../src/thumb-blender.js';
import {studioShot} from '../src/thumb-studio.js';
import {providerSelection,validateProviderSettings} from '../src/providers.js';
import {Workspace} from '../src/workspace.js';

async function temporary(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'gfx-test-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:60}));return dir;
}
test('Blender auxiliary passes produce complementary alpha masks and tinted distance haze',async t=>{
  const dir=await temporary(t);
  for(const [name,raw] of Object.entries({AO:[180,200],Mist:[255,255],Subject:[255,0]})){
    const folder=path.join(dir,name);
    await fs.mkdir(folder);
    await sharp(Buffer.from(raw),{raw:{width:2,height:1,channels:1}}).png().toFile(path.join(folder,'pass.png'));
  }
  const p=await passLayers(dir,dir,2,1);
  const alpha=async id=>[...await sharp(media(dir,id)).extractChannel('alpha').raw().toBuffer()];
  assert.deepEqual(await alpha(p.subjectMask),[255,0]);
  assert.deepEqual(await alpha(p.backgroundMask),[0,255]);
  assert.deepEqual(await alpha(p.mistMask),[0,255]);
  const r=await render(dir,{title:'',format:'icon',layers:[{type:'image',id:'fog',source:p.mistMask,tint:'#0088ff',cover:true}]});
  const pixel=await sharp(r.png).extract({left:489,top:256,width:1,height:1}).raw().toBuffer();
  assert.ok(pixel[2]>pixel[0]);
  await assert.rejects(passLayers(dir,dir,3,1),/Misaligned/);
  const other=await temporary(t);
  const alias=path.join(other,'alias');
  const type=process.platform==='win32'?'junction':'dir';
  await fs.symlink(dir,alias,type);
  const viaAlias=await passLayers(alias,alias,2,1);
  assert.deepEqual(await alpha(viaAlias.subjectMask),[255,0]);
  await assert.rejects(passLayers(dir,other,2,1),/Invalid render pass path/);
  await fs.symlink(dir,path.join(dir,'redirect'),type);
  await assert.rejects(passLayers(dir,path.join(dir,'redirect'),2,1),/Invalid render pass path/);
});
test('OpenCode preserves provider/model on resume and stays separate from Codex',()=>{
  const settings={model:'opencode',openCodeModel:'local/test'};
  const selection=providerSelection(settings);
  assert.equal(selection.provider,'opencode');
  assert.equal(providerSelection({...settings,model:''},{providerSelection:selection}).model,'local/test');
  assert.equal(providerSelection(settings,{threadId:'existing'}).provider,'codex');
  assert.throws(()=>validateProviderSettings({openCodeModel:'--oops'}));
});
test('Keyer handles opaque green and spill without stretching or replacing the subject',()=>{
  const p=new Uint8ClampedArray([0,255,0,255,255,50,0,255,45,80,43,255]);
  chroma(p,'#00ff00');assert.equal(p[3],0);assert.equal(p[7],255);assert.ok(p[11]>0&&p[11]<255&&p[9]<=45);
});
test('Graphic index, named layers, independent edits, variant recall, PSD and lock protection',async t=>{
  const root=await temporary(t),assets=path.join(root,'images'),cwd=path.join(root,'workspace');
  await fs.mkdir(assets);
  await sharp({create:{width:90,height:30,channels:4,background:'#ff000088'}}).png().toFile(path.join(assets,'arrow.png'));
  assert.equal(cleanName('‘â®«'),'Стол');
  assert.equal((await indexFolders(root,[assets])).count,1);
  const found=await library(root,{category:'Arrows',alpha:true,color:'red',minWidth:80});
  assert.equal(found.total,1);
  const edit=a=>project(root,cwd,a,true);
  let r=await edit({format:'icon',layers:[{id:'base',type:'rect',color:'#131323'},{id:'item',assetId:found.items[0].id,width:240},{id:'copy',type:'text',text:'GO'}]});
  assert.equal(r.boxes.item.height,80);assert.ok(r.planes.item);
  await edit({action:'save',slot:'A'});
  await edit({layers:[{id:'item',x:37}]});
  await assert.rejects(edit({revision:r.revision,layers:[{id:'item',x:10}]}),/changed/);
  await edit({action:'save',slot:'B'});
  assert.equal((await edit({action:'compare'})).compare.length,2);
  assert.deepEqual((await edit({action:'undo'})).layers,r.layers);
  assert.equal((await edit({action:'redo'})).boxes.item.x,37);
  await edit({action:'load',slot:'A'});
  const result=await edit({action:'export'});
  const reopened=psd.readPsd(await fs.readFile(result.files[1]));
  assert.equal(reopened.width,512);assert.equal(reopened.children.length,3);assert.equal(reopened.children[2].text.text,'GO');
  const inspect=await thumbnailCall('thumbnail_edit',{action:'inspect'},root,cwd);
  assert.equal(inspect.content.length,3);
  assert.deepEqual(JSON.parse(inspect.content[0].text).layers,r.layers);
  await assert.rejects(edit({layers:[{id:'item',source:'../unsafe'}]}));
  assert.deepEqual((await edit({action:'inspect'})).layers,r.layers);
});
test('Capture abort restores the camera in Edit and closes the client',async()=>{
  const calls=[];
  const result=text=>({content:[{type:'text',text}]});
  const stub={connect:async()=>{},close:()=>calls.push('closed'),request:async(_,{name,arguments:a})=>{
    calls.push(a.code||name);
    if(name==='list_roblox_studios')return result('{"studios":[{"id":"test","mode":"Edit"}]}');
    if(name==='get_studio_state')return result('Available DataModels: Edit');
    if(name==='screen_capture')throw Error('simulated failure');
    return result('{}');
  }};
  await assert.rejects(studioShot({studio_id:'test',userId:1},()=>stub,async()=>true),/simulated failure/);
  assert.match(calls.at(-2),/cam.CFrame=root:GetAttribute/);assert.match(calls.at(-2),/root:Destroy/);assert.equal(calls.at(-1),'closed');
});
test('GFX uses the English art prompt offline while unrelated work keeps its Studio requirement',async t=>{
  const data=await temporary(t);let options;
  const ws=new Workspace({data,resolveCodex:async()=>({file:'fixture'}),resolveStudio:async()=>null,run:(o,e,end)=>{options=o;setTimeout(()=>end({code:0}),5);return {stop(){}}}});
  await ws.init();
  const chat=await ws.createChat();
  await ws.send(chat.id,'Сделай обложку для игры');
  assert.match(options.thumbnailPrompt,/Roblox experience art/);assert.equal(options.studio,null);
  await ws.jobs.get(chat.id)?.done;
  await project(data,options.cwd,{action:'inspect'});
  await assert.rejects(ws.send(chat.id,'Построй мост'),/Roblox Studio/);
  ws.close();
});
