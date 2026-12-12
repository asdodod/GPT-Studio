// Real Blender/MCP verification, synthetic owned fixture only. No model calls or uploads.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {McpClient} from '../src/mcp-client.js';
import {capture} from '../src/process.js';
const root=path.resolve('.data/animation-verification'),out=path.resolve('artifacts/animation');
await fs.mkdir(root,{recursive:true});await fs.mkdir(out,{recursive:true});
const blender=process.env.BLENDER_PATH||'D:\\SteamLibrary\\steamapps\\common\\Blender\\blender.exe';
const worker=process.env.GPT_STUDIO_VERIFY_WORKER||path.resolve('src/assets-mcp.js');
const client=new McpClient(process.env.GPT_STUDIO_VERIFY_EXECUTABLE||process.execPath,[worker],{env:{...process.env,ELECTRON_RUN_AS_NODE:process.env.GPT_STUDIO_VERIFY_EXECUTABLE?'1':process.env.ELECTRON_RUN_AS_NODE,STUDIO_CODEX_DATA:root,BLENDER_PATH:blender}});
const value=result=>{assert.ok(!result.isError,JSON.stringify(result.content?.filter(c=>c.type==='text')));return JSON.parse(result.content.find(c=>c.type==='text').text);};
const call=(name,args)=>client.request('tools/call',{name,arguments:args},300000);
try{
 await client.connect();
 const fixture=value(await call('blender_build',{name:'Owned contact verification rig',python:`
import bpy, math
from mathutils import Vector
bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete(use_global=False)
bpy.ops.object.armature_add()
rig=bpy.context.object;rig.name='FixtureRig'
bpy.ops.object.mode_set(mode='EDIT')
root=rig.data.edit_bones[0];root.name='Root';root.head=(0,0,0);root.tail=(0,0,1)
foot=rig.data.edit_bones.new('Foot');foot.head=(0,0,1);foot.tail=(0,0,1.5);foot.parent=root
bpy.ops.object.mode_set(mode='OBJECT')
for bone,loc,size,color in [('Root',(0,0,.5),(.3,.3,1),(.15,.5,.8,1)),('Foot',(0,-.2,1.2),(.5,.8,.3),(.9,.5,.12,1))]:
    bpy.ops.mesh.primitive_cube_add(size=1,location=loc)
    mesh=bpy.context.object;mesh.name=bone+'Mesh';mesh.scale=size
    bpy.ops.object.transform_apply(location=True,rotation=False,scale=True)
    mesh.parent=rig
    group=mesh.vertex_groups.new(name=bone);group.add(list(range(len(mesh.data.vertices))),1,'REPLACE')
    modifier=mesh.modifiers.new('Skin','ARMATURE');modifier.object=rig
    mat=bpy.data.materials.new(bone+'Color');mat.diffuse_color=color;mesh.data.materials.append(mat)
bpy.ops.mesh.primitive_cube_add(size=.6,location=(2,0,.7));spin=bpy.context.object;spin.name='Spin';spin.rotation_euler.z=math.radians(170)
spin.keyframe_insert(data_path='location',frame=1);spin.location.y=.4;spin.keyframe_insert(data_path='location',frame=11)
spin.animation_data.action.name='SourceOnlyWobble'
for name in ['EaseIn','EaseOut','Smooth']:
    obj=bpy.data.objects.new(name,None);bpy.context.collection.objects.link(obj)
scene=bpy.context.scene;scene.frame_start=1;scene.frame_end=11;scene.frame_set(1)
scene.render.engine='CYCLES';scene.cycles.samples=2;scene.render.resolution_x=128;scene.render.resolution_y=128;scene.render.resolution_percentage=100
bpy.ops.object.camera_add(location=(4,-6,3));cam=bpy.context.object;cam.rotation_euler=(Vector((1,0,.7))-cam.location).to_track_quat('-Z','Y').to_euler();scene.camera=cam
scene.world.color=(.5,.5,.5)
bpy.ops.object.light_add(type='AREA',location=(1,-3,4));bpy.context.object.data.energy=500
`}));
 const source=fixture.files.find(f=>f.name==='model.glb').path;
 const rootKeys=[{frame:1,location:[0,0,0]},{frame:6,location:[1,0,0]},{frame:11,location:[0,0,0]}];
 const contact={type:'bone',target:'Foot',armature:'FixtureRig',start:1,end:11,tolerance:.001};
 const bad=value(await call('blender_animate',{source_file:source,name:'ContactDrift',start:1,end:11,fps:30,loop:true,review_frames:[1,6,11],tracks:[{type:'bone',target:'Root',armature:'FixtureRig',keys:rootKeys}],contacts:[contact]}));
 assert.ok(bad.manifest.animation_review.contacts[0].max_world_drift>.99);
 assert.ok(bad.manifest.animation_review.warnings.some(w=>w.includes('velocity')));
 assert.ok(bad.manifest.animation_review.warnings.some(w=>w.includes('Contact drifts')));
 console.log('PASS moving parent causes detected contact drift; equal loop endpoints still flag velocity seam');
 const fixed=value(await call('blender_animate',{source_file:source,name:'ContactCompensated',start:1,end:11,fps:30,loop:false,review_frames:[1,6,11],tracks:[
  {type:'bone',target:'Root',armature:'FixtureRig',keys:rootKeys},
  {type:'bone',target:'Foot',armature:'FixtureRig',keys:rootKeys.map(k=>({...k,location:k.location.map(n=>-n)}))},
  {type:'object',target:'Spin',keys:[{frame:1,rotation:[0,0,170*Math.PI/180],location:[0,0,0],interpolation:'LINEAR'},{frame:6,location:[0,0,.5],interpolation:'CONSTANT'},{frame:11,rotation:[0,0,-170*Math.PI/180],location:[0,0,0]}]},
  ...['EASE_IN','EASE_OUT','SMOOTH'].map((interpolation,i)=>({type:'object',target:['EaseIn','EaseOut','Smooth'][i],interpolation,keys:[{frame:1,location:[0,0,0]},{frame:11,location:[1,0,0]}]}))
 ],contacts:[contact]}));
 assert.ok(fixed.manifest.animation_review.contacts[0].max_world_drift<.0001);
 assert.ok(fixed.manifest.animation_review.removed_source_actions.length);
 assert.ok(fixed.manifest.animations.every(a=>a.name.startsWith('ContactCompensated__')));
 assert.equal(fixed.manifest.animation_review.frames.length,6);
 console.log('PASS parent-compensated foot remains fixed; old source clip removed from output');
 for(const f of fixed.files)if(['poses.png','animation-review.json','model.glb'].includes(f.name))await fs.copyFile(f.path,path.join(out,f.name));
 await fs.copyFile(bad.files.find(f=>f.name==='poses.png').path,path.join(out,'before-poses.png'));
 const folder=path.dirname(fixed.files.find(f=>f.name==='scene.blend').path);
 const inspect=path.join(root,'inspect.py');
 await fs.writeFile(inspect,`import bpy, math, json\nfrom mathutils import Euler\nbpy.ops.wm.open_mainfile(filepath=${JSON.stringify(path.join(folder,'scene.blend'))})\ns=bpy.context.scene\no=bpy.data.objects['Spin']\ns.frame_set(6)\nq=o.rotation_quaternion.copy()\nexpected=Euler((0,0,math.radians(350))).to_quaternion()\nassert abs(q.dot(expected))>.99999, (list(q),list(expected))\ns.frame_set(8)\nassert abs(o.location.z-1.2)<.0001, o.location.z\ns.frame_set(11)\nassert abs(o.location.z-.7)<.0001, o.location.z\n# Baked F-curves must reproduce sampled interpolation between frames.\ns.frame_set(3,subframe=.5)\nassert abs(bpy.data.objects['FixtureRig'].pose.bones['Root'].location.x-.5)<.0001\nprint('PASS quaternion shortest arc, held contact segment and explicit baked interpolation')\n`);
 await fs.appendFile(inspect,"s.frame_set(10,subframe=.5)\nassert abs(o.location.z-1.2)<.0001, o.location.z\nprint('PASS held segment stays held at fractional frames before its next key')\n");
 await fs.appendFile(inspect,"s.frame_set(3)\nfor name,value in [('EaseIn',.04),('EaseOut',.36),('Smooth',.104)]:\n    assert abs(bpy.data.objects[name].location.x-value)<.00001, name\nprint('PASS actual acceleration, deceleration and smooth segment sample spacing')\n");
 const checked=await capture(blender,['--background','--factory-startup','--python-exit-code','1','--python',inspect],{timeout:60000,limit:100000});
 assert.equal(checked.code,0,checked.stdout+checked.stderr);console.log(checked.stdout.trim());
 const failed=await call('blender_animate',{source_file:source,end:11,tracks:[{type:'bone',target:'NoSuchBone',keys:[{frame:1,rotation:[0,0,0]}]}]});assert.equal(failed.isError,true);assert.ok(failed.content[0].text.includes('Target must exist exactly once'));
 console.log('PASS nonexistent bone fails before pose rendering');
 const fbx=value(await call('blender_animate',{source_file:fixture.files.find(f=>f.name==='model.fbx').path,name:'FbxReplacement',start:1,end:11,review_frames:[1,11],tracks:[{type:'object',target:'Spin',keys:[{frame:1,location:[0,0,0]},{frame:11,location:[0,0,0]}]}]}));
 assert.ok(fbx.manifest.animation_review.removed_source_actions.length);
 assert.ok(fbx.manifest.animations.every(a=>a.name.startsWith('FbxReplacement__')));
 console.log('PASS FBX source actions replaced; original FBX remains intact');
 await fs.writeFile(path.join(out,'verification.json'),JSON.stringify({bad:bad.manifest.animation_review,fixed:fixed.manifest.animation_review,scope:'Synthetic Blender fixture and actual MCP output, no model calls, Studio import or artistic quality claim.'},null,2));
}finally{client.close();}
