import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { McpClient } from './mcp-client.js';
import { findStudioMcp, atomicJson } from './runtime.js';

const pngSignature=Buffer.from([137,80,78,71,13,10,26,10]);
export async function uploadFiles(data,jobId,names) {
  if(typeof jobId!=='string'||!/^[0-9a-f-]{36}$/.test(jobId))throw new Error('Invalid asset job ID');
  if(!Array.isArray(names)||!names.length||names.length>8||new Set(names).size!==names.length)throw new Error('Choose 1-8 distinct PNG filenames');
  const root=await fs.realpath(path.join(data,'assets'));
  const folder=await fs.realpath(path.join(root,jobId));
  if(path.dirname(folder)!==root)throw new Error('Asset folder is outside app data');
  const metadata=await fs.readFile(path.join(folder,'asset.json'),'utf8').then(JSON.parse).catch(()=>({}));
  const files=[];
  for(const name of names){
    if(typeof name!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}\.png$/.test(name))throw new Error('Use generated PNG filenames, not paths');
    if(name==='preview.png'&&!['svg','icon','character','model','animation'].includes(metadata.kind))throw new Error('Upload the source texture map, not its checkerboard preview.png');
    const file=await fs.realpath(path.join(folder,name));
    if(path.dirname(file)!==folder)throw new Error('Texture file is outside its asset folder');
    const stat=await fs.stat(file);
    if(!stat.isFile()||stat.size<33||stat.size>12*1024*1024)throw new Error('Use a PNG under 12 MB');
    const bytes=await fs.readFile(file);
    if(!bytes.subarray(0,8).equals(pngSignature)||bytes.readUInt32BE(16)>2048||bytes.readUInt32BE(20)>2048)throw new Error('Invalid or oversized PNG');
    files.push({name,file,bytes,sha256:createHash('sha256').update(bytes).digest('hex')});
  }
  return {folder,files};
}

// Only named in-memory PNGs are served, on loopback with per-call random paths.
// No directory listing, filesystem route, cloud host, permanent service or credentials.
export async function serveImages(files) {
  const token=randomBytes(24).toString('hex'), routes=new Map();
  for(const file of files)routes.set('/'+token+'/'+file.name,file.bytes);
  const server=http.createServer((req,res)=>{
    const bytes=routes.get(req.url);
    if(!bytes||!['GET','HEAD'].includes(req.method)){res.writeHead(404);res.end();return;}
    res.writeHead(200,{'Content-Type':'image/png','Content-Length':bytes.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    res.end(req.method==='HEAD'?undefined:bytes);
  });
  server.requestTimeout=10000;server.headersTimeout=10000;
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const port=server.address().port;
  let closed=false;
  const close=()=>new Promise(resolve=>{if(closed){resolve();return;}closed=true;clearTimeout(timer);server.close(resolve);server.closeAllConnections();});
  const timer=setTimeout(()=>{void close();},90000);timer.unref();
  return {urls:files.map(f=>`http://127.0.0.1:${port}/${token}/${f.name}`),close};
}

export function extractUploadIds(result,urls) {
  const found=new Map();
  const id=value=>{if(typeof value==='number')value=Number.isSafeInteger(value)?String(value):'';if(typeof value!=='string')return null;const m=value.match(/^(?:rbxassetid:\/\/)?([1-9][0-9]{0,15})$/);return m&&BigInt(m[1])<=BigInt(Number.MAX_SAFE_INTEGER)?'rbxassetid://'+m[1]:null;};
  function walk(value){
    if(typeof value==='string'){try{walk(JSON.parse(value));}catch{}return;}
    if(!value||typeof value!=='object')return;
    for(const url of urls){const asset=id(value[url]);if(asset)found.set(url,asset);}
    const source=value.imagePath||value.image_path||value.url||value.path;
    if(urls.includes(source)){const asset=id(value.assetId||value.asset_id);if(asset)found.set(source,asset);}
    for(const v of Object.values(value))if(v&&typeof v==='object'||typeof v==='string'&&/^[{[]/.test(v))walk(v);
  }
  walk(result);return urls.map(url=>found.get(url)||null);
}

const activeUploads=new Set();
export async function uploadTextures(data,{job_id,files,studio_id},{resolveStudio=findStudioMcp,createClient=exe=>new McpClient(exe)}={}){
  if(typeof studio_id!=='string'||!studio_id.trim()||studio_id.length>200)throw new Error('Select an actual Studio ID using list_roblox_studios');
  const key=path.resolve(data)+'|'+job_id;
  if(activeUploads.has(key))throw new Error('An upload for this asset is already running');
  activeUploads.add(key);let client,server;
  try{
    const prepared=await uploadFiles(data,job_id,files),registry=path.join(prepared.folder,'uploads.json');
    const previous=await fs.readFile(registry,'utf8').then(JSON.parse).catch(()=>({version:1,uploads:[]}));
    if(!Array.isArray(previous.uploads))throw new Error('Invalid upload registry');
    const output=[],pending=[];
    for(const file of prepared.files){const old=previous.uploads.find(i=>i.studioId===studio_id&&i.sha256===file.sha256&&/^rbxassetid:\/\/[1-9][0-9]*$/.test(i.assetId));if(old)output.push({...old,name:file.name,cached:true});else pending.push(file);}
    if(pending.length){
      const exe=await resolveStudio();if(!exe)throw new Error('Official Roblox Studio MCP was not found');
      client=createClient(exe);await client.connect();
      const catalog=await client.request('tools/list');
      if(!catalog.tools?.some(t=>t.name==='upload_image'))throw new Error('This Studio MCP does not expose upload_image. Update Studio or upload the PNGs through Asset Manager.');
      server=await serveImages(pending);
      let result;
      try{result=await client.request('tools/call',{name:'upload_image',arguments:{imagePaths:server.urls,studio_id}},60000);}
      catch(error){
        previous.uncertainAttempts=Array.isArray(previous.uncertainAttempts)?previous.uncertainAttempts:[];
        previous.uncertainAttempts.push({studioId:studio_id,at:new Date().toISOString(),files:pending.map(f=>({name:f.name,sha256:f.sha256})),error:error.message});
        await atomicJson(registry,previous);
        throw new Error('Studio upload outcome is unknown: '+error.message+'. Check the Roblox image inventory before retrying; the upload may have completed without returning its ID. Previously saved IDs remain valid.');
      }
      const ids=extractUploadIds(result,server.urls);
      for(let n=0;n<pending.length;n++)if(ids[n]){
        const item={name:pending[n].name,sha256:pending[n].sha256,assetId:ids[n],studioId:studio_id,uploadedAt:new Date().toISOString()};
        previous.uploads.push(item);output.push({...item,cached:false});
      }
      // Persist partial successes before reporting failed files. Never guess IDs or retry an entire batch.
      await atomicJson(registry,previous);
      const failed=pending.filter((_,n)=>!ids[n]).map(f=>f.name);
      if(failed.length)return {job_id,status:output.length?'partial':'failed',uploaded:output,failed,error:result.isError?'Studio upload returned an error':'Studio did not return an ID for every file',details:(result.content||[]).filter(c=>c.type==='text').map(c=>c.text).join('\n').split(server.urls[0]?.split('/').slice(0,4).join('/')||'\0').join('[local image]').slice(0,3000),next:'Keep successful IDs. Retry only failed maps after resolving the reported Studio error. IDs may still require moderation/experience permissions; inspect the actual texture on the target.'};
    }
    return {job_id,status:'uploaded',uploaded:output,next:'Assign actual returned IDs to the requested properties, inspect them in Studio, and retain these source PNGs. No scene property has been changed by this tool.'};
  }finally{if(server)await server.close();client?.close();activeUploads.delete(key);}
}
