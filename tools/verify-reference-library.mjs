// Actual MCP catalog/text/image checks. No model calls, uploads or Studio changes.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {McpClient} from '../src/mcp-client.js';
const root=path.resolve('.data/reference-checks');await fs.mkdir(root,{recursive:true});
const data=await fs.mkdtemp(path.join(root,'public-catalog-'));
const exe=process.env.GPT_REFERENCE_EXECUTABLE||process.execPath;
const worker=process.env.GPT_REFERENCE_WORKER||path.resolve('src/assets-mcp.js');
const client=new McpClient(exe,[worker],{env:{...process.env,ELECTRON_RUN_AS_NODE:process.env.GPT_REFERENCE_EXECUTABLE?'1':process.env.ELECTRON_RUN_AS_NODE,STUDIO_CODEX_DATA:data}});
const parsed=r=>{assert.ok(!r.isError,JSON.stringify(r.content?.filter(x=>x.type==='text')));return JSON.parse(r.content.find(x=>x.type==='text').text);};
try{
 await client.connect();const tools=await client.request('tools/list',{});assert.ok(tools.tools.some(t=>t.name==='building_reference'));
 const call=args=>client.request('tools/call',{name:'building_reference',arguments:args});
 const catalog=parsed(await call({}));assert.equal(catalog.cases.length,6);assert.equal(catalog.source_groups,3);
 const query=parsed(await call({query:'Средневековая башня с мешами'}));assert.equal(query.matches[0].id,'medieval/tower-matmir');assert.ok(query.matches.every(v=>!v.id.startsWith('industrial/')));
 const cache=path.join(data,'references','images');await fs.mkdir(cache,{recursive:true});
 await fs.copyFile('assets/gpt-studio.png',path.join(cache,'lighting-bloom-review.png'));
 const result=await call({case_id:'realism/lighting-ice-guy',image:'result'}),image=result.content.find(v=>v.type==='image'),report=parsed(result);
 assert.equal(report.image_status,'provided');assert.equal(image.mimeType,'image/png');assert.ok(Buffer.from(image.data,'base64').subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));
 const bad=await call({case_id:'realism/lighting-ice-guy',image:'../../settings.json'});assert.equal(bad.isError,true);
 const summary={catalog:true,styleRouting:true,privateImage:true,pathRejected:true,cases:catalog.cases.length,sourceGroups:catalog.source_groups,worker,scope:'Actual MCP responses only. No model inference, assets copied into a game, Studio mutations or artistic improvement claim.'};
 const folder=path.resolve('artifacts/reference-library');await fs.mkdir(folder,{recursive:true});await fs.writeFile(path.join(folder,process.env.GPT_REFERENCE_EXECUTABLE?'packaged-check.json':'source-check.json'),JSON.stringify(summary,null,2));console.log(JSON.stringify(summary));
}finally{client.close();}
