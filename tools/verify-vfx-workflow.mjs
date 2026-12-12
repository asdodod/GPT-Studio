// End-to-end tool validation: no model calls, public uploads or persistent scene edits.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {McpClient} from '../src/mcp-client.js';
import {findStudioMcp} from '../src/runtime.js';
const data=path.resolve('.data/vfx-workflow-verification'),out=path.resolve('artifacts/vfx-workflow');
await fs.mkdir(data,{recursive:true});await fs.mkdir(out,{recursive:true});
const assets=new McpClient(process.env.GPT_STUDIO_VERIFY_EXECUTABLE||process.execPath,[process.env.GPT_STUDIO_VERIFY_WORKER||path.resolve('src/assets-mcp.js')],{env:{...process.env,ELECTRON_RUN_AS_NODE:process.env.GPT_STUDIO_VERIFY_EXECUTABLE?'1':process.env.ELECTRON_RUN_AS_NODE,STUDIO_CODEX_DATA:data,BLENDER_PATH:process.env.BLENDER_PATH||'D:\\SteamLibrary\\steamapps\\common\\Blender\\blender.exe'}});
const studio=new McpClient(await findStudioMcp());let studioId,templateName;
const value=r=>{assert.ok(!r.isError,JSON.stringify(r));return JSON.parse(r.content.find(c=>c.type==='text').text);};
const call=(name,args,timeout=180000)=>assets.request('tools/call',{name,arguments:args},timeout);
async function execute(code){return value(await studio.request('tools/call',{name:'execute_luau',arguments:{studio_id:studioId,datamodel_type:'Edit',code}},45000));}
try{
 await assets.connect();await studio.connect();const list=value(await studio.request('tools/call',{name:'list_roblox_studios',arguments:{}}));assert.equal(list.studios.length,1);studioId=list.studios[0].id;
 const catalog=await assets.request('tools/list');for(const name of ['texture_preview','vfx_capture','vfx_player_install'])assert.ok(catalog.tools.some(t=>t.name===name));
 const generated=value(await call('texture_build',{name:'AnimatedFireVerification',size:256,seed:57,python:`
def flame(size,t):
    x,y=gpt_texture.tex_coords(size)
    u=np.clip((.8-y)/1.6,0,1)
    bend=.13*np.sin(u*7+t*np.pi*2)+.035*np.sin(u*19-t*np.pi*4)
    width=.22*np.maximum(np.sin(np.pi*u),0)**.8*(1-u*.6)
    a=gpt_texture.tex_edge(width-np.abs(x-bend),.018)*(np.abs(y)<.8)
    gap=np.exp(-((x-bend+.04)/.035)**2)*np.maximum(np.sin(np.pi*u),0)*.65
    return np.maximum(a-gap,0)
gpt_texture.draw_texture('FireMask',lambda size:flame(size,0))
gpt_texture.draw_flipbook('FireLoop',flame,grid=4,loop=True,fps=24,padding=4)
import bpy
from mathutils import Vector
for obj in list(bpy.data.objects):bpy.data.objects.remove(obj,do_unlink=True)
scene=bpy.context.scene
scene.render.engine='BLENDER_WORKBENCH'
scene.display.shading.light='STUDIO'
scene.display.shading.color_type='OBJECT'
bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2,radius=.6)
ball=bpy.context.object;ball.color=(.5,.7,1,1)
for frame,scale in [(1,.3),(4,1),(8,1.5)]:
    ball.scale=(scale,scale,scale);ball.keyframe_insert('scale',frame=frame)
bpy.ops.object.camera_add(location=(0,-5,0))
cam=bpy.context.object;cam.rotation_euler=(Vector((0,0,0))-cam.location).to_track_quat('-Z','Y').to_euler();cam.data.type='ORTHO';cam.data.ortho_scale=3
scene.camera=cam
before=(scene.render.resolution_x,scene.render.resolution_y,scene.render.filepath,scene.frame_current)
gpt_texture.render_flipbook('RenderedPulse',grid=2,loop=False,fps=12,padding=4,start=1,end=8)
assert before==(scene.render.resolution_x,scene.render.resolution_y,scene.render.filepath,scene.frame_current)
`}));
 for(const f of generated.files){await fs.copyFile(f.path,path.join(out,f.name));if(f.flipbook){assert.equal(f.width,1024);assert.equal(f.flipbook.frames.length,f.flipbook.grid**2);assert.equal(f.edgeAlphaMax,0);}}
 console.log('PASS drawn and rendered flipbooks');
 const previews=value(await call('texture_preview',{job_id:generated.job_id,studio_id:studioId,files:generated.files.map(f=>f.name)}));
 const image=previews.files.find(f=>f.name==='FireLoop.png').previewId;
 const load=await execute(`local ok,img=pcall(function()return game:GetService("AssetService"):CreateEditableImageAsync(Content.fromUri(${JSON.stringify(image)}))end);local result={loaded=ok and img~=nil,error=not ok and tostring(img) or nil};if ok and img then result.width=img.Size.X;result.height=img.Size.Y;img:Destroy()end;return game:GetService("HttpService"):JSONEncode(result)`);
 assert.equal(load.loaded,true,JSON.stringify(load));assert.equal(load.width,1024);console.log('PASS local Studio URI loads at 1024');
 templateName='GPTStudioVFXVerification_'+randomUUID().replaceAll('-','');
 const placement=await execute(`local model=Instance.new("Model");model.Name=${JSON.stringify(templateName)};model:SetAttribute("GPTStudioVerification",true);local camera=workspace.CurrentCamera;local at=camera.CFrame.Position+camera.CFrame.LookVector*14;local root=Instance.new("Part");root.Name="Root";root.Size=Vector3.new(1,1,1);root.CFrame=CFrame.new(at);root.Transparency=1;root.Anchored=true;root.CanCollide=false;root.Parent=model;model.PrimaryPart=root;local a=Instance.new("Attachment");a.Parent=root;local emitter=Instance.new("ParticleEmitter");emitter.Name="VerifiedFire";emitter.Enabled=false;emitter.Texture=${JSON.stringify(image)};emitter.FlipbookLayout=Enum.ParticleFlipbookLayout.Grid4x4;emitter.FlipbookMode=Enum.ParticleFlipbookMode.Loop;emitter.FlipbookFramerate=NumberRange.new(24);emitter.FlipbookStartRandom=true;emitter.Lifetime=NumberRange.new(.6);emitter.Speed=NumberRange.new(1,2);emitter.LightEmission=.8;emitter.Brightness=1.3;emitter.LightInfluence=0;emitter.Size=NumberSequence.new(3);emitter.Transparency=NumberSequence.new(0,1);emitter:SetAttribute("EmitCount",6);emitter.Parent=a;local motion=Instance.new("Model");motion.Name="Motion";motion:SetAttribute("Duration",.45);motion.Parent=model;for _,name in ipairs({"Start","End"})do local p=Instance.new("Part");p.Name=name;p.Anchored=true;p.CanCollide=false;p.Material=Enum.Material.Neon;p.Color=Color3.fromRGB(100,180,255);p.Size=name=="Start" and Vector3.new(.3,.3,.3) or Vector3.new(2,.1,2);p.CFrame=CFrame.new(at-Vector3.new(0,1,0));p.Transparency=name=="Start" and .3 or 1;p.Parent=motion end;model.Parent=game.ReplicatedStorage;local pos=at+Vector3.new(4,2,8);return game:GetService("HttpService"):JSONEncode({camera_position={pos.X,pos.Y,pos.Z},look_at_position={at.X,at.Y,at.Z}})`);
 const captured=await call('vfx_capture',{studio_id:studioId,effect:'ReplicatedStorage.'+templateName,moments:[0,.08,.2,.4,.7,1.1],...placement});
 const report=value(captured);assert.equal(report.cleaned,true);assert.equal(report.frames.at(-1).finished,true);
 for(const f of report.frames)await fs.copyFile(path.join(data,'assets',report.job_id,f.file),path.join(out,f.file));await fs.copyFile(path.join(data,'assets',report.job_id,'preview.png'),path.join(out,'capture-sheet.png'));
 await fs.writeFile(path.join(out,'verification.json'),JSON.stringify({generated,previews,load,capture:report,modelInvoked:false,uploaded:false},null,2));console.log('PASS phase capture and cleanup');
 const clean=await execute(`local captures=0;for _,v in ipairs(workspace:GetChildren())do if v:GetAttribute("GPTStudioCapture")==true then captures=captures+1 end end;return game:GetService("HttpService"):JSONEncode({captures=captures})`);assert.equal(clean.captures,0);
 console.log('VFX_WORKFLOW_VERIFIED');
}finally{
 if(studioId&&templateName)await execute(`local m=game.ReplicatedStorage:FindFirstChild(${JSON.stringify(templateName)});if m and m:GetAttribute("GPTStudioVerification")==true then m:Destroy()end;return "{}"`).catch(e=>console.error('Verification template cleanup:',e.message));
 assets.close();studio.close();
}
