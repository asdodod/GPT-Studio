import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { McpClient } from './mcp-client.js';
import { findStudioMcp } from './runtime.js';
import { discoverStudioWindows } from './studio-connection.js';
import { withStudioViewport } from './thumb-viewport.js';

const restore = [
  'cam.CFrame=root:GetAttribute("eye")','cam.Focus=root:GetAttribute("focus")','cam.FieldOfView=root:GetAttribute("fov")',
  'lighting.Brightness=root:GetAttribute("brightness")','lighting.ExposureCompensation=root:GetAttribute("exposure")',
  'if atmosphere and root:GetAttribute("density") then atmosphere.Density=root:GetAttribute("density") end','root:Destroy()'
].join('\n');
const num=(v,d,l,h)=>Number.isFinite(v)?Math.min(h,Math.max(l,v)):d;
const vector=(v,def,min=-360)=>[0,1,2].map(i=>num(v?.[i],def,min,360));
const hex=(v,d)=>/^#?[\da-f]{6}$/i.test(v)?v.replace('#',''):d;
function position(v){
  if(v==null)return;
  if(!Array.isArray(v)||v.length!==3||!v.every(n=>Number.isFinite(n)&&Math.abs(n)<=100000))throw Error('Expected a world-space XYZ triple');
  return v;
}
export async function readStage(a,run){
  if(!a.studio_id||typeof a.target!=='string'||!/^Workspace(?:\.[^.\x00-\x1f]+){1,16}$/.test(a.target))throw Error('Choose a Studio and a specific Workspace stage');
  const camera=position(a.camera),look=position(a.look);
  if(!!camera!==!!look||camera&&Math.hypot(...camera.map((v,i)=>v-look[i]))<.01)throw Error('Set distinct camera and look coordinates');
  const script=await fs.readFile(new URL('./thumb-transfer.luau',import.meta.url),'utf8');
  const actor=a.appearance==='off'?undefined:a.appearance;
  if(actor&&(!actor.startsWith(a.target+'.')||!/^Workspace(?:\.[^.\x00-\x1f]+){1,16}$/.test(actor)))throw Error('Choose an actor inside the transferred stage');
  const opts={path:a.target.split('.').slice(1),actor:actor?.split('.').slice(1),autoActor:a.appearance==null,camera,look,roll:num(a.roll,0,-45,45),fov:num(a.fov,undefined,10,100),cursor:1};
  let stage,bytes=0;
  for(let i=0;i<64;i++){
    const raw=await run(script.replace('OPTIONS',()=>JSON.stringify(JSON.stringify(opts))));
    bytes+=raw.length;
    if(bytes>8000000)throw Error('Reduce the staged geometry');
    const page=JSON.parse(raw);
    if(!stage)stage={camera:page.camera,fov:page.fov,total:page.total,parts:[],missing:0,examples:[],meshIssues:[]};
    if(page.total!==stage.total||!(page.nextIndex>opts.cursor))throw Error('Stage changed during transfer');
    stage.parts.push(...page.parts);
    if(page.meshIssue)stage.meshIssues.push(page.meshIssue);
    if(opts.autoActor&&(page.autoActor===a.target||page.autoActor?.startsWith(a.target+'.')))stage.autoActor=page.autoActor;
    stage.missing+=page.missing;
    stage.examples.push(...page.examples.slice(0,15-stage.examples.length));
    if(stage.parts.length>1600)throw Error('Limit the render stage to 1600 visible parts');
    if(page.nextIndex>page.total){
      if(!stage.parts.length)throw Error('No transferable stage geometry. '+JSON.stringify(stage.meshIssues.length?stage.meshIssues:stage.examples));
      return stage;
    }
    opts.cursor=page.nextIndex;
  }
  throw Error('Stage is too large. Scope the shot to the visible set.');
}
export async function studioShot(a,create=file=>new McpClient(file),resolve=findStudioMcp){
  const file=await resolve();
  if(!file) throw Error('Studio MCP unavailable');
  const c=create(file), token=JSON.stringify('Gfx_'+randomUUID());
  const text=r=>r.content.filter(x=>x.type==='text').map(x=>x.text).join('');
  async function call(name,args={}){
    const r=await c.request('tools/call',{name,arguments:{studio_id:a.studio_id,...args}},45000);
    if(r.isError)throw Error(text(r).slice(0,500));
    return r;
  }
  const run=async code=>text(await call('execute_luau',{datamodel_type:'Edit',code}));
  try {
    await c.connect();
    const list=await discoverStudioWindows(c,{studioId:a.studio_id});
    if(a.mode==='transfer'&&a.avatar&&!a.studio_id){
      const editable=list.filter(s=>s.mode==='Edit');
      if(editable.length!==1)throw Error('Choose one Studio in Edit mode for the avatar');
      a={...a,studio_id:editable[0].id};
    }
    if(a.mode==='transfer'&&!a.studio_id)throw Error('Missing studio_id');
    if(!a.studio_id)return {studios:list};
    if(!list.some(s=>s.id===a.studio_id&&s.mode==='Edit')||!text(await call('get_studio_state')).includes('Available DataModels: Edit'))throw Error('Select a Studio in Edit mode');
    if(a.mode==='transfer'&&a.avatar){
      const shot=await withStudioViewport(()=>capture({mode:'avatar',
        target:a.target,username:a.username,userId:a.userId,rig:a.rig,pose:a.pose,action:a.action,
        camera:a.camera,look:a.look,fov:a.fov,roll:a.roll,exposure:-.25}));
      const {avatar,parts,camera,fov,view,captureFov,depth}=shot.plateInfo;
      return {avatar,parts,camera,fov,plateInfo:{depth,camera:view,fov:captureFov},
        actorBytes:shot.bytes,actorBlue:shot.blue,missing:0,examples:[]};
    }
    // Hold the MCP connection until the last geometry page has arrived.
    if(a.mode==='transfer'){
      const stage=await readStage(a,run);
      const appearance=a.appearance??stage.autoActor;
      if(appearance&&appearance!=='off'){
        try{
          const shot=await withStudioViewport(()=>capture({mode:'plate',plate:stage.camera,target:appearance,fov:stage.fov,exposure:-.25}));
          stage.actorBytes=shot.bytes;
          stage.actorBlue=shot.blue;
          stage.plateInfo=shot.plateInfo;
        }catch(error){stage.plateError=error.message.slice(0,180)}
      }
      return stage;
    }
    return await capture(a);
  } finally {c.close();}
  async function capture(a){
    if(a.target&&!/^Workspace(?:\.[^.\x00-\x1f]+){1,16}$/.test(a.target))throw Error('Expected Workspace.Model');
    const scene=a.mode==='scene'||(!a.mode&&!a.target&&!a.userId&&!a.username&&!a.props?.length);
    const camera=position(a.camera),look=position(a.look),anchor=position(a.anchor);
    if(!!camera!==!!look||camera&&Math.hypot(...camera.map((v,i)=>v-look[i]))<.01)throw Error('Set distinct camera and look coordinates');
    if(scene&&(a.target||a.username||a.userId||a.props?.length)&&!anchor)throw Error('Set the stage anchor in the game world');
    const opts={scene,camera,look,anchor,roll:num(a.roll,0,-45,45),facing:num(a.facing,0,-360,360),target:a.target?.split('.').slice(1),username:/^\w{1,20}$/.test(a.username||'')?a.username:undefined,userId:Number.isSafeInteger(a.userId)?a.userId:undefined,rig:a.rig==='R6'?'R6':'R15',
      plate:a.mode==='plate'?a.plate:undefined,key:hex(a.key,'00ff00'),pose:Object.fromEntries(Object.entries(a.pose||{}).slice(0,40).map(([k,v])=>[k,vector(v,0)])),
      props:(a.props||[]).slice(0,80).map(p=>({position:vector(p.position,0),rotate:vector(p.rotate,0),size:vector(p.size,1,.05),color:hex(p.color,'4692ff'),studs:!!p.studs})),
      yaw:num(a.yaw,0,-360,360),pitch:num(a.pitch,5,-85,85),distance:num(a.distance,1.02,.55,4),fov:num(a.fov,scene?undefined:35,10,90),
      brightness:num(a.brightness,scene?undefined:2,0,6),exposure:num(a.exposure,scene?undefined:0,-2,2),density:num(a.density,scene?undefined:0,0,1)};
    if(a.mode==='avatar'){
      if((a.username!=null&&!opts.username)||(a.userId!=null&&!(opts.userId>0)))throw Error('Invalid Roblox username or userId');
      opts.autoAvatar=!opts.target&&!opts.username&&!opts.userId;
      opts.avatar=true;
      opts.action=a.action||(a.pose?'keep':'portrait');
    }
    if(!scene&&!opts.autoAvatar&&!opts.username&&!opts.userId&&!opts.target&&!opts.props.length)throw Error('Choose a character, object or props');
    const code=(await fs.readFile(new URL('./thumb-studio.luau',import.meta.url),'utf8')).replace('TOKEN',token).replace('RESTORE',restore).replace('OPTIONS',()=>JSON.stringify(JSON.stringify(opts)));
    try {
      const {landmarks,plateInfo,...view}=JSON.parse(await run(code));
      async function frame(){
        // Re-aiming with two points would discard the roll already applied in Luau.
        const r=await call('screen_capture',{...(opts.roll||plateInfo?{}:view),capture_id:'Gfx_'+randomUUID()});
        const b=r.content.find(x=>x.type==='image');
        if(!b?.data||b.data.length>24000000)throw Error('Missing Studio image');
        return Buffer.from(b.data,'base64');
      }
      const bytes=await frame();
      let blue;
      if(plateInfo){
        await run('local root=assert(workspace:FindFirstChild('+token+')) root.KeyBackdrop.Color=Color3.fromRGB(0,0,255) task.wait(.35) return "blue"');
        blue=await frame();
      }
      return {bytes,blue,plateInfo,key:scene?null:opts.key,view,landmarks};
    } finally {
      await run('local root=workspace:FindFirstChild('+token+')\nif root then local cam=workspace.CurrentCamera local lighting=game:GetService("Lighting") local atmosphere=lighting:FindFirstChildOfClass("Atmosphere")\n'+restore+'\nend\nreturn "restored"');
    }
  }
}
