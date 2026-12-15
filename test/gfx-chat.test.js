import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {listOpenCodeModels} from '../src/opencode-session.js';
import {isGfxTask,gfxFile,priorGfxReference} from '../src/thumb-chat.js';
import {project} from '../src/thumb-project.js';
import {Workspace} from '../src/workspace.js';

test('A build can switch to GFX with a separate reference, caption and follow-up',async t=>{
  const data=await fs.mkdtemp(path.join(os.tmpdir(),'gfx-steer-'));
  t.after(()=>fs.rm(data,{recursive:true,force:true,maxRetries:5}));
  const corrections=[];
  let finish,options;
  const ws=new Workspace({data,resolveCodex:async()=>({file:'fake'}),resolveStudio:async()=>'fake',
    run:(o,event,end)=>{options=o;finish=end;return {steer:async input=>{corrections.push(input);return {turnId:'test'}},stop(){}}}});
  await ws.init();t.after(()=>ws.close());
  const chat=await ws.createChat();
  await ws.send(chat.id,'построй город');
  const a=await ws.attachBytes('reference.png',Buffer.from('reference'));
  await ws.send(chat.id,'а попробуй сделать такое',[a.id]);
  await ws.send(chat.id,'превью для ютуба');
  await ws.send(chat.id,'проверь инструменты');
  assert.equal(corrections[0].thumbnailPrompt,undefined);
  assert.match(corrections[1].thumbnailPrompt,/Roblox experience art/);
  assert.deepEqual(corrections[1].images,corrections[0].images);
  assert.equal(corrections[2].thumbnailPrompt,undefined);
  finish({code:0});await ws.jobs.get(chat.id)?.done;
  await ws.send(chat.id,'продолжай');
  assert.match(options.thumbnailPrompt,/Roblox experience art/);
  assert.deepEqual(options.images,corrections[0].images);
  finish({code:0});await ws.jobs.get(chat.id)?.done;
  assert.equal(priorGfxReference('continue',[...chat.messages,{role:'user',text:'build a town'},
    {role:'user',correction:true,gfx:true,text:'a new thumbnail'}]),undefined);
});

test('GFX chat routing supports Cyrillic and short edits with an explicit return to building',()=>{
  for(const text of ['сделай гфкс в игре','GFX for my place','сделай обложку в игре'])assert.ok(isGfxTask(text,[],false));
  assert.ok(isGfxTask('чуть ярче',[{role:'user',gfx:true}],true));
  assert.ok(!isGfxTask('построй мост',[{role:'user',gfx:true}],true));
  assert.ok(!isGfxTask('напиши скрипт',[{role:'user',gfx:true}],true));
});
test('GFX continuation is scoped to its brief and leaves motion and standalone models to Studio',()=>{
  const art={role:'user',text:'сделай обложку',gfx:true,attachments:[{kind:'image',id:'image'}]};
  const history=[art,{role:'user',correction:true,text:'без текста'}];
  assert.ok(isGfxTask('продолжай',history,false));
  assert.equal(priorGfxReference('продолжай',history),art.attachments);
  for(const message of ['используй РЕАЛЬНЫЕ аватар','возьми моего персонажа','use the real avatar']){
    assert.equal(isGfxTask(message,history,false),true);
    assert.equal(priorGfxReference(message,history),art.attachments);
    assert.equal(isGfxTask(message,[],false),false);
  }
  assert.equal(priorGfxReference('continue',[...history,{role:'user',text:'make another cover',gfx:true}]),undefined);
  assert.equal(priorGfxReference('new cover',history),undefined);
  const legacy=[...history,{role:'user',text:'переделывай всё полностью'},{role:'user',correction:true,text:'и фон'}];
  assert.ok(isGfxTask('продолжай',legacy,false));
  assert.equal(priorGfxReference('продолжай',legacy),art.attachments);
  assert.equal(priorGfxReference('continue',[...legacy,{role:'user',text:'redo the map'}]),undefined);
  assert.ok(isGfxTask('переделывай всё полностью',history,false));
  for(const text of ['добавь анимацию персонажу','анимируй персонажа с обложки','сделай 3д модель','animate the character from the GFX','add a walk cycle']){
    assert.equal(isGfxTask(text,history,true),false,text);
  }
  assert.equal(isGfxTask('продолжай',[...history,{role:'user',text:'сделай игру'}],true),false);
  assert.equal(isGfxTask('сделай обложку для анимации',history,true),true);
});
test('OpenCode CLI registry ignores stderr and notices, preserves full model IDs and refreshes explicitly',async()=>{
  const run=async(file,args)=>{
    assert.deepEqual(args,['models','--refresh']);
    return {code:0,stdout:'service notice\r\nprovider/a-b:free\r\nfoo/bar/baz\nprovider/a-b:free\n\x1b[31mprovider/alpha\x1b[0m',stderr:'ignored'};
  };
  assert.deepEqual(await listOpenCodeModels({file:'cli',prefix:[]},true,run),['provider/a-b:free','foo/bar/baz','provider/alpha']);
});
test('a final Blender card opens its full PNG without a second export, excluding drafts and editor previews',async t=>{
  const data=await fs.mkdtemp(path.join(os.tmpdir(),'gfx-card-'));
  t.after(()=>fs.rm(data,{recursive:true,force:true,maxRetries:5}));
  const sceneId='b33dcafe-0000-0000-0000-000000000001',chatId='test';
  const artifact={type:'gfx',format:'icon',id:'icon-'+sceneId.replaceAll('-','').slice(0,20),quality:'final',sceneId};
  const ws={data,store:{get:()=>({id:chatId,messages:[{artifact}]})}};
  const folder=path.join(data,'workspaces',chatId,'thumbnail','renders',sceneId);
  await fs.mkdir(folder,{recursive:true});
  await fs.writeFile(path.join(folder,'render.png'),Buffer.from('89504e470d0a1a0a','hex'));
  const read=action=>gfxFile(ws,{chatId,id:artifact.id,action});
  assert.equal((await read('png')).file,await fs.realpath(path.join(folder,'render.png')));
  assert.match((await read('full')).image,/^data:image\/png/);
  await assert.rejects(read('psd'),/No export/);
  artifact.quality='draft';
  await assert.rejects(read('png'),/No export/);
  artifact.quality='final';artifact.id='icon-'+'b'.repeat(20);
  await assert.rejects(read('full'),/No export/);
});

test('GFX thumbnails remain scoped to the chat and immutable after later edits and restart',async t=>{
  const data=await fs.mkdtemp(path.join(os.tmpdir(),'gfx-chat-'));
  t.after(()=>fs.rm(data,{recursive:true,force:true,maxRetries:5}));
  const ws=new Workspace({data});await ws.init();
  const chat=await ws.createChat(),other=await ws.createChat();
  const cwd=path.join(data,'workspaces',chat.id);
  async function edit(args){
    const result=await project(data,cwd,args);
    await ws.recordEvent(chat,{type:'item.completed',item:{type:'mcp_tool_call',server:'studio_assets',tool:'thumbnail_edit',arguments:args,result}});
    return chat.messages.at(-1).artifact;
  }
  const initial=await edit({format:'icon',layers:[{id:'art',type:'rect',color:'#d96b64'}]});
  const read=(id,which=ws,chatId=chat.id)=>gfxFile(which,{id,chatId,action:'preview'});
  const original=await read(initial.id);
  const edited=await edit({layers:[{id:'art',color:'#54baba'}]});
  assert.notEqual((await read(edited.id)).image,original.image);
  const exported=await edit({action:'export'});
  assert.ok(exported.exported);
  assert.ok((await gfxFile(ws,{id:exported.id,chatId:chat.id,action:'psd'})).file.endsWith('.psd'));
  assert.ok(!JSON.stringify(chat).includes('data:image'));
  await assert.rejects(read(exported.id,ws,other.id));
  await assert.rejects(read('../'+exported.id));
  const fresh=new Workspace({data});await fresh.init();
  assert.deepEqual(await read(initial.id,fresh),original);
  chat.providerSelection={provider:'opencode',id:'opencode',model:'test/initial'};
  await ws.updateChat(chat.id,{openCodeModel:'test/other'});
  assert.equal(chat.providerSelection.model,'test/other');
  await assert.rejects(ws.updateChat(chat.id,{openCodeModel:'--invalid'}));
  ws.close();fresh.close();
});
