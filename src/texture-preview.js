import fs from 'node:fs/promises';
import path from 'node:path';
import { uploadFiles } from './texture-upload.js';
import { findStudioMcp, atomicJson } from './runtime.js';
import { McpClient } from './mcp-client.js';

export const PREVIEW_PREFIX='rbxasset://textures/gpt-studio/';
// Staging never accepts an installation path from a model. Only the discovered
// official MCP installation and installed sibling Studio versions are eligible.
export async function previewRoots(mcp) {
 mcp=mcp||await findStudioMcp();
 if(process.platform!=='win32'||!mcp)throw new Error('Local texture staging currently requires Windows Roblox Studio');
 const selected=await fs.realpath(path.dirname(mcp));
 const roots=[selected];
 const versions=path.join(process.env.LOCALAPPDATA||'','Roblox','Versions');
 if(path.dirname(selected).toLowerCase()===path.resolve(versions).toLowerCase()){
  for(const entry of (await fs.readdir(versions,{withFileTypes:true})).filter(e=>e.isDirectory()&&!e.isSymbolicLink()).slice(0,20))roots.push(path.join(versions,entry.name));
 }
 const out=[];
 for(const root of new Set(roots)){
  if(!(await fs.stat(path.join(root,'RobloxStudioBeta.exe')).catch(()=>null))?.isFile())continue;
  const content=await fs.realpath(path.join(root,'content'));
  if(path.dirname(content).toLowerCase()!==root.toLowerCase())throw new Error('Studio content directory points outside its installation');
  out.push(content);
 }
 if(!out.length)throw new Error('No eligible Studio content directory was found');
 return out;
}

export async function stageTextures(data,{job_id,files,studio_id},{resolveRoots=previewRoots,createClient=exe=>new McpClient(exe),resolveStudio=findStudioMcp}={}){
 if(typeof studio_id!=='string'||!studio_id.trim()||studio_id.length>200)throw new Error('Choose an actual Studio ID');
 const prepared=await uploadFiles(data,job_id,files),exe=await resolveStudio();
 if(!exe)throw new Error('Official Studio MCP is unavailable');
 const client=createClient(exe);
 try{
  await client.connect();
  const studios=await client.request('tools/call',{name:'list_roblox_studios',arguments:{}});
  const text=(studios.content||[]).filter(c=>c.type==='text').map(c=>c.text).join('\n');
  if(studios.isError||!JSON.parse(text).studios?.some(s=>s.id===studio_id))throw new Error('Selected Studio is not connected');
  const roots=await resolveRoots(exe),staged=[];
  for(const file of prepared.files){
   const filename=file.sha256+'.png';
   for(const content of roots){
    const textures=await fs.realpath(path.join(content,'textures'));
    if(path.relative(content,textures)!=='textures')throw new Error('Studio textures directory points outside its installation');
    const target=path.join(textures,'gpt-studio');await fs.mkdir(target,{recursive:true});
    const real=await fs.realpath(target);
    if(path.relative(content,real)!==path.join('textures','gpt-studio'))throw new Error('Preview destination escapes Studio content');
    const dest=path.join(real,filename);
    try{await fs.writeFile(dest,file.bytes,{flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;if(!(await fs.readFile(dest)).equals(file.bytes))throw new Error('Preview hash collision or altered staged file');}
   }
   staged.push({name:file.name,sha256:file.sha256,previewId:PREVIEW_PREFIX+filename});
  }
  const result={job_id,studio_id,status:'local_preview',files:staged,installations:roots.length,scope:'Only this computer. Not uploaded, not assigned, not available to other players. After visual iteration upload final PNGs once, replace every local preview URI and capture the published textures again.'};
  await atomicJson(path.join(prepared.folder,'previews.json'),result);return result;
 }finally{client.close();}
}
