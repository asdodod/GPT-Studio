// Native legacy-mesh validation with synthetic, unparented instances only.
// Never loads an external asset or edits the user's place.
import assert from 'node:assert/strict';
import { findStudioMcp } from '../src/runtime.js';
import { McpClient } from '../src/mcp-client.js';
import { toolboxMeshImportCode } from '../src/toolbox-geometry.js';

const client = new McpClient(await findStudioMcp());
try {
  await client.connect();
  const available = await client.request('tools/call', { name: 'list_roblox_studios', arguments: {} });
  const studios = JSON.parse(available.content.find(c => c.type === 'text').text).studios;
  assert.equal(studios.length, 1, 'Select one Studio explicitly when multiple are open');
  const studio_id = studios[0].id;
  const state = await client.request('tools/call', { name: 'get_studio_state', arguments: { studio_id } });
  assert.match(JSON.stringify(state), /Available DataModels: Edit/, 'An Edit DataModel is required; never changes play state');
  const recipe = toolboxMeshImportCode({ asset_id: '1234' }); // Synthetic service ignores this ID.
  const code = `
local raw=Instance.new("Model");local holder=Instance.new("Folder")
local ok,result=pcall(function()
 local source=Instance.new("Part");source.Size=Vector3.new(2,3,4);source.CFrame=CFrame.new(8,9,10)*CFrame.Angles(0,.4,0);source.Color=Color3.fromRGB(72,90,112);source.Parent=raw
 source:SetAttribute("Untrusted",true)
 local mesh=Instance.new("SpecialMesh");mesh.MeshType=Enum.MeshType.FileMesh;mesh.MeshId="rbxasset://fonts/torso.mesh";mesh.TextureId="rbxasset://textures/face.png";mesh.Scale=Vector3.new(2,3,4);mesh.Offset=Vector3.new(.1,.2,.3);mesh.VertexColor=Vector3.new(.4,.6,.8);mesh.Parent=source
 Instance.new("Script").Parent=mesh;Instance.new("ModuleScript").Parent=raw;Instance.new("RemoteEvent").Parent=source
 local expected=raw:GetPivot():ToObjectSpace(source.CFrame)
 local services={RunService={IsRunning=function()return false end},AssetService={LoadAssetAsync=function()assert(raw.Parent==nil);return raw end},ServerStorage=holder}
 local proxy={GetService=function(_,name)return services[name] or game:GetService(name) end}
 local factory,err=loadstring("return function(game)\\n"..${JSON.stringify(recipe)}.."\\nend");assert(factory,err)
 local report=game:GetService("HttpService"):JSONDecode(factory()(proxy))
 assert(report.meshParts==0 and report.legacyFileMeshes==1 and report.discardedScripts==2)
 assert(raw.Parent==nil and holder.Parent==nil)
 local copy,visual
 for _,item in ipairs(holder:GetDescendants()) do
  assert(item.ClassName=="Folder" or item.ClassName=="Model" or item.ClassName=="Part" or item.ClassName=="SpecialMesh")
  if item.ClassName=="Part" then copy=item elseif item.ClassName=="SpecialMesh" then visual=item end
 end
 assert(copy and visual and visual.Parent==copy and copy~=source and visual~=mesh)
 assert(copy.Size==source.Size and copy.Color==source.Color and copy.CFrame:FuzzyEq(expected,.0001))
 assert(copy:GetAttribute("Untrusted")==nil and copy.Anchored and not copy.CanCollide and not copy.CanTouch)
 assert(visual.MeshId==mesh.MeshId and visual.TextureId==mesh.TextureId and visual.Scale==mesh.Scale and visual.Offset==mesh.Offset and visual.VertexColor==mesh.VertexColor)
 return {nativeProperties=true,legacyTransformsPreserved=true,sourceBehaviorDiscarded=true,unparented=true,externalAssetLoaded=false,gameEdited=false}
end)
raw:Destroy();holder:Destroy();assert(ok,result)
return game:GetService("HttpService"):JSONEncode(result)
`;
  const result = await client.request('tools/call', { name: 'execute_luau', arguments: { studio_id, datamodel_type: 'Edit', code } }, 30000);
  assert.ok(!result.isError, JSON.stringify(result));
  assert.ok(JSON.stringify(result).includes('legacyTransformsPreserved'), JSON.stringify(result));
  console.log(JSON.stringify(result));
  console.log('TOOLBOX_NATIVE_CHECK_PASSED');
} finally { client.close(); }
