// Verify actual CLI discovery/reload only. Never start a turn or invoke a model.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {AppServerClient} from '../src/app-server.js';
import {findStudioMcp} from '../src/runtime.js';
import {buildConfigArgs,configuredMcpServers} from '../src/codex.js';
import {ensureStudioTools} from '../src/studio-connection.js';
const out=path.resolve('artifacts/studio-connection');await fs.mkdir(out,{recursive:true});
const cwd=process.cwd();
const cli={file:path.resolve('gpt studio test/resources/codex/bin/codex.exe'),prefix:[]};
const inheritedServers=await configuredMcpServers({cli,cwd});
const c=new AppServerClient(cli,buildConfigArgs({studio:await findStudioMcp(),assets:path.resolve('gpt studio test/resources/app.asar.unpacked/src/assets-mcp.js'),inheritedServers}),{cwd});
try{
 await c.request('initialize',{clientInfo:{name:'gpt_studio_connection_check',version:'0.1.3'},capabilities:{}});c.notify('initialized');
 const before=await ensureStudioTools(c);
 const inventory=await c.request('mcpServerStatus/list',{});
 const external=inventory.data?.filter(s=>!['Roblox_Studio','studio_assets'].includes(s.name)) || [];
 assert.ok(external.every(server=>Object.keys(server.tools || {}).length===0));
 await c.request('config/mcpServer/reload',null);
 const after=await ensureStudioTools(c);
 assert.ok(after.tools.includes('get_studio_state')&&after.tools.includes('execute_luau'));
 for(const name of ['generate_mesh','generate_procedural_model','subagent'])assert.ok(!after.tools.includes(name),'Assistant geometry route must not be exposed: '+name);
 const report={before,after,externalMcpTools:0,modelInvoked:false,placeEdited:false};await fs.writeFile(path.join(out,'verification.json'),JSON.stringify(report,null,2));
 console.log(JSON.stringify({status:'passed',tools:after.tools.length,externalMcpTools:0,reloadVerified:true,modelInvoked:false}));
}finally{c.close();}
