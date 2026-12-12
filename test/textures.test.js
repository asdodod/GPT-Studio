import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { textureOptions } from '../src/textures.js';
import { findBlender } from '../src/runtime.js';
import { uploadFiles, serveImages, extractUploadIds, uploadTextures } from '../src/texture-upload.js';

const root=path.resolve('.data/texture-tests');await fs.mkdir(root,{recursive:true});
// A small real RGBA PNG, with valid chunk CRCs, avoiding any external renderer in unit checks.
function png(){
 const crc32=b=>{let c=0xffffffff;for(const byte of b){c^=byte;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;};
 const chunk=(kind,data)=>{const b=Buffer.concat([Buffer.from(kind),data]),h=Buffer.alloc(4),c=Buffer.alloc(4);h.writeUInt32BE(data.length);c.writeUInt32BE(crc32(b));return Buffer.concat([h,b,c]);};
 const header=Buffer.alloc(13);header.writeUInt32BE(1);header.writeUInt32BE(1,4);header[8]=8;header[9]=6;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(Buffer.from([0,255,255,255,200]))),chunk('IEND',Buffer.alloc(0))]);
}
async function fixture(){const data=await fs.mkdtemp(path.join(root,'job-')),id=randomUUID(),folder=path.join(data,'assets',id);await fs.mkdir(folder,{recursive:true});await fs.writeFile(path.join(folder,'Arc.png'),png());await fs.writeFile(path.join(folder,'Star.png'),Buffer.concat([png(),Buffer.from('distinct')]));return {data,id,folder};}

test('Texture options bound dimensions, seeds, numeric controls and source names',()=>{
 assert.equal(textureOptions().glow,.08);
 for(const value of [{size:2048},{kind:'__proto__'},{seed:NaN},{seed:-1},{name:'../bad'},{name:'a";os.remove()'},{color:'red'},{detail:Infinity},{glow:1},{python:''}])assert.throws(()=>textureOptions(value));
 assert.equal(textureOptions({python:'gpt_texture.draw_texture("X",lambda size: np.zeros((size,size)))'}).size,512);
 assert.throws(()=>textureOptions({python:'from PIL import Image\nprint(1)'}),/Pillow/);
});

test('Windows Blender launcher resolves to its synchronous background worker',async()=>{
 if(process.platform!=='win32')return;
 const folder=await fs.mkdtemp(path.join(root,'blender-'));
 await fs.writeFile(path.join(folder,'blender-launcher.exe'),'fixture');await fs.writeFile(path.join(folder,'blender.exe'),'fixture');
 assert.equal(await findBlender(path.join(folder,'blender-launcher.exe')),path.join(folder,'blender.exe'));
});

test('Upload input accepts only bounded PNGs inside the selected job',async()=>{
 const f=await fixture();assert.equal((await uploadFiles(f.data,f.id,['Arc.png'])).files.length,1);
 for(const names of [[],['../Arc.png'],['Arc.png','Arc.png'],['preview.png'],['Arc.txt']])await assert.rejects(uploadFiles(f.data,f.id,names));
 await fs.writeFile(path.join(f.folder,'Broken.png'),'not PNG');await assert.rejects(uploadFiles(f.data,f.id,['Broken.png']));
 await fs.writeFile(path.join(f.folder,'preview.png'),png());await fs.writeFile(path.join(f.folder,'asset.json'),JSON.stringify({kind:'texture'}));
 await assert.rejects(uploadFiles(f.data,f.id,['preview.png']),/checkerboard/);
 await fs.writeFile(path.join(f.folder,'asset.json'),JSON.stringify({kind:'model'}));
 assert.equal((await uploadFiles(f.data,f.id,['preview.png'])).files.length,1);
});

test('Loopback transfer serves exact selected PNG bytes, hides other paths and closes',async()=>{
 const f=await fixture(),prepared=await uploadFiles(f.data,f.id,['Arc.png']),server=await serveImages(prepared.files);
 try{const r=await fetch(server.urls[0]);assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/png');assert.deepEqual(Buffer.from(await r.arrayBuffer()),png());assert.equal((await fetch(new URL('/Arc.png',server.urls[0]))).status,404);assert.equal((await fetch(server.urls[0],{method:'POST'})).status,404);}finally{await server.close();}
 await assert.rejects(fetch(server.urls[0]));
});

test('Only exact returned source-to-ID mappings count as a successful upload',()=>{
 const urls=['http://127.0.0.1:42/token/Arc.png','http://127.0.0.1:42/token/Star.png'];
 assert.deepEqual(extractUploadIds({content:[{type:'text',text:JSON.stringify({[urls[0]]:'rbxassetid://12345',[urls[1]]:'67890'})}]},urls),['rbxassetid://12345','rbxassetid://67890']);
 assert.deepEqual(extractUploadIds({content:[{type:'text',text:'Uploaded 2 images; example rbxassetid://999'}]},urls),[null,null]);
 assert.deepEqual(extractUploadIds([{imagePath:urls[0],assetId:'123'}],urls),['rbxassetid://123',null]);
});

test('Partial upload stores real successes, retries only failed maps and closes transfers on error',async()=>{
 const f=await fixture();let calls=0,urls=[],closed=0;
 const createClient=()=>({connect:async()=>{},close(){closed++;},async request(method,args){if(method==='tools/list')return {tools:[{name:'upload_image'}]};calls++;urls=args.arguments.imagePaths;for(const url of urls)assert.equal((await fetch(url)).status,200);return {content:[{type:'text',text:JSON.stringify({[urls[0]]:String(100+calls)})}]};}});
 const deps={resolveStudio:async()=>'mock-studio',createClient};
 const first=await uploadTextures(f.data,{job_id:f.id,studio_id:'studio',files:['Arc.png','Star.png']},deps);
 assert.equal(first.status,'partial');assert.equal(first.uploaded[0].assetId,'rbxassetid://101');assert.deepEqual(first.failed,['Star.png']);await assert.rejects(fetch(urls[0]));
 const second=await uploadTextures(f.data,{job_id:f.id,studio_id:'studio',files:['Arc.png','Star.png']},deps);
 assert.equal(second.status,'uploaded');assert.equal(urls.length,1);assert.equal(second.uploaded.find(i=>i.name==='Arc.png').cached,true);
 await uploadTextures(f.data,{job_id:f.id,studio_id:'studio',files:['Arc.png','Star.png']},deps);assert.equal(calls,2);assert.equal(closed,2);
 const failed=await fixture();let failingUrl;
 await assert.rejects(uploadTextures(failed.data,{job_id:failed.id,studio_id:'studio',files:['Arc.png']},{resolveStudio:async()=>'mock',createClient:()=>({connect:async()=>{},close(){closed++;},async request(method,args){if(method==='tools/list')return {tools:[{name:'upload_image'}]};failingUrl=args.arguments.imagePaths[0];throw new Error('Disconnected');}})}),/Disconnected/);
 await assert.rejects(fetch(failingUrl));assert.equal(closed,3);
 const recorded=JSON.parse(await fs.readFile(path.join(failed.folder,'uploads.json'),'utf8'));
 assert.equal(recorded.uncertainAttempts.length,1);assert.equal(recorded.uncertainAttempts[0].files[0].name,'Arc.png');
});
