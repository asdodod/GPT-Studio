import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {Resvg} from '@resvg/resvg-js';
import {McpClient} from './mcp-client.js';
import {findStudioMcp} from './runtime.js';

export const playerSource=await fs.readFile(new URL('./vfx-player.luau',import.meta.url),'utf8');
const hash=s=>createHash('sha256').update(s).digest('hex');
const quote=s=>'"'+Buffer.from(s,'utf8').toString('hex').match(/../g).map(n=>'\\'+String(parseInt(n,16)).padStart(3,'0')).join('')+'"';
const textOf=r=>(r.content||[]).filter(c=>c.type==='text').map(c=>c.text).join('\n');
async function execute(client,studio_id,code){
 const r=await client.request('tools/call',{name:'execute_luau',arguments:{studio_id,datamodel_type:'Edit',code}},45000);
 if(r.isError)throw new Error(textOf(r).slice(0,1600));
 try{return JSON.parse(textOf(r));}catch{throw new Error('Studio returned an invalid VFX report: '+textOf(r).slice(0,1000));}
}
async function connect(studio_id,{resolveStudio=findStudioMcp,createClient=exe=>new McpClient(exe)}={}){
 if(typeof studio_id!=='string'||!studio_id.trim()||studio_id.length>200)throw new Error('Choose a real Studio ID');
 const exe=await resolveStudio();if(!exe)throw new Error('Official Studio MCP not found');
 const client=createClient(exe);
 try{
  await client.connect();const catalog=await client.request('tools/list');
  for(const n of ['execute_luau','screen_capture','get_studio_state'])if(!catalog.tools?.some(t=>t.name===n))throw new Error('Studio MCP lacks '+n);
  const studios=await client.request('tools/call',{name:'list_roblox_studios',arguments:{}});
  if(studios.isError||!JSON.parse(textOf(studios)).studios?.some(s=>s.id===studio_id))throw new Error('Selected Studio is not connected');
  const state=await client.request('tools/call',{name:'get_studio_state',arguments:{studio_id}});
  if(state.isError||!textOf(state).includes('Available DataModels: Edit'))throw new Error('VFX authoring requires Edit mode; play state was not changed');
  return client;
 }catch(e){client.close();throw e;}
}
const prefix='local Http=game:GetService("HttpService");local function report(v)return Http:JSONEncode(v)end;';
export async function installPlayer({studio_id},deps={}){
 const c=await connect(studio_id,deps);
 try{
  const old=await execute(c,studio_id,prefix+'local f=game.ReplicatedStorage:FindFirstChild("VFX");local m=f and f:FindFirstChild("GPTVFX");if not m then return report({missing=true})end;assert(m:IsA("ModuleScript"),"GPTVFX name is occupied");return report({source=m.Source,managed=m:GetAttribute("GPTStudioSourceHash")})');
  if(!old.missing&&old.source!==playerSource&&hash(old.source)!==old.managed)throw new Error('GPTVFX was edited or is not managed by GPT Studio; existing source was preserved');
  const code=prefix+`local f=game.ReplicatedStorage:FindFirstChild("VFX");if not f then f=Instance.new("Folder");f.Name="VFX";f.Parent=game.ReplicatedStorage end;assert(f:IsA("Folder"),"ReplicatedStorage.VFX must be a Folder");local m=f:FindFirstChild("GPTVFX");${old.missing?'assert(not m,"GPTVFX appeared during installation")':'assert(m and m:IsA("ModuleScript") and m.Source=='+quote(old.source)+',"GPTVFX changed during installation")'};if not m then m=Instance.new("ModuleScript");m.Name="GPTVFX";m.Parent=f end;m.Source=${quote(playerSource)};m:SetAttribute("GPTStudioSourceHash",${quote(hash(playerSource))});return report({status="installed",path="ReplicatedStorage.VFX.GPTVFX",version=1})`;
  return {...await execute(c,studio_id,code),usage:'Client: local VFX=require(game.ReplicatedStorage.VFX.GPTVFX); local h=VFX.Play(template,at); h:setTimeScale(.1); h:stop(). Edit-mode require caches modules: require a temporary clone after source changes. Templates use EmitDelay/EmitCount/EmitDuration and Start/End mesh pairs. Runtime clone/cleanup only; no damage or Lighting changes.'};
 }finally{c.close();}
}
export function captureOptions(input){
 const v={moments:[0,.08,.2,.45,.9,1.5],...input};
 if(typeof v.effect!=='string'||v.effect.length>300||!v.effect.split('.').every(s=>/^[\p{L}\p{N}_ -]+$/u.test(s)))throw new Error('Use an exact dot-separated Model/BasePart path');
 if(!Array.isArray(v.moments)||v.moments.length<2||v.moments.length>8||v.moments.some((n,i)=>!Number.isFinite(n)||n<0||n>30||i>0&&n<=v.moments[i-1]))throw new Error('Use 2-8 strictly ascending effect seconds within 0..30');
 for(const key of ['at','camera_position','look_at_position'])if(v[key]!==undefined&&(!Array.isArray(v[key])||v[key].length!==3||v[key].some(n=>!Number.isFinite(n)||Math.abs(n)>100000)))throw new Error(key+' must have three finite coordinates');
 if(!!v.camera_position!==!!v.look_at_position)throw new Error('Provide both camera_position and look_at_position');
 if(v.camera_position&&v.camera_position.every((x,i)=>x===v.look_at_position[i]))throw new Error('Camera position must differ from target');
 return v;
}
const sessions=new Set();
export async function captureVfx(data,input,deps={}){
 const o=captureOptions(input),key=o.studio_id;
 if(sessions.has(key))throw new Error('A VFX capture is already running in this Studio');
 sessions.add(key);
 let c,started=false;const id=randomUUID(),name='GPTStudioCapture_'+id.replaceAll('-','');
 const folder=path.join(data,'assets',id);let outcome,cleanupError;
 try{
  c=await connect(o.studio_id,deps);await fs.mkdir(folder,{recursive:true});
  const lookup=o.effect.split('.').filter((p,i)=>!(i===0&&p==='game')).map(p=>'template=assert(template:FindFirstChild('+quote(p)+'),"Effect path missing")').join(';');
  const at=o.at?'CFrame.new('+o.at.join(',')+')':'template:GetPivot()';
  // No persistent changes: temporary container owns clone, runtime module and watchdog.
  started=true;
  const initial=await execute(c,key,prefix+`local template=game;${lookup};assert(template:IsA("Model") or template:IsA("BasePart"),"Expected a Model/BasePart");assert(not workspace:FindFirstChild(${quote(name)}),"Capture name collision");local f=Instance.new("Folder");f.Name=${quote(name)};f:SetAttribute("GPTStudioCapture",true);f.Parent=workspace;task.delay(90,function()if f.Parent then f:Destroy()end end);local m=Instance.new("ModuleScript");m.Name="Runtime";m.Source=${quote(playerSource)};m.Parent=f;local runtime=require(m);local loaded=false;local loadError=nil;task.spawn(function()local ok,err=pcall(function()game:GetService("ContentProvider"):PreloadAsync({template})end);loaded=ok;if not ok then loadError=tostring(err)end end);local loadDeadline=os.clock()+8;while not loaded and not loadError and os.clock()<loadDeadline do task.wait()end;local ok,h=pcall(runtime.Play,template,${at},{parent=f,timeScale=0});if not ok then f:Destroy();error(h)end;runtime.preview=h;local camera=workspace.CurrentCamera;runtime.camera=camera;runtime.cameraCFrame=camera and camera.CFrame;runtime.cameraType=camera and camera.CameraType;runtime.cameraFov=camera and camera.FieldOfView;if not loaded then table.insert(h.warnings,"Texture preload was not confirmed: "..tostring(loadError or "8-second timeout"))end;return report({duration=h.duration,warnings=h.warnings,preloaded=loaded})`);
  const frames=[];let hasTrails=false;
  for(let i=0;i<o.moments.length;i++){
   const moment=o.moments[i];
   const step=await execute(c,key,prefix+`local f=assert(workspace:FindFirstChild(${quote(name)}),"Capture expired");local r=require(f.Runtime);local h=r.preview;if not h.finished then h:seekAndHold(${moment})end;local deadline=os.clock()+35;while not h.finished and h.speed>0 and os.clock()<deadline do task.wait()end;assert(h.finished or h.speed==0,"VFX advance timed out");local trails=0;if not h.finished then for _,v in ipairs(h.root:GetDescendants())do if v:IsA("Trail")then trails=trails+1 end end end;return report({time=h.time,finished=h.finished,trails=trails})`);
   if(!step.finished&&Math.abs(step.time-moment)>.002)throw new Error('Player did not reach the requested effect time');
   hasTrails ||= step.trails>0;
   const result=await c.request('tools/call',{name:'screen_capture',arguments:{studio_id:key,capture_id:name+'_'+i,...(o.camera_position?{camera_position:o.camera_position,look_at_position:o.look_at_position}:{})}},25000);
   if(result.isError)throw new Error(textOf(result).slice(0,1500));
   const frame=result.content?.find(b=>b.type==='image'&&['image/png','image/jpeg'].includes(b.mimeType));
   if(!frame||frame.data.length>17*1024*1024)throw new Error('Studio returned no bounded VFX frame');
   const bytes=Buffer.from(frame.data,'base64'),png=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
   if(bytes.length>12*1024*1024||!png&&!(bytes[0]===255&&bytes[1]===216))throw new Error('Invalid VFX screenshot');
   const filename='frame_'+i+(png?'.png':'.jpg');await fs.writeFile(path.join(folder,filename),bytes);
   frames.push({requested:moment,actual:step.time,finished:step.finished,file:filename,mimeType:png?'image/png':'image/jpeg',bytes});
  }
  const cols=Math.min(3,frames.length),rows=Math.ceil(frames.length/cols),w=480,h=300;
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${cols*w}" height="${rows*(h+32)}"><rect width="100%" height="100%" fill="#15171b"/>${frames.map((f,i)=>{const x=i%cols*w,y=Math.floor(i/cols)*(h+32);return `<image x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet" xlink:href="data:${f.mimeType};base64,${f.bytes.toString('base64')}"/><text x="${x+12}" y="${y+h+22}" font-family="sans-serif" font-size="16" fill="#eee">${f.requested.toFixed(2)}s | ${f.finished?'ended':'held'}</text>`;}).join('')}</svg>`;
  const sheet=new Resvg(svg).render().asPng();await fs.writeFile(path.join(folder,'preview.png'),sheet);
  outcome={job_id:id,status:'captured',effect:o.effect,studio_id:key,duration:initial.duration,frames:frames.map(({bytes,...f})=>f),warnings:[...initial.warnings,...(hasTrails?['Native Trail history cannot be frozen exactly; Lifetime is stretched up to the engine limit. Check trails at full speed in a final authorized playtest.']:[])],scope:'Edit preview of a temporary clone. No playtest started. Held frames inspect particles/meshes, not gameplay synchronization or device performance.'};
 }catch(error){outcome={error};}finally{
  if(c&&started){
   try{const result=await execute(c,key,prefix+`local f=workspace:FindFirstChild(${quote(name)});if f and f:GetAttribute("GPTStudioCapture")==true then local ok,r=pcall(require,f.Runtime);if ok then if r.preview then r.preview:stop()end;if r.camera and r.camera.Parent then r.camera.CFrame=r.cameraCFrame;r.camera.CameraType=r.cameraType;r.camera.FieldOfView=r.cameraFov end end;f:Destroy()end;return report({cleaned=workspace:FindFirstChild(${quote(name)})==nil})`);if(!result.cleaned)cleanupError='Capture container remains';}catch(e){cleanupError=e.message;}
  }
  c?.close();sessions.delete(key);
  if(cleanupError)await fs.writeFile(path.join(folder,'cleanup-error.txt'),cleanupError).catch(()=>{});
 }
 if(outcome?.error||cleanupError)throw new Error([outcome?.error?.message,cleanupError&&'VFX capture cleanup failed: '+cleanupError+'. A 90-second Studio watchdog also owns the preview container.'].filter(Boolean).join('\n'));
 outcome.cleaned=true;
 await fs.writeFile(path.join(folder,'capture.json'),JSON.stringify(outcome,null,2));
 await fs.writeFile(path.join(folder,'asset.json'),JSON.stringify({kind:'vfx-capture',label:o.effect}));
 return {report:outcome,content:[{type:'text',text:JSON.stringify(outcome)},{type:'image',mimeType:'image/png',data:(await fs.readFile(path.join(folder,'preview.png'))).toString('base64')}]};
}
