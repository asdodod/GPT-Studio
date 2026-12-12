import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import fengari from 'fengari';
import { sanitizeSvg, renderSvgIcon } from '../src/svg-icons.js';
import { toolboxMeshImportCode } from '../src/toolbox-geometry.js';
import { renderIconScript, animateScript, sourceAsset } from '../src/blender-art.js';
import { installPrompts } from '../src/prompt-files.js';
import { validateGlb } from '../web/viewer.js';
const base=path.resolve('.data/tests');await fs.mkdir(base,{recursive:true});
const temporary=prefix=>fs.mkdtemp(path.join(base,prefix));

test('SVG rejects executable/external content and unbounded dimensions; renders real RGBA PNG',async()=>{
 const good='<svg viewBox="0 0 32 32"><path d="M8 8h16v16H8Z" fill="#42aaff"/></svg>';
 for(const source of [good.replace('<path','<script'),good.replace('<path','<image'),good.replace('<path','<foreignObject'),good.replace('fill="#42aaff"','onload="alert(1)"'),good.replace('fill="#42aaff"','fill="url(https://example.com/x)"'),good.replace('fill="#42aaff"','style="fill:red"'),'<!DOCTYPE svg>'+good,good.replace('32 32','32 0.001'),good.replace('<path','<use href="#x"'),'<svg viewBox="0 0 32 32">'+ '<g>'.repeat(33)+'</g>'.repeat(33)+'</svg>']) assert.throws(()=>sanitizeSvg(source),undefined,source);
 const folder=await temporary('svg-');const asset=await renderSvgIcon(folder,{svg:good,sizes:[64,128]});
 const png=await fs.readFile(path.join(asset.folder,'icon-64.png'));assert.equal(png.readUInt32BE(16),64);assert.equal(png.readUInt32BE(20),64);assert.equal(png[25],6); // RGBA
 assert.ok((await fs.readFile(path.join(asset.folder,'icon.svg'),'utf8')).includes('viewBox'));
});

const luaMock=`
local pool={}; local raw
local methods={}
function methods:IsA(class) return self.ClassName==class or (class=='BasePart' and (self.ClassName=='MeshPart' or self.ClassName=='Part')) or (class=='LuaSourceContainer' and (self.ClassName=='Script' or self.ClassName=='ModuleScript' or self.ClassName=='LocalScript')) end
function methods:GetDescendants() local result={} local function walk(parent) for _,o in ipairs(pool) do if not o.destroyed and o.Parent==parent then table.insert(result,o);walk(o) end end end walk(self); return result end
function methods:Destroy() for _,o in ipairs(self:GetDescendants()) do o.destroyed=true;o.Parent=nil end self.destroyed=true;self.Parent=nil end
function methods:Clone() error('Raw content must never be cloned') end
function methods:GetPivot() return CFrame.new() end
function methods:ApplyMesh(source) assert(self.ClassName=='MeshPart' and source.ClassName=='MeshPart'); self.meshCopied=true end
function methods:FindFirstChildOfClass(class) for _,o in ipairs(pool) do if o.Parent==self and o.ClassName==class then return o end end end
function methods:SetAttribute(key,value) self.attributes=self.attributes or {};self.attributes[key]=value end
function methods:GetFullName() return self.Name end
local function new(class)
 local o={ClassName=class,Name=class}
 setmetatable(o,{__index=function(t,k) if k=='Source' then error('Imported source must never be read or evaluated') end if k=='Parent' then return rawget(t,'_parent') end return methods[k] end,__newindex=function(t,k,v) if k=='Parent' then if t==raw and v then error('Raw asset must never be parented') end rawset(t,'_parent',v) else rawset(t,k,v) end end})
 table.insert(pool,o);return o
end
Instance={new=new};Enum={MeshType={FileMesh='FileMesh',Sphere='Sphere'}};CFrame={new=function() return {ToObjectSpace=function(self,other)return other end} end}
local storage=new('ServerStorage')
raw=new('Model')
local mesh=new('MeshPart');mesh.Parent=raw;mesh.Size={X=1,Y=2,Z=1};mesh.CFrame=CFrame.new()
local visual=new('SurfaceAppearance');visual.Parent=mesh;visual.ColorMap='rbxassetid://1'
local virus=new('Script');virus.Parent=mesh
local package=new('PackageLink');package.Parent=mesh
local script=new('ModuleScript');script.Parent=visual
local remote=new('RemoteEvent');remote.Parent=raw
local services={RunService={IsRunning=function()return false end},AssetService={LoadAssetAsync=function()return raw end},ServerStorage=storage,HttpService={GenerateGUID=function()return 'test' end,JSONEncode=function(_,value)return value end}}
game={GetService=function(_,name)return services[name] end}
`;
function runLua(code){const {lua,lauxlib,lualib,to_luastring,to_jsstring}=fengari;const state=lauxlib.luaL_newstate();lualib.luaL_openlibs(state);const loaded=lauxlib.luaL_loadstring(state,to_luastring(code));assert.equal(loaded,lua.LUA_OK,loaded?to_jsstring(lua.lua_tostring(state,-1)):'');const status=lua.lua_pcall(state,0,0,0);assert.equal(status,lua.LUA_OK,status?to_jsstring(lua.lua_tostring(state,-1)):'');lua.lua_close(state);}
test('Toolbox import reconstructs only geometry; nested scripts/package links never survive',()=>{
 const recipe=toolboxMeshImportCode({asset_id:'1234'});
 runLua(luaMock+`\nlocal function import()\n${recipe}\nend
local result=import();assert(result.meshParts==1 and result.discardedScripts==2)
assert(raw.destroyed and raw.Parent==nil)
local folders=storage:GetDescendants();assert(#folders==4)
for _,o in ipairs(folders) do assert(o.ClassName=='Folder' or o.ClassName=='Model' or o.ClassName=='MeshPart' or o.ClassName=='SurfaceAppearance') if o.ClassName=='MeshPart' then assert(o.meshCopied and o.Anchored and not o.CanCollide and not o.CanTouch) end end
`);
});
test('Toolbox budget/size errors clean up raw and partial copies without staging anything',()=>{
 for(const fixture of ["mesh.Size.X=5000","local other=new('MeshPart');other.Size=mesh.Size;other.CFrame=mesh.CFrame;other.Parent=raw","mesh.ClassName='Part'"]){
 runLua(luaMock+'\n'+fixture+`\nlocal function import()\n${toolboxMeshImportCode({asset_id:'1234',max_meshes:1})}\nend
local ok=pcall(import);assert(not ok);assert(raw.destroyed);assert(#storage:GetDescendants()==0)
for _,o in ipairs(pool) do if o.ClassName=='Model' and o~=raw then assert(o.destroyed) end end`);
 }
 for(const asset_id of ['1);require(9)','0','9007199254740992'])assert.throws(()=>toolboxMeshImportCode({asset_id}));
});

test('Toolbox access failures report unknown settings honestly and never stage failed imports',()=>{
 for (const setting of ['false','true','nil']) runLua(luaMock+`
services.AssetService.AllowInsertFreeAssets=${setting}
services.AssetService.LoadAssetAsync=function()error('User is not authorized to access Asset.')end
local count=#pool
local function import()\n${toolboxMeshImportCode({asset_id:'1234'})}\nend
local result=import()
assert(result.status=='asset_load_failed' and result.reason=='access_denied' and result.inserted==false)
assert(result.thirdPartyLoading=='${setting==='true'?'enabled':setting==='false'?'disabled':'unknown'}')
assert(#pool==count and #storage:GetDescendants()==0)
`);
 runLua(luaMock+`
setmetatable(services.AssetService,{__index=function()error('lacking capability RobloxScript')end})
services.AssetService.LoadAssetAsync=function()error('Network timeout')end
local function import()\n${toolboxMeshImportCode({asset_id:'1234'})}\nend
local result=import();assert(result.reason=='load_error' and result.thirdPartyLoading=='unknown')
assert(#storage:GetDescendants()==0)
`);
 runLua(luaMock+`
services.AssetService.AllowInsertFreeAssets=false
local function import()\n${toolboxMeshImportCode({asset_id:'1234'})}\nend
assert(import().status=='staged_geometry_only') -- Owned/eligible assets remain loadable.
`);
});

test('Legacy FileMesh visuals preserve mesh transforms but discard source behavior and metadata',()=>{
 runLua(luaMock+`
mesh.ClassName='Part';mesh.attributes={Unsafe='do not copy'}
local legacy=new('SpecialMesh');legacy.MeshType=Enum.MeshType.FileMesh;legacy.MeshId='rbxassetid://123';legacy.TextureId='rbxassetid://456';legacy.Scale={X=2,Y=3,Z=4};legacy.Offset={X=0,Y=1,Z=0};legacy.VertexColor={X=1,Y=.5,Z=.25};legacy.Parent=mesh
local nested=new('LocalScript');nested.Parent=legacy
local function import()\n${toolboxMeshImportCode({asset_id:'1234'})}\nend
local result=import();assert(result.meshParts==0 and result.legacyFileMeshes==1 and result.reconstructedMeshes==1 and result.discardedScripts==3)
assert(raw.destroyed and raw.Parent==nil)
local copy,visualCopy
for _,o in ipairs(storage:GetDescendants()) do
 assert(o.ClassName=='Folder' or o.ClassName=='Model' or o.ClassName=='Part' or o.ClassName=='SpecialMesh')
 if o.ClassName=='Part' then copy=o end;if o.ClassName=='SpecialMesh' then visualCopy=o end
end
assert(copy and visualCopy and copy~=mesh and visualCopy~=legacy and visualCopy.Parent==copy)
assert(copy.attributes==nil and copy.Anchored and not copy.CanCollide)
assert(visualCopy.MeshId==legacy.MeshId and visualCopy.TextureId==legacy.TextureId)
assert(visualCopy.Scale==legacy.Scale and visualCopy.Offset==legacy.Offset and visualCopy.VertexColor==legacy.VertexColor)
assert(copy.Size==mesh.Size and copy.CFrame==mesh.CFrame)
`);
});

test('Legacy primitive meshes are rejected and share the mesh budget with MeshParts',()=>{
 for(const fixture of [
  "mesh.ClassName='Part';local sm=new('SpecialMesh');sm.MeshType=Enum.MeshType.Sphere;sm.MeshId='rbxassetid://123';sm.Parent=mesh",
  "mesh.ClassName='Part';local sm=new('SpecialMesh');sm.MeshType=Enum.MeshType.FileMesh;sm.MeshId='';sm.Parent=mesh",
  "local p=new('Part');p.Size=mesh.Size;p.CFrame=mesh.CFrame;p.Parent=raw;local sm=new('SpecialMesh');sm.MeshType=Enum.MeshType.FileMesh;sm.MeshId='rbxassetid://123';sm.Parent=p"
 ])runLua(luaMock+'\n'+fixture+`\nlocal function import()\n${toolboxMeshImportCode({asset_id:'1234',max_meshes:1})}\nend
local ok=pcall(import);assert(not ok and raw.destroyed and #storage:GetDescendants()==0)
for _,o in ipairs(pool) do if o.ClassName=='Model' and o~=raw then assert(o.destroyed) end end`);
});
test('Prompts update untouched defaults, retain custom edits across repeated upgrades',async()=>{
 const data=await temporary('prompt-data-'),root=await temporary('prompt-bundle-');await fs.mkdir(path.join(root,'prompts'));
 for(const name of ['roblox-builder.md','roblox-ui.md','roblox-animation.md','roblox-gameplay.md','roblox-vfx.md','roblox-assets.md','roblox-lighting.md','short-video.md'])await fs.writeFile(path.join(root,'prompts',name),'original '+name);
 const files=await installPrompts(data,root);await fs.writeFile(files['roblox-ui.md'],'my design');
 for(const name of Object.keys(files))await fs.writeFile(path.join(root,'prompts',name),'updated '+name);
 await installPrompts(data,root);await installPrompts(data,root);
 assert.equal(await fs.readFile(files['roblox-ui.md'],'utf8'),'my design');assert.equal(await fs.readFile(files['roblox-builder.md'],'utf8'),'updated roblox-builder.md');
});
test('Animation validation rejects ambiguous targets, malformed timing and unsafe source paths',async()=>{
 const options={source_file:'own.glb',tracks:[{type:'bone',target:'Arm',keys:[{frame:1,rotation:[0,0,0]},{frame:60,rotation:[0,.5,0]}]}]};
 assert.match(animateScript(options),/keyframe_insert/);assert.throws(()=>animateScript({...options,end:1}));assert.throws(()=>animateScript({...options,tracks:[...options.tracks,...options.tracks]}));assert.throws(()=>animateScript({...options,tracks:[{...options.tracks[0],keys:[{frame:3,rotation:[0,0,NaN]}]}]}));
 const folder=await temporary('source-');await fs.writeFile(path.join(folder,'own.glb'),'fixture');assert.equal(await sourceAsset(folder,'own.glb'),await fs.realpath(path.join(folder,'own.glb')));
 await assert.rejects(()=>sourceAsset(folder,'../outside.glb'));await assert.rejects(()=>sourceAsset(folder,'own.blend'));
 assert.match(renderIconScript({kind:'character'}),/film_transparent=True/);assert.throws(()=>renderIconScript({color:'execute()'}));
});
test('3D preview refuses GLBs that reference remote textures or resources',()=>{
 function glb(json){let text=JSON.stringify(json);text+=' '.repeat((4-text.length%4)%4);const body=Buffer.from(text);const out=Buffer.alloc(20+body.length);out.writeUInt32LE(0x46546c67);out.writeUInt32LE(2,4);out.writeUInt32LE(out.length,8);out.writeUInt32LE(body.length,12);out.writeUInt32LE(0x4e4f534a,16);body.copy(out,20);return Uint8Array.from(out).buffer;}
 assert.ok(validateGlb(glb({asset:{version:'2.0'}})));
 for(const json of [{images:[{uri:'https://example.com/a.png'}]},{buffers:[{uri:'file:///secret'}]},{extensionsRequired:['KHR_draco_mesh_compression']}])assert.throws(()=>validateGlb(glb(json)));
});
