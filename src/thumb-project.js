import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { GlobalFonts } from '@napi-rs/canvas';
import { atomicJson,contained } from './runtime.js';
import { library,json,resolveAsset,readGraphic,digest } from './thumb-library.js';
import { render,size,keep,media } from './thumb-render.js';
import { renderThumbnail } from './thumb-blender.js';
import { studioShot } from './thumb-studio.js';

const initial=()=>({format:'roblox',title:'',layers:[],references:[]});
const encode=b=>b?.toString('base64');
export const directory=cwd=>path.join(cwd,'thumbnail');
const png=bytes=>({type:'image',mimeType:'image/png',data:encode(bytes)});
const info=value=>({type:'text',text:JSON.stringify(value)});
async function chatCard(dir,preview,format,exportFile,blend){
  const id=exportFile?path.basename(exportFile,'.png'):format+'-'+(blend?.sceneId.replaceAll('-','').slice(0,20)||digest(preview));
  const folder=path.join(dir,'chat');
  await fs.mkdir(folder,{recursive:true});
  await fs.writeFile(path.join(folder,id+'.png'),preview);
  return {type:'gfx',id,format,exported:!!exportFile,...blend};
}
async function renderOrigin(dir,layers){
  for(const l of layers){
    if(l.hidden||l.opacity===0||!l.source)continue;
    const ref=await json(media(dir,l.source)+'.json',null);
    if(ref?.sceneId)return ref;
  }
}
export async function source(dir,file){
  return keep(dir,await readGraphic(file));
}
async function attachment(cwd,name){
  const root=await fs.realpath(path.join(cwd,'attachments'));
  if(path.relative(await fs.realpath(cwd),root)!=='attachments')throw Error('Unexpected attachments location');
  const file=await fs.realpath(contained(root,name.replace(/^attachments[\\/]/,'')));
  return contained(root,path.relative(root,file));
}
export async function captureLayer(cwd,a){
  const r=await studioShot(a);
  if(!r.bytes)return r;
  const jpeg=sharp(r.bytes),stats=await jpeg.stats();
  if(stats.channels.slice(0,3).every(c=>c.stdev<10))throw Error('Blank Studio capture. Restore the viewport and retry.');
  const bytes=await jpeg.png().toBuffer(),source=await keep(directory(cwd),bytes);
  return {source,key:r.key?'#'+r.key:null,view:r.view,landmarks:r.landmarks,preview:await sharp(bytes).resize(800).png().toBuffer()};
}
async function patchLayer(data,cwd,dir,l){
  if(!/^[\w-]{1,80}$/.test(l.id||''))throw Error('Use a stable layer id');
  if(l.assetId||l.fontId||l.maskId){
    for(const [id,field] of [[l.assetId,'source'],[l.fontId,'fontSource'],[l.maskId,'maskSource']]){
      if(!id)continue;
      const asset=await resolveAsset(data,id);
      if((asset.category==='Fonts')!==(field==='fontSource'))throw Error('Select the right asset type');
      l[field]=field==='fontSource'?await keep(dir,await fs.readFile(asset.file)):await source(dir,asset.file);
    }
  }
  if(l.attachment)l.source=await source(dir,await attachment(cwd,l.attachment));
  if(l.source)l.type='image';
  for(const key of ['attachment','assetId','maskId','fontId'])delete l[key];
}
export async function project(data,cwd,a={},ui=false){
  const dir=directory(cwd),file=path.join(dir,'project.json');
  await fs.mkdir(dir,{recursive:true});
  const lock=path.join(dir,'writing.lock');
  if(Date.now()-(await fs.stat(lock).catch(()=>({mtimeMs:Date.now()}))).mtimeMs>180000)await fs.unlink(lock).catch(()=>{});
  const fd=await fs.open(lock,'wx').catch(()=>{throw Error('Designer busy. Try again.')});
  try{
    const db=await json(file,{history:[initial()],at:0,versions:{},revision:0});
    if(a.revision!=null&&a.revision!==db.revision)throw Error('Project changed. Refresh the canvas.');
    const action=a.action||'edit';
    if(!['edit','undo','redo','restore','save','load','compare','inspect','export','history'].includes(action))throw Error('Unknown edit');
    if(action==='undo')db.at=Math.max(0,db.at-1);
    if(action==='redo')db.at=Math.min(db.history.length-1,db.at+1);
    if(action==='restore'&&db.history[a.index])db.at=a.index;
    const slot=a.slot==='B'?'B':'A';
    if(action==='load'&&!db.versions[slot])throw Error('Save this variant first');
    const doc=structuredClone(action==='load'?db.versions[slot]:db.history[db.at]);
    if(action==='save')db.versions[slot]=doc;
    if(action==='edit'){
      if(a.format&&['icon','roblox','youtube'].includes(a.format)&&a.format!==doc.format){
        const [w,h]=size(doc.format),[W,H]=size(a.format);
        for(const l of doc.layers){
          if(Number.isFinite(l.x))l.x*=W/w;
          if(Number.isFinite(l.y))l.y*=H/h;
          for(const k of ['size','width','height','outline'])if(Number.isFinite(l[k]))l[k]*=H/h;
        }
        doc.format=a.format;
      }
      if(typeof a.title==='string')doc.title=a.title.slice(0,150);
      if(a.references)doc.references=a.references.slice(0,8);
      doc.layers=doc.layers.filter(l=>!a.remove?.includes(l.id));
      for(const l of a.layers||[]){
        await patchLayer(data,cwd,dir,l);
        const index=doc.layers.findIndex(x=>x.id===l.id);
        if(index<0)doc.layers.push(l);else doc.layers[index]={...doc.layers[index],...l};
      }
      if(a.order){
        if(a.order.length!==doc.layers.length||new Set(a.order).size!==doc.layers.length||!doc.layers.every(l=>a.order.includes(l.id)))throw Error('Provide all layer IDs in order');
        doc.layers.sort((a1,b)=>a.order.indexOf(a1.id)-a.order.indexOf(b.id));
      }
    }
    if(doc.layers.length>48||JSON.stringify(doc).length>150000)throw Error('Project exceeds 48 layers or 150 KB of settings');
    const refs=await Promise.all(doc.references.map(async id=>sharp(await fs.readFile(media(dir,id))).resize({width:ui?128:540,withoutEnlargement:true}).png().toBuffer()));
    if(JSON.stringify(doc)!==JSON.stringify(db.history[db.at])){
      db.history=db.history.slice(0,db.at+1).concat(doc).slice(-35);db.at=db.history.length-1;
    }
    const exportPsd=action==='export'&&a.output!=='png';
    const r=await render(dir,doc,exportPsd,ui);
    const {width,height,warnings,boxes}=r;
    const files=[];
    if(action==='export'){
      if(!doc.layers.some(l=>!l.hidden&&l.opacity!==0))throw Error('Nothing visible to export');
      const base=path.join(dir,'exports',doc.format+'-'+Date.now());
      await fs.mkdir(path.dirname(base),{recursive:true});
      for(const [ext,b] of [['png',r.png],['psd',r.layered]])if(b){await fs.writeFile(base+'.'+ext,b);files.push(base+'.'+ext)}
    }
    const variants=[];
    if(action==='compare')for(const k of ['A','B']){
      if(!db.versions[k])throw Error('Save both A and B first');
      variants.push((await render(dir,db.versions[k])).feed);
    }
    if(!['inspect','compare','history','export'].includes(action))db.revision++;
    await fs.writeFile(path.join(dir,'current.png'),r.png);
    await fs.writeFile(path.join(dir,'feed.png'),r.feed);
    await atomicJson(file,db);
    const card=!ui&&doc.layers.some(l=>!l.hidden&&l.opacity!==0)&&['edit','undo','redo','load','restore','export'].includes(action)
      ?await chatCard(dir,r.preview,doc.format,files[0],await renderOrigin(dir,doc.layers)):undefined;
    const report={card,...doc,width,height,warnings,boxes,files,revision:db.revision,index:db.at,history:db.history.map(d=>({title:d.title,count:d.layers.length})),variants:Object.keys(db.versions)};
    if(ui)return {...report,planes:r.planes,preview:encode(r.preview),feed:encode(r.feed),compare:variants.map(encode),refs:refs.map(encode),fonts:GlobalFonts.families.map(x=>x.family)};
    return {content:[info(report),...(a.textOnly?[]:[png(r.png),png(r.feed),...variants.map(png),...(action==='inspect'?refs.map(png):[])])]};
  }finally{await fd.close();await fs.unlink(lock)}
}

const str={type:'string'},num={type:'number'},bool={type:'boolean'},list={type:'array',items:str};
const schema=(name,description,properties)=>({name,description,inputSchema:{type:'object',properties,additionalProperties:false}});
export const thumbTools=[
 schema('thumbnail_library','Search local art by category, tags, color, transparency and size. Returns a numbered sheet of up to 16 assets. Use tagId + tags to record visual descriptions.',{query:str,category:str,color:str,alpha:bool,minWidth:num,minHeight:num,offset:num,tagId:str,tags:list,textOnly:bool}),
 schema('thumbnail_blender','For real avatar art use avatar true. Auto-selects the selected or sole avatar in a single Edit Studio and auto-frames its silhouette. Optional studio_id, target Workspace.Avatar or username/userId with rig R6/R15. action portrait/run/leap/keep or custom pose (joint names to parent XYZ degrees), optional camera/look relative to avatar pivot facing -Z. Automatic portrait lighting without Python. Optional effect clock (broken timepiece) or rift (energy portal) creates an action scene with a leap. Optional palette of two #RRGGBB colors. gfx_rim(leftRGB,rightRGB,strength,width) lights captured edges. Uses a temporary copy, a fixed Studio appearance and shadow proxies. Otherwise set studio_id and target Workspace.Stage to transfer static posed geometry from Edit to Cycles. Optional Roblox camera/look XYZ, roll in degrees (-45..45) and vertical fov, bloom 0..1, bpy Python after transfer for modeling, materials and lights. Inspect review.ballClusters. Python helpers blockout_groups() and sculpt_blockout(objects, resolution=120, smooth=16) create optional sculpt bases. Call gfx_passes(meshes,start,depth) in Python for AO, Mist and Cryptomatte. Returns passes.ao and passes.mist as layer source IDs, passes.subjectMask, backgroundMask, mistMask as maskSource IDs, plus source, sceneId, transfer omissions, overlaps and feed proof. Reuse sceneId alone with incremental Python or quality final. Only set reviewedMissing after resolving omissions. Python alone starts empty with bpy and OUTPUT_DIR. Finish with thumbnail_edit cover layer and export.',{avatar:bool,effect:{type:'string',enum:['clock','rift']},palette:list,action:{type:'string',enum:['keep','portrait','run','leap']},username:str,userId:num,rig:{type:'string',enum:['R6','R15']},pose:{type:'object'},studio_id:str,target:str,camera:{type:'array',items:num},look:{type:'array',items:num},roll:num,fov:num,bloom:num,reviewedMissing:bool,python:str,sceneId:str,quality:{type:'string',enum:['draft','final']},format:{type:'string',enum:['roblox','icon','youtube']},textOnly:bool}),
 schema('thumbnail_studio','Omit studio_id to discover places. After staging GFX, mode scene with stage Workspace.Model automatically transfers the finished set and camera to Blender and renders a Cycles draft. Use thumbnail_blender with returned sceneId for lighting revisions and final. Omit stage for a Studio scouting screenshot only. Optional camera and look are world XYZ. Set roll in degrees (-45..45) before capture. One humanoid with missing visuals gets an automatic camera-locked Studio layer. Use appearance Workspace.Stage.Actor for a specific actor or off to disable. Cutout uses chroma.',{studio_id:str,mode:{type:'string',enum:['scene','cutout']},stage:str,appearance:str,format:str,bloom:num,camera:{type:'array',items:num},look:{type:'array',items:num},roll:num,anchor:{type:'array',items:num},facing:num,username:str,userId:num,target:str,rig:str,pose:{type:'object'},props:{type:'array',items:{type:'object'}},yaw:num,pitch:num,fov:num,key:str,brightness:num,exposure:num,density:num,distance:num,textOnly:bool}),
 schema('thumbnail_edit','Inspect or edit this chat’s layered Roblox GFX. Actions edit, inspect, undo, redo, history, restore(index), save/load(slot A/B), compare, export. Layers are partial updates by id, bottom first. Image uses assetId, attachment or source. Optional maskSource clips by alpha. Use tint #RRGGBB on a transparent mask source for colored haze. Returns full PNG and feed proof.',{action:str,format:str,title:str,layers:{type:'array',items:{type:'object'}},references:list,remove:list,order:list,slot:str,index:num,textOnly:bool,revision:num})
];
export async function thumbnailCall(name,a,data,cwd){
  if(!cwd)throw Error('Missing workspace');
  if(name==='thumbnail_library'){
    const {items,sheet,folders,...summary}=await library(data,a);
    return {content:[info({...summary,items:items.map(({thumb,...it})=>it)}),...(!a.textOnly&&sheet?[png(sheet)]:[])]};
  }
  if(name==='thumbnail_studio'&&a.stage){
    if(a.mode!=='scene'||a.target||a.userId||a.username||a.props?.length)throw Error('Use mode scene and a completed Workspace stage for handoff');
    return thumbnailCall('thumbnail_blender',{...a,target:a.stage,quality:'draft'},data,cwd);
  }
  if(name==='thumbnail_blender'){
    const dir=directory(cwd);
    const {preview,proof,...record}=await renderThumbnail(dir,data,a);
    const blend={sceneId:record.sceneId,missing:record.review.transfer?.missing||0,quality:record.quality,...(record.review.transfer?.fixedView?{plate:true}:{})};
    await atomicJson(media(dir,record.source)+'.json',blend);
    const card=await chatCard(dir,preview,record.format,undefined,blend);
    return {content:[info({card,...record}),...(a.textOnly?[]:[png(preview),png(proof)])]};
  }
  if(name==='thumbnail_studio'){
    const {preview,...record}=await captureLayer(cwd,a);
    const card=preview&&!record.key?await chatCard(directory(cwd),preview,'scene'):undefined;
    return {content:[info({card,...record}),...(!a.textOnly&&preview?[png(preview)]:[])]};
  }
  return project(data,cwd,a);
}
