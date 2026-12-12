// No game edits or playtests. Native API checks use a temporary unparented container.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { findStudioMcp } from '../src/runtime.js';
import { McpClient } from '../src/mcp-client.js';
import { guiAuditCode } from '../src/gui-audit.js';
import { vfxReference } from '../src/vfx-system.js';
import { DESIGN_PROFILES, designReference } from '../src/design-system.js';
const client=new McpClient(await findStudioMcp());
const output='.data/design-verification';await fs.mkdir(output,{recursive:true});
try{
 await client.connect();const available=await client.request('tools/call',{name:'list_roblox_studios',arguments:{}});const studios=JSON.parse(available.content.find(c=>c.type==='text').text).studios;
 assert.equal(studios.length,1,'Choose one Studio explicitly if multiple are open');const studio_id=studios[0].id;
 const state=await client.request('tools/call',{name:'get_studio_state',arguments:{studio_id}});assert.ok(JSON.stringify(state).includes('Edit'),'Edit DataModel required; this check never changes play state');
 async function run(name,code){const result=await client.request('tools/call',{name:'execute_luau',arguments:{studio_id,datamodel_type:'Edit',code}},30000);await fs.writeFile(`${output}/${name}.json`,JSON.stringify(result,null,2));assert.ok(!result.isError,JSON.stringify(result));console.log(name+': '+JSON.stringify(result));return result;}
 await run('gui-audit',guiAuditCode({root:'StarterGui'}));
 for(const {id}of DESIGN_PROFILES){const source=designReference(id).components;await run('style-'+id,`local loader,err=loadstring(${JSON.stringify(source)});assert(loader,err);local api=loader();local holder=Instance.new("Folder");local ok,result=pcall(function()
local panel=api.Surface(holder,"TestPanel",UDim2.fromOffset(240,180));local button=api.Action(panel,"Action",UDim2.fromOffset(120,44),function()end)
assert(button.Font and button.TextColor3 and button:FindFirstChildOfClass("UICorner"));return {style=${JSON.stringify(id)},nativeProperties=true,unparented=holder.Parent==nil}
end);holder:Destroy();assert(ok,result);return game:GetService("HttpService"):JSONEncode(result)`);}
 const source=vfxReference({effect:'parry',quality:'low'}).code;
 await run('vfx-native',`local holder=Instance.new("Folder")
local realGame=game
local proxy={GetService=function(_,name) if name=="RunService" then return {IsClient=function()return true end} end return realGame:GetService(name) end}
local ok,result=pcall(function()
local factory,err=loadstring("return function(game,workspace)\\n"..${JSON.stringify(source)}.."\\nend");assert(factory,err)
local api=factory()(proxy,holder)
local handles={};for i=1,4 do table.insert(handles,assert(api.Play(CFrame.new()))) end
local omitted,reason=api.Play(CFrame.new());assert(omitted==nil and reason=="budget")
assert(api.ActiveCount()==4);handles[1].Stop();handles[1].Stop();assert(api.ActiveCount()==3)
local weapon=Instance.new("Part");weapon.Parent=holder
local trail=assert(api.BindTrail(weapon,Vector3.new(0,-1,0),Vector3.new(0,1,0),.1))
assert(#weapon:GetChildren()==4)
task.wait(1)
assert(api.ActiveCount()==0 and #weapon:GetChildren()==0)
assert(#holder:GetChildren()==1 and holder.Parent==nil)
return {nativeProperties=true,burstBudget=true,idempotentStop=true,trailCleanup=true,delayedCleanup=true,unparented=true,visualPlaybackTested=false}
end)
holder:Destroy();assert(ok,result);return game:GetService("HttpService"):JSONEncode(result)`);
 console.log('DESIGN_NATIVE_CHECKS_PASSED');
}finally{client.close();}
