// Real Blender + MCP generation. No model calls, uploads or scene edits.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { McpClient } from '../src/mcp-client.js';

const data=path.resolve('.data/texture-verification');await fs.mkdir(data,{recursive:true});
const out=path.resolve('artifacts/textures');await fs.mkdir(out,{recursive:true});
const client=new McpClient(process.execPath,[path.resolve('src/assets-mcp.js')],{env:{...process.env,STUDIO_CODEX_DATA:data}});
const results=[];
try{
 await client.connect();const catalog=await client.request('tools/list');for(const n of ['texture_generate','texture_build','texture_upload'])assert.ok(catalog.tools.some(t=>t.name===n));
 for(const kind of ['crescent','wisp','star','ring','smoke','brushed_metal','stone','concrete','wood','leather']){
  const response=await client.request('tools/call',{name:'texture_generate',arguments:{kind,name:'Check_'+kind,size:256,seed:37}},180000);
  assert.ok(!response.isError,JSON.stringify(response));const value=JSON.parse(response.content[0].text);
  for(const file of value.files){const bytes=await fs.readFile(file.path);assert.equal(bytes.readUInt32BE(16),256);assert.equal(bytes[25],6);if(file.role==='mask'){assert.equal(file.edgeAlphaMax,0);assert.ok(file.alphaCoverage<.7&&file.alphaCoverage>0);}await fs.copyFile(file.path,path.join(out,file.name));}
  const preview=await client.request('tools/call',{name:'asset_preview',arguments:{job_id:value.job_id,file:value.files[0].name}});assert.equal(preview.content[0].type,'image');
  results.push(value);console.log('PASS '+kind);
 }
 const script=`x,y=gpt_texture.tex_coords(TEX_SIZE)
curve=gpt_texture.tex_curve([[-.7,.4],[-.2,-.3],[.4,-.5],[.7,-.1]])
field=gpt_texture.tex_stroke(x,y,curve,lambda u:.022*np.maximum(np.sin(np.pi*u),0)**.8)
gpt_texture.draw_texture('AuthoredRibbon',gpt_texture.tex_edge(field,.008))`;
 const custom=await client.request('tools/call',{name:'texture_build',arguments:{name:'AuthoredRibbon',size:256,python:script}},180000);assert.ok(!custom.isError,JSON.stringify(custom));const value=JSON.parse(custom.content[0].text);await fs.copyFile(value.files[0].path,path.join(out,value.files[0].name));results.push(value);
 const bad=await client.request('tools/call',{name:'texture_build',arguments:{python:"gpt_texture.draw_texture('Bad',np.full((TEX_SIZE,TEX_SIZE),np.nan))",size:64}},180000);assert.equal(bad.isError,true);assert.match(bad.content[0].text,/NaN/);
 await fs.writeFile(path.join(out,'verification.json'),JSON.stringify(results,null,2));console.log('TEXTURES_VERIFIED');
}finally{client.close();}
