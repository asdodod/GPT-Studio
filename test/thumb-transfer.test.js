import test from 'node:test';
import assert from 'node:assert/strict';
import {studioShot,readStage} from '../src/thumb-studio.js';
import {thumbTools,thumbnailCall} from '../src/thumb-project.js';
import {parseGfxCard,isGfxTask} from '../src/thumb-chat.js';
import {actorMatte,frameAvatar} from '../src/thumb-blender.js';
import sharp from 'sharp';

test('automatic avatar framing fits visible pixels, handles roll and keeps explicit camera choices',async()=>{
  const subject=await sharp({create:{width:100,height:100,channels:4,background:'#00000000'}})
    .composite([{input:{create:{width:30,height:80,channels:4,background:'#ffffffff'}},left:35,top:10}]).png().toBuffer();
  const view=[0,0,0,1,0,0,0,1,0,0,0,1];
  const stage={avatar:{},plateInfo:{camera:view,fov:60},camera:view,fov:36};
  await frameAvatar(subject,stage,16/9,true);
  assert.equal(stage.avatar.bounds[1],.055);
  assert.equal(stage.avatar.bounds[3],.945);
  stage.camera=[0,0,0,0,-1,0,1,0,0,0,0,1];
  await frameAvatar(subject,stage,1,true);
  assert.equal(stage.avatar.bounds[0],.055);
  assert.equal(stage.avatar.bounds[2],.945);
  stage.fov=22;
  await frameAvatar(subject,stage,1,false);
  assert.equal(stage.fov,22);
  assert.ok(stage.avatar.bounds[0]<0);
});

test('avatar auto-selection never guesses between places, accounts or conflicting inputs',async()=>{
  const tools=thumbTools.find(t=>t.name==='thumbnail_blender').inputSchema.properties;
  assert.ok(tools.avatar&&tools.action.enum.includes('run')&&tools.pose);
  assert.deepEqual(tools.effect.enum,['clock','rift']);
  const client={connect:async()=>{},close(){},request:async()=>({structuredContent:{studios:[{id:'a',mode:'Edit'},{id:'b',mode:'Edit'}]}})};
  await assert.rejects(studioShot({mode:'transfer',avatar:true},()=>client,async()=>true),/Choose one/);
  await assert.rejects(thumbnailCall('thumbnail_blender',{avatar:true,target:'Workspace.Hero',username:'other'},'.','.'),/one target/);
  await assert.rejects(thumbnailCall('thumbnail_blender',{avatar:true,pose:{Neck:[45]}},'.','.'),/XYZ/);
  await assert.rejects(thumbnailCall('thumbnail_blender',{avatar:true,palette:['#ab2323','oops']},'.','.'),/colors/);
  await assert.rejects(thumbnailCall('thumbnail_blender',{avatar:true,effect:'unrelated'},'.','.'),/Unknown avatar effect/);
  await assert.rejects(thumbnailCall('thumbnail_blender',{effect:'clock'},'.','.'),/avatar true/);
});

test('avatar as stage root keeps its appearance and reports distinct mesh issues across pages',async()=>{
  const args={studio_id:'studio',target:'Workspace.Avatar'};
  const reasons=['permission_denied','transfer_limit','read_failed'];
  let cursor=0;
  const stage=await readStage(args,async()=>JSON.stringify({
    total:3,parts:[{name:'body'}],examples:[],missing:1,
    autoActor:cursor===0?args.target:undefined,
    meshIssue:{part:'Handle',accessory:'item'+cursor,reason:reasons[cursor]},nextIndex:++cursor+1
  }));
  assert.deepEqual(stage.meshIssues.map(m=>m.reason),reasons);
  assert.equal(stage.autoActor,args.target);
  await assert.rejects(readStage(args,async()=>JSON.stringify({total:1,nextIndex:2,parts:[],examples:[],missing:1,meshIssue:{reason:'permission_denied'}})),/permission_denied/);
});

test('matched backdrops preserve blue and green costumes and reject stale captures',async()=>{
  const pass=async (bg)=>sharp({create:{width:80,height:64,channels:3,background:bg}})
    .composite(['#00ff00','#0000ff'].map((background,i)=>({input:{create:{width:12,height:24,channels:3,background}},left:28+i*12,top:20})))
    .png().toBuffer();
  const green=await pass('#00ff00'),blue=await pass('#0000ff');
  const rgba=await sharp(await actorMatte(green,blue)).raw().toBuffer();
  const pixel=x=>Array.from(rgba.subarray((32*64+x)*4,(32*64+x+1)*4));
  assert.deepEqual(pixel(8),[0,0,0,0]);
  assert.deepEqual(pixel(25),[0,255,0,255]);
  assert.deepEqual(pixel(37),[0,0,255,255]);
  await assert.rejects(actorMatte(green,green),/stale/);
});

test('completed stage uses an Edit-only transfer, reads all pages before closing and does not change the camera',async()=>{
  let closed=false,pages=0;
  const result=v=>({content:[{type:'text',text:typeof v==='string'?v:JSON.stringify(v)}]});
  const client={connect:async()=>{},close:()=>{closed=true},request:async(_,{name,arguments:a})=>{
    if(name==='list_roblox_studios')return result({studios:[{id:'stage',mode:'Edit'}]});
    if(name==='get_studio_state')return result('Available DataModels: Edit');
    assert.equal(name,'execute_luau');
    assert.equal(a.datamodel_type,'Edit');
    assert.doesNotMatch(a.code,/cam\.CFrame\s*=/);
    assert.match(a.code,/math.rad\(opts.roll/);
    assert.ok(a.code.includes('roll\\"\u003a-6'));
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(closed,false);
    pages++;
    return result({total:2,nextIndex:pages+1,parts:[{name:'Part'+pages}],missing:1,examples:[['Costume','Texture']]});
  }};
  const data=await studioShot({studio_id:'stage',target:'Workspace.View',mode:'transfer',roll:-6},()=>client,async()=>true);
  assert.equal(closed,true);
  assert.equal(data.parts.length,2);
  assert.equal(data.missing,2);
  assert.equal(data.examples.length,2);
});
test('handoff rejects ambiguous inputs and supports subsequent render requests',async()=>{
  const tools=Object.fromEntries(thumbTools.map(t=>[t.name,t.inputSchema.properties]));
  assert.ok(tools.thumbnail_studio.stage&&tools.thumbnail_studio.appearance&&tools.thumbnail_blender.sceneId);
  assert.ok(tools.thumbnail_studio.roll&&tools.thumbnail_blender.roll);
  await assert.rejects(thumbnailCall('thumbnail_studio',{stage:'Workspace.Art',mode:'cutout'},'.','.'),/completed Workspace/);
  await assert.rejects(thumbnailCall('thumbnail_blender',{sceneId:'../other'},'.','.'),/Invalid sceneId/);
  await assert.rejects(thumbnailCall('thumbnail_blender',{sceneId:'a',target:'Workspace.Art',studio_id:'1'},'.','.'),/new transfer/);
  assert.ok(isGfxTask('перенеси сцену в блендер',[],false));
  assert.ok(isGfxTask('рендер ещё раз',[{role:'user',gfx:true}],false));
  assert.ok(!isGfxTask('построй карту в Studio',[],false));
});
test('inline Blender card retains the render identity and missing count through truncated provider responses',()=>{
  const card={type:'gfx',id:'roblox-'+'9'.repeat(20),format:'roblox',exported:false,sceneId:'12345678-aaaa-4567-8888-123456789012',missing:14,quality:'draft'};
  const event={server:'studio_assets',tool:'thumbnail_studio'};
  assert.deepEqual(parseGfxCard(event,JSON.stringify({card})+'...'),card);
  assert.equal(parseGfxCard(event,JSON.stringify({card:{...card,sceneId:'../other'}})).sceneId,undefined);
});
