import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {capture} from './process.js';
import {findBlender} from './runtime.js';
import {keep,size} from './thumb-render.js';
import {studioShot} from './thumb-studio.js';

// A pixel that stays green on both backdrops belongs to the actor.
// Use the opposite pass for each spill-prone channel, including at soft edges.
export async function actorMatte(green,blue){
  const [a,b]=await Promise.all([green,blue].map(bytes=>sharp(bytes).metadata()));
  if(a.width!==b.width||a.height!==b.height||a.width<a.height)throw Error('Use a stable landscape viewport for both Studio passes.');
  const n=a.height;
  const [p,q]=await Promise.all([green,blue].map(bytes=>sharp(bytes)
    .extract({left:Math.floor((a.width-n)/2),top:0,width:n,height:n})
    .toColourspace('srgb').ensureAlpha().raw().toBuffer()));
  let visible=0,edge=0;
  for(let i=0;i<p.length;i+=4){
    const delta=(p[i+1]-q[i+1]+q[i+2]-p[i+2])/510;
    const alpha=Math.min(1,Math.max(0,(.96-delta)/.9));
    if(alpha>.5){
      visible++;
      const x=i/4%n,y=Math.floor(i/4/n);
      if(!x||!y||x===n-1||y===n-1)edge++;
    }
    if(alpha<.03){p.fill(0,i,i+4);continue}
    p[i]=Math.min(255,(p[i]+q[i])*.5/alpha);
    p[i+1]=Math.min(255,q[i+1]/alpha);
    p[i+2]=Math.min(255,p[i+2]/alpha);
    p[i+3]=Math.round(255*alpha);
  }
  if(visible<80||visible>n*n*.9||edge>n*.15)throw Error('Empty, stale or clipped Studio actor pass. Restore the viewport and retry.');
  // Studio compresses the chroma passes. Borrow foreground RGB for the narrow
  // antialias fringe, keeping its original coverage and any translucent details.
  for(let i=0;i<p.length;i+=4){
    if(!p[i+3]||p[i+3]>=224)continue;
    const x=i/4%n,y=Math.floor(i/4/n);
    let nearest=10,source=-1;
    for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
      const j=i+4*(dx+dy*n),d=dx*dx+dy*dy;
      if(d>=nearest||x+dx<0||y+dy<0||x+dx>=n||y+dy>=n||p[j+3]<224)continue;
      nearest=d;source=j;
    }
    if(source>=0)p.copyWithin(i,source,source+3);
  }
  return sharp(p,{raw:{width:n,height:n,channels:4}}).png().toBuffer();
}

// Project the captured alpha through the two cameras, including roll and
// off-axis perspective. Transparent hat/mesh bounds alone overestimate space.
export async function frameAvatar(image,stage,aspect,fit){
  const {data,info:{width,height}}=await sharp(image).extractChannel('alpha').raw().toBuffer({resolveWithObject:true});
  const from=stage.plateInfo.camera,to=stage.camera;
  const ray=(i,j)=>from[3+i]*to[3+j]+from[6+i]*to[6+j]+from[9+i]*to[9+j];
  const [a,b,c,d,e,f,g,h,k]=[0,1,2].flatMap(j=>[0,1,2].map(i=>ray(i,j)));
  const slope=Math.tan(stage.plateInfo.fov*Math.PI/360);
  let l=Infinity,t=Infinity,r=-Infinity,bottom=-Infinity;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    if(data[y*width+x]<128)continue;
    const u=((x+.5)*2/width-1)*slope,v=(1-(y+.5)*2/height)*slope;
    const z=k-g*u-h*v;
    if(z<=0)throw Error('Avatar behind the camera. Aim at the character.');
    const px=(a*u+b*v-c)/z/aspect,py=(f-d*u-e*v)/z;
    l=Math.min(l,px);r=Math.max(r,px);t=Math.min(t,py);bottom=Math.max(bottom,py);
  }
  if(!Number.isFinite(l))throw Error('Missing avatar silhouette');
  if(fit)stage.fov=Math.atan(Math.max(r-l,bottom-t)/1.78)*360/Math.PI;
  const half=Math.tan(stage.fov*Math.PI/360);
  const x=fit?(l+r)/2:0,y=fit?(t+bottom)/2:0;
  if(fit)stage.shift=[aspect*x/(2*half),-y/(2*half)];
  const bounds=[l-x,t-y,r-x,bottom-y].map(v=>Math.round(1000*(.5+v/(2*half)))/1000);
  Object.assign(stage.avatar,{bounds,fov:stage.fov,autoFramed:fit});
}

async function appearancePlate(folder,stage,args){
  if(!stage.avatar&&!stage.parts.some(p=>p.actor))throw Error('Missing actor geometry for appearance reference');
  const image=await actorMatte(stage.actorBytes,stage.actorBlue);
  if(stage.avatar)await frameAvatar(image,stage,args.format==='icon'?1:16/9,args.fov==null&&args.camera==null);
  await fs.writeFile(path.join(folder,'actor.png'),image);
  stage.plateInfo.aspect=1;
  stage.plate=true;
}

// The editor clips by alpha. A grayscale PNG on its own would select the entire frame.
export async function passLayers(dir,folder,width,height){
  // Normalize the trusted root once. Windows TEMP may use an 8.3 alias.
  const rootDir=await fs.realpath(dir);
  const relative=path.relative(dir,folder);
  if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('Invalid render pass path');
  async function read(name){
    const root=path.join(rootDir,relative,name);
    const files=(await fs.readdir(root)).filter(file=>file.endsWith('.png'));
    if(files.length!==1)throw Error('Expected one '+name+' pass');
    const file=path.join(root,files[0]);
    if(await fs.realpath(file)!==file)throw Error('Invalid render pass path');
    const img=sharp(file);
    const meta=await img.metadata();
    if(meta.width!==width||meta.height!==height)throw Error('Misaligned '+name+' pass');
    return img.removeAlpha().greyscale().raw().toBuffer();
  }
  const [ao,mist,mask]=await Promise.all(['AO','Mist','Subject'].map(read));
  if(!mask.some(x=>x>0))throw Error('Empty subject matte. Check the selected visible meshes in gfx_passes.');
  const save=(pixels,channels)=>sharp(pixels,{raw:{width,height,channels}}).png().toBuffer().then(bytes=>keep(dir,bytes));
  const alpha=values=>{
    const rgba=Buffer.alloc(width*height*4,255);
    for(let i=0;i<values.length;i++)rgba[4*i+3]=values[i];
    return save(rgba,4);
  };
  return {ao:await save(ao,1),mist:await save(mist,1),subjectMask:await alpha(mask),
    backgroundMask:await alpha(mask.map(v=>255-v)),mistMask:await alpha(mist.map((v,i)=>Math.round(v*(255-mask[i])/255)))};
}

export async function renderThumbnail(dir,data,args){
  const {python='',sceneId,quality='draft'}=args;
  let format=args.format??'roblox';
  if(!['draft','final'].includes(quality)||!['roblox','icon','youtube'].includes(format))throw Error('Invalid render format or quality');
  if(args.avatar){
    if(args.effect!=null&&!['clock','rift'].includes(args.effect))throw Error('Unknown avatar effect');
    if(args.palette!=null&&(!Array.isArray(args.palette)||args.palette.length!==2||!args.palette.every(c=>typeof c==='string'&&/^#[a-f0-9]{6}$/i.test(c))))
      throw Error('Choose two #RRGGBB avatar light colors');
    if(sceneId||[args.target,args.username,args.userId].filter(v=>v!=null).length>1||args.target==='')
      throw Error('For a new avatar use automatic selection or one target, username or userId');
    if(args.action!=null&&!['keep','portrait','run','leap'].includes(args.action))throw Error('Unknown avatar action');
    if(args.pose!=null&&(!args.pose||typeof args.pose!=='object'||Array.isArray(args.pose)||
      Object.keys(args.pose).length>40||Object.values(args.pose).some(v=>!Array.isArray(v)||v.length!==3||!v.every(n=>Number.isFinite(n)&&Math.abs(n)<=360))))
      throw Error('Avatar pose needs up to 40 joints with XYZ degree triples');
    if(args.appearance!=null)throw Error('Use target alone to choose the avatar. appearance is for stages.');
  }else{
    if(args.pose||args.username||args.userId||args.palette||args.action||args.effect)throw Error('Set avatar true for an isolated Studio avatar');
    if(typeof python!=='string'||(!sceneId&&!python.trim()&&!args.target))throw Error('Provide a Studio stage, bpy scene code or a previous sceneId');
    if((args.target||args.studio_id)&&(!args.studio_id||!args.target||sceneId))throw Error('Use studio_id and target together for a new transfer, or sceneId to revise a render');
  }
  if(typeof python!=='string'||python.length>200000)throw Error('Expected up to 200000 characters of Python');
  if(args.bloom!=null&&(!Number.isFinite(args.bloom)||args.bloom<0||args.bloom>1))throw Error('Use bloom 0..1');
  if(sceneId!=null&&!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(String(sceneId)))throw Error('Invalid sceneId');
  const root=path.resolve(sceneId?await fs.realpath(dir):dir,'renders');
  let base;
  if(sceneId){
    base=path.join(root,sceneId,'scene.blend');
    if(await fs.realpath(base)!==base)throw Error('Unexpected render path');
    const previous=JSON.parse(await fs.readFile(path.join(root,sceneId,'review.json'),'utf8'));
    if(args.format==null&&['roblox','icon','youtube'].includes(previous.format))format=previous.format;
    if(previous.transfer?.missing&&quality==='final'&&!args.reviewedMissing)throw Error('Review missing visuals from draft first. '+JSON.stringify(previous.transfer.examples));
  }
  const settings=await fs.readFile(path.join(data,'settings.json'),'utf8').then(JSON.parse).catch(()=>({}));
  const blender=await findBlender(settings.blenderPath);
  if(!blender)throw Error('Blender unavailable. Choose its executable in Settings to render this GFX.');
  const defaults=args.effect?{roll:6,...(!args.pose?{action:'leap'}:{})}:{};
  const stage=args.target||args.avatar?await studioShot({...defaults,...args,mode:'transfer'}):null;
  if(stage?.missing&&quality==='final'&&!args.reviewedMissing)throw Error('Review or replace missing visuals before final render. '+JSON.stringify(stage.examples));
  const id=randomUUID(),folder=path.join(root,id);
  await fs.mkdir(folder,{recursive:true});
  const [width,height]=quality==='final'?size(format):format==='icon'?[320,320]:[768,432];
  if(stage?.actorBytes){
    try{await appearancePlate(folder,stage,args)}
    catch(error){if(stage.avatar)throw error;stage.plateError=error.message.slice(0,180)}
    finally{delete stage.actorBytes; delete stage.actorBlue}
  }
  const script=path.join(folder,'render.py');
  const wrapper=await fs.readFile(new URL('./thumb-blender.py',import.meta.url),'utf8');
  await fs.writeFile(script,wrapper);
  await fs.writeFile(path.join(folder,'transfer.py'),await fs.readFile(new URL('./thumb-transfer.py',import.meta.url)));
  if(args.effect)await fs.writeFile(path.join(folder,'action.py'),await fs.readFile(new URL('./thumb-action.py',import.meta.url)));
  await fs.writeFile(path.join(folder,'input.json'),JSON.stringify({stage,bloom:args.bloom,
    portraitLight:args.avatar&&(!python.trim()||!!args.palette),palette:args.palette,effect:args.effect}));
  await fs.writeFile(path.join(folder,'art.py'),python);
  const output=await capture(blender,['--background','--factory-startup','--disable-autoexec',...(base?[base]:[]),
    '--python-exit-code','1','--python',script,'--',String(width),String(height),quality,base?'resume':'new'],
    {cwd:folder,timeout:300000,limit:4*1024*1024});
  if(output.code!==0)throw Error('Blender render failed. '+(output.stdout+'\n'+output.stderr).trim().slice(-1800));
  const report=JSON.parse(await fs.readFile(path.join(folder,'review.json'),'utf8'));
  report.format=format;
  await fs.writeFile(path.join(folder,'review.json'),JSON.stringify(report));
  const image=sharp(path.join(folder,'render.png'));
  const meta=await image.metadata();
  if(meta.width!==width||meta.height!==height||meta.format!=='png')throw Error('Unexpected Blender output');
  const proof=await image.clone().resize(format==='icon'?128:320).png().toBuffer();
  await fs.writeFile(path.join(folder,'feed.png'),proof);
  const stats=await sharp(await sharp(proof).flatten().greyscale().png().toBuffer()).stats();
  const tone=stats.channels[0];
  if(tone.stdev<1)throw Error('Blank Blender render. Check the camera, visibility and light.');
  const warnings=[];
  if(report.ballClusters?.length)warnings.push('Inspect repeated sphere seams in review.ballClusters. For continuous bodies, refine each selected group with sculpt_blockout or authored geometry. Preserve intentional separate shapes.');
  if(report.transfer?.plateError)warnings.push('Studio appearance pass unavailable. '+report.transfer.plateError);
  if(report.transfer?.fixedView)warnings.push('The actor uses a camera-locked Studio image. Transfer again to change angles.'+
    (report.transfer.avatar?' Body geometry is only for shadows. Repose in Studio.':''));
  if(report.transfer?.missing)warnings.push('Review missing visuals before final. '+JSON.stringify(report.transfer.examples));
  if(tone.stdev<24)warnings.push('Low value contrast at feed size. Check silhouette separation.');
  if(tone.mean>218||tone.mean<30)warnings.push('Check lost highlight or shadow detail at feed size.');
  const source=await keep(dir,await fs.readFile(path.join(folder,'render.png')));
  const passes=report.passes?await passLayers(dir,folder,width,height):undefined;
  return {sceneId:id,source,format,quality,width,height,review:report,warnings,proof,passes,
    preview:await image.resize({width:960,withoutEnlargement:true}).png().toBuffer()};
}
