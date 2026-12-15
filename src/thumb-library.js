import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createCanvas, ImageData, loadImage, GlobalFonts } from '@napi-rs/canvas';
import sharp from 'sharp';
import psd from 'ag-psd';
import { atomicJson } from './runtime.js';
psd.initializeCanvas(createCanvas,(w,h)=>new ImageData(w,h));
sharp.cache(false);
export const digest=s=>createHash('sha256').update(s).digest('hex').slice(0,20);
export async function json(file,def){
  try{return JSON.parse(await fs.readFile(file,'utf8'))}catch(e){if(e.code==='ENOENT')return def;throw e}
}
const rules={
 'Skies':/sky|skies|cloud|неб|облак/iu,'Arrows':/arrow|стрел/iu,
 'Speed lines':/speed|скорост|линии|streak/iu,'Explosions':/explos|взрыв|fire|огонь/iu,
 'Particles':/particl|частиц|spark|партик|искр|снег/iu,
 'Light effects':/свет|блик|луч|glow|flare|light|сияни/iu,
 'Characters':/avatar|персонаж|аватар|portrait|скин|character|pose/iu,
 'Textures':/текстур|texture|pattern|grunge/iu,'Backgrounds':/background|фон|fons|forest/iu
};
const reverse=name=>new Map([...new TextDecoder(name).decode(Uint8Array.from({length:256},(_,i)=>i))].map((c,i)=>[c,i]));
const win=reverse('windows-1252'),dos=reverse('ibm866');
export function cleanName(s){
  try{
    const bytes=Buffer.from([...s].map(c=>(/╨|╤/.test(s)?dos:win).get(c)??c.charCodeAt(0)));
    if(/╨|╤/.test(s))return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    if(/[^\x00-\x7f]/.test(s)&&!/[а-яё]/iu.test(s)){
      const result=new TextDecoder('ibm866').decode(bytes);
      if(/[а-яё]{2}/iu.test(result))return result;
    }
  }catch{}
  return s;
}
const colors=['red','orange','yellow','green','cyan','blue','violet','pink'];
function describe(data){
  let buckets={},alpha=false;
  for(let i=0;i<data.length;i+=4){
    const [r,g,b,a]=data.subarray(i,i+4);
    if(a<245)alpha=true;
    if(a<40)continue;
    const hi=Math.max(r,g,b),d=hi-Math.min(r,g,b);
    const hue=60*((hi===r?(g-b)/d:hi===g?2+(b-r)/d:4+(r-g)/d)+6)%360;
    const k=hi<42?'black':d<26?hi>210?'white':'gray':colors[[18,46,72,163,202,251,291,345,361].findIndex(t=>hue<t)%8];
    buckets[k]=(buckets[k]||0)+1;
  }
  return {alpha,colors:Object.keys(buckets).sort((a,b)=>buckets[b]-buckets[a]).slice(0,3)};
}
export async function readGraphic(file){
  if((await fs.stat(file)).size>160*1024**2)throw Error('Image exceeds 160 MiB');
  const bytes=await fs.readFile(file);
  if(/\.psd$/i.test(file)){
    const meta=psd.readPsd(bytes,{skipCompositeImageData:true,skipLayerImageData:true,skipThumbnail:true});
    if(meta.width*meta.height>24000000)throw Error('PSD too large');
    return psd.readPsd(bytes,{skipLayerImageData:true,skipThumbnail:true}).canvas.toBuffer('image/png');
  }
  const image=sharp(bytes,{limitInputPixels:40000000});
  const {format}=await image.metadata();
  if(!['png','jpeg','webp'].includes(format))throw Error('Unsupported image');
  return image.rotate().resize(4096,4096,{fit:'inside',withoutEnlargement:true}).png().toBuffer();
}
export const registry=data=>path.join(data,'gfx','index.json');
const cache=(data,id)=>path.join(data,'gfx','thumbs',id+'.png');
export async function indexFolders(data,folders){
  const db=await json(registry(data),{folders:[],items:[]});
  const old=new Map(db.items.map(x=>[x.id,x])),items=[],seen=new Set(),roots=new Set(db.folders);
  let skipped=0;
  await fs.mkdir(path.dirname(cache(data,'x')),{recursive:true});
  for(const dir of folders)roots.add(await fs.realpath(dir));
  async function scan(dir){
    if(seen.has(dir))return;
    seen.add(dir);
    for(const entry of await fs.readdir(dir,{withFileTypes:true}).catch(()=>[])){
      if(entry.isSymbolicLink()||entry.name.startsWith('.')||entry.name==='node_modules')continue;
      const file=path.join(dir,entry.name);
      if(entry.isDirectory()){await scan(file);continue}
      if(!entry.isFile()||!/\.(png|jpe?g|webp|psd|otf|ttf)$/i.test(file))continue;
      try{
        const st=await fs.stat(file),id=digest(JSON.stringify([file,st.size,st.mtimeMs]));
        if(old.has(id)&&await fs.stat(cache(data,id)).catch(()=>null)){items.push(old.get(id));continue}
        const name=cleanName(entry.name),label=name+' '+cleanName(path.basename(dir));
        const font=/\.[ot]tf$/i.test(name);
        let category=font?'Fonts':/\.psd$/i.test(name)?'Photoshop templates':Object.keys(rules).find(k=>rules[k].test(label));
        let input;
        if(font){
          if(!GlobalFonts.registerFromPath(file,id))throw Error('Unreadable font');
          const canvas=createCanvas(180,100),c=canvas.getContext('2d');
          c.fillStyle='#eee';c.font='44px "'+id+'"';c.fillText('Aa Бб',5,65);
          input=canvas.toBuffer('image/png');
        }else input=/\.psd$/i.test(name)?await readGraphic(file):file;
        const pic=sharp(input,{limitInputPixels:40000000});
        const {width,height,format}=await pic.metadata();
        if(!['png','jpeg','webp'].includes(format))throw Error('Unsupported image');
        const features=describe(await pic.clone().resize(40,40,{fit:'fill'}).ensureAlpha().toColourspace('srgb').raw().toBuffer());
        category||=features.alpha?'Objects':width>height*1.25?'Backgrounds':'Textures';
        await pic.rotate().resize(180,120,{fit:'inside'}).png().toFile(cache(data,id));
        items.push({id,file,name,category,width,height,...features,tags:[]});
      }catch{skipped++}
    }
  }
  for(const root of roots)await scan(root);
  await atomicJson(registry(data),{folders:[...roots],items});
  return {count:items.length,skipped,folders:[...roots].map(x=>path.basename(x)),categories:items.reduce((m,i)=>(m[i.category]=(m[i.category]||0)+1,m),{})};
}
export async function library(data,a={}){
  const db=await json(registry(data),{folders:[],items:[]});
  if(a.tagId){
    const it=db.items.find(x=>x.id===a.tagId);
    if(!it||!Array.isArray(a.tags))throw Error('Select an asset and tags');
    it.tags=a.tags.slice(0,16).map(x=>String(x).slice(0,60));
    await atomicJson(registry(data),db);
  }
  const q=String(a.query||'').toLowerCase().split(/\s+/);
  const found=db.items.filter(i=>(!a.category||a.category===i.category)&&(!a.color||i.colors.includes(a.color))&&(a.alpha==null||i.alpha===a.alpha)&&i.width>=(a.minWidth||0)&&i.height>=(a.minHeight||0)&&q.every(w=>[i.name,i.category,...i.tags,...i.colors].join(' ').toLowerCase().includes(w)));
  const start=Math.max(0,Number(a.offset)||0),items=[];
  const subset=found.slice(start,start+16);
  const sheet=createCanvas(720,Math.max(1,Math.ceil(subset.length/4))*148),g=sheet.getContext('2d');
  g.fillStyle='#27282b';g.fillRect(0,0,sheet.width,sheet.height);
  for(const [n,{file,...it}] of subset.entries()){
    const buf=await fs.readFile(cache(data,it.id)),img=await loadImage(buf);
    const x=(n%4)*180,y=Math.floor(n/4)*148;
    g.drawImage(img,x+90-img.width/2,y+60-img.height/2);g.fillStyle='#fff';g.font='14px Arial';g.fillText(String(n+1),x+9,y+139);
    items.push({...it,number:n+1,thumb:buf.toString('base64')});
  }
  return {items,total:found.length,folders:db.folders.map(x=>path.basename(x)),sheet:items.length?sheet.toBuffer('image/png'):null};
}
export async function resolveAsset(data,id){
  const {items}=await json(registry(data),{items:[]});
  const asset=items.find(x=>x.id===id);
  if(!asset)throw Error('Unknown library ID');
  const file=await fs.realpath(asset.file),s=await fs.stat(file);
  if(file!==asset.file||digest(JSON.stringify([file,s.size,s.mtimeMs]))!==id)throw Error('Asset changed. Refresh library.');
  return asset;
}
