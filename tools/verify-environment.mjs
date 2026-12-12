// Read-only audit exercised against temporary owned fixtures. No model calls/uploads.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {McpClient} from '../src/mcp-client.js';
import {findStudioMcp} from '../src/runtime.js';
const data=path.resolve('.data/environment-verification'),out=path.resolve('artifacts/environment');
await fs.mkdir(data,{recursive:true});await fs.mkdir(out,{recursive:true});
const assets=new McpClient(process.env.GPT_STUDIO_VERIFY_EXECUTABLE||process.execPath,[process.env.GPT_STUDIO_VERIFY_WORKER||path.resolve('src/assets-mcp.js')],{env:{...process.env,ELECTRON_RUN_AS_NODE:process.env.GPT_STUDIO_VERIFY_EXECUTABLE?'1':process.env.ELECTRON_RUN_AS_NODE,STUDIO_CODEX_DATA:data,STUDIO_CODEX_WORKSPACE:data}});
const studio=new McpClient(await findStudioMcp());
const text=r=>(r.content||[]).filter(c=>c.type==='text').map(c=>c.text).join('\n');
const value=r=>{assert.ok(!r.isError,text(r));return JSON.parse(text(r));};
const name='GPTEnvironmentVerification_'+randomUUID().replaceAll('-','');let studio_id,started=false;
const execute=async code=>value(await studio.request('tools/call',{name:'execute_luau',arguments:{studio_id,datamodel_type:'Edit',code}},45000));
const recipe=async input=>value(await assets.request('tools/call',{name:'placement_audit_code',arguments:input})).code;
try{
 await assets.connect();await studio.connect();const list=value(await studio.request('tools/call',{name:'list_roblox_studios',arguments:{}}));assert.equal(list.studios.length,1);studio_id=list.studios[0].id;
 started=true;
 await execute(`assert(not game:GetService("RunService"):IsRunning(),"Edit only");assert(not workspace:FindFirstChild(${JSON.stringify(name)}));local f=Instance.new("Folder");f.Name=${JSON.stringify(name)};f:SetAttribute("GPTEnvironmentVerification",true);f.Parent=workspace;task.delay(90,function()if f.Parent then f:Destroy()end end);local origin=Vector3.new(25000,10000,25000);local function part(name,p,size,parent)local o=Instance.new("Part");o.Name=name;o.Size=size;o.Position=origin+p;o.Anchored=true;o.Parent=parent or f;return o end;part("FloorA",Vector3.new(0,-.5,0),Vector3.new(20,1,16));part("FloorB",Vector3.new(28,-.5,0),Vector3.new(12,1,16));part("Pit",Vector3.new(16,-3.5,0),Vector3.new(2,1,12));part("WallAcrossRoute",Vector3.new(-2,3,0),Vector3.new(1,6,12));part("LowBridge",Vector3.new(6,4,0),Vector3.new(4,1,14));for _,v in ipairs({{"Grounded",1},{"Floating",6}})do local m=Instance.new("Model");m.Name=v[1];m.Parent=f;part("Base",Vector3.new(28,v[2],v[1]=="Grounded" and 3 or -3),Vector3.new(2,2,2),m)end;return game:GetService("HttpService"):JSONEncode({created=true})`);
 const root='Workspace.'+name,route={name:'Cross-zone route',points:[[24992,10000,25000],[25032,10000,25000]],width:6,spacing:2};
 const code=await recipe({root,routes:[route],support_paths:[root+'.Grounded',root+'.Floating']});
 const result=await execute(code);
 assert.ok(result.routes[0].gaps.length);assert.ok(result.routes[0].height_changes.length);
 assert.ok(result.routes[0].clearance_candidates.some(c=>c.parts.some(p=>p.endsWith('WallAcrossRoute'))));
 assert.ok(result.routes[0].clearance_candidates.some(c=>c.parts.some(p=>p.endsWith('LowBridge'))));
 assert.equal(result.supports[0].missing,0);assert.ok(result.supports[1].missing>0);
 console.log('PASS actual Studio rays flag missing floor/height transition; spatial query flags route wall and low bridge; support probes distinguish supported/floating models');
 await execute(`local f=workspace[${JSON.stringify(name)}];for i,v in ipairs({{0,45},{0,-45},{30,0}})do local p=Instance.new("Part");p.Name="Envelope"..i;p.Size=Vector3.new(8,2,2);p.CFrame=CFrame.new(25000+v[1],10003,25030)*CFrame.Angles(0,math.rad(v[2]),0);p.Anchored=true;p.CanCollide=false;p.CanQuery=false;p.Parent=f end;local empty=Instance.new("MeshPart");empty.Name="MissingMesh";empty.Anchored=true;empty.Position=Vector3.new(25000,10030,25000);empty.Parent=f;local carrier=Instance.new("Part");carrier.Name="LegacyCarrier";carrier.Anchored=true;carrier.Position=Vector3.new(25000,10040,25000);carrier.Parent=f;local mesh=Instance.new("SpecialMesh");mesh.MeshType=Enum.MeshType.FileMesh;mesh.Parent=carrier;return game:GetService("HttpService"):JSONEncode({created=true})`);
 const overlap=await execute(await recipe({root,overlap_pairs:[{a:root+'.Envelope1',b:root+'.Envelope2'},{a:root+'.Envelope1',b:root+'.Envelope3'}]}));
 assert.equal(overlap.overlaps[0].bounds_overlap,true);assert.equal(overlap.overlaps[1].bounds_overlap,false);
 console.log('PASS oriented-envelope pairs detect crossed nonqueryable decorations without flagging separated neighbors');
 const meshRecipe=value(await assets.request('tools/call',{name:'mesh_persistence_audit_code',arguments:{root}}));
 const meshes=await execute(meshRecipe.code);assert.equal(meshes.mode,'Edit');assert.equal(meshes.meshes,2);assert.equal(meshes.missing,2);
 console.log('PASS actual Edit inventory identifies empty MeshPart and legacy FileMesh sources');
 const truncated=await execute(await recipe({root,routes:[{...route,spacing:1}],max_samples:8}));assert.equal(truncated.truncated,true);assert.equal(truncated.samples,8);
 const count=await execute(`return game:GetService("HttpService"):JSONEncode({count=#workspace[${JSON.stringify(name)}]:GetDescendants()})`);assert.equal(count.count,15);
 console.log('PASS sampled coverage is capped and audit leaves every fixture instance intact');
 await fs.writeFile(path.join(out,'placement-verification.json'),JSON.stringify({result,overlap,meshes,truncated,scope:'Actual Edit Studio queries on synthetic fixtures; no model generation, Play, uploads, or claim of user-map correctness.'},null,2));
}finally{
 if(started&&studio_id){const clean=await execute(`local f=workspace:FindFirstChild(${JSON.stringify(name)});if f and f:GetAttribute("GPTEnvironmentVerification")==true then f:Destroy()end;return game:GetService("HttpService"):JSONEncode({cleaned=workspace:FindFirstChild(${JSON.stringify(name)})==nil})`);assert.equal(clean.cleaned,true);console.log('PASS temporary fixture removed; user map preserved');}
 studio.close();assets.close();
}
