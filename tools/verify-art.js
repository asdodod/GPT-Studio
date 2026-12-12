import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { McpClient } from '../src/mcp-client.js';
const data=path.resolve('.data/art-verification'); await fs.mkdir(data,{recursive:true});
const cli=new McpClient(process.execPath,[path.resolve('src/assets-mcp.js')],{env:{...process.env,STUDIO_CODEX_DATA:data}});
const results={};
async function call(key,name,args){const r=await cli.request('tools/call',{name,arguments:args},300000); assert.ok(!r.isError,JSON.stringify(r));const value=JSON.parse(r.content[0].text);results[key]=value;await fs.writeFile(path.join(data,'results.json'),JSON.stringify(results,null,2));console.log('PASS '+key+' '+value.job_id);return value;}
try {
 await cli.connect();
 await call('svg','svg_icon',{name:'Original navigation',svg:'<svg viewBox="0 0 64 64"><path d="M32 7 53 17 49 41 32 57 15 41 11 17Z" fill="#182936" stroke="#5ac8fa" stroke-width="3"/><path d="M23 32h18M32 23v18" stroke="#eff6ff" stroke-width="4" stroke-linecap="round"/></svg>'});
 const icon=await call('icon','blender_render_icon',{name:'Original shield',symbol:'shield'});
 await call('character','blender_render_icon',{name:'Original character',kind:'character'});
 const rig=await call('rig','blender_build',{name:'Original two-bone test rig',python:`import bpy, math
bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete(use_global=False)
bpy.ops.object.armature_add(); rig=bpy.context.object; rig.name='DemoRig'
bpy.ops.object.mode_set(mode='EDIT'); root=rig.data.edit_bones[0]; root.name='Root'; root.head=(0,0,0); root.tail=(0,0,1)
arm=rig.data.edit_bones.new('Arm'); arm.head=(0,0,1); arm.tail=(0,0,2.5); arm.parent=root
bpy.ops.object.mode_set(mode='OBJECT')
bpy.ops.mesh.primitive_cube_add(size=1,location=(0,0,1.75)); mesh=bpy.context.object; mesh.name='ArmMesh'; mesh.scale=(.45,.45,1.5); bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
group=mesh.vertex_groups.new(name='Arm'); group.add(list(range(len(mesh.data.vertices))),1,'REPLACE'); modifier=mesh.modifiers.new('Skin','ARMATURE'); modifier.object=rig
bpy.ops.object.camera_add(location=(4,-6,3)); camera=bpy.context.object
from mathutils import Vector
camera.rotation_euler=(Vector((0,0,1))-camera.location).to_track_quat('-Z','Y').to_euler(); bpy.context.scene.camera=camera
bpy.ops.object.light_add(type='AREA',location=(2,-3,5)); bpy.context.object.data.energy=700; bpy.context.object.data.size=5
scene=bpy.context.scene; scene.render.engine='CYCLES'; scene.cycles.samples=8; scene.render.resolution_x=256;scene.render.resolution_y=256; scene.render.resolution_percentage=100`});
 const animated=await call('animation','blender_animate',{name:'Arm wave',source_file:rig.files.find(f=>f.name==='model.glb').path,start:1,end:61,fps:30,tracks:[{type:'bone',target:'Arm',keys:[{frame:1,rotation:[0,0,0]},{frame:16,rotation:[.65,0,0]},{frame:31,rotation:[-.65,0,0]},{frame:46,rotation:[.65,0,0]},{frame:61,rotation:[0,0,0]}]}]});
 const glb=await fs.readFile(animated.files.find(f=>f.name==='model.glb').path);const j=JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)).toString());
 assert.ok(j.animations?.some(a=>a.channels.length>0)); assert.ok(j.skins?.[0]?.joints.length>=2); assert.ok(animated.manifest.rigs.some(r=>r.bones.includes('Arm')));
 await fs.mkdir('artifacts/art',{recursive:true});
 for(const [name,r] of Object.entries(results)){const file=r.files.find?.(f=>f.name==='preview.png')?.path || (r.folder&&path.join(r.folder,'preview.png'));if(file)await fs.copyFile(file,`artifacts/art/${name}.png`);}
 await fs.copyFile(animated.files.find(f=>f.name==='model.glb').path,'artifacts/art/animation.glb');
 // Round-trip the baked FBX through a fresh Blender process, not merely check file existence.
 const imported=await call('fbxRoundtrip','blender_build',{name:'FBX roundtrip',python:`import bpy
bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
bpy.ops.import_scene.fbx(filepath=${JSON.stringify(animated.files.find(f=>f.name==='model.fbx').path)})
assert any(o.type=='ARMATURE' and o.animation_data and o.animation_data.action for o in bpy.context.scene.objects), 'Missing baked rig action'
rig=next(o for o in bpy.context.scene.objects if o.type=='ARMATURE');bone=rig.pose.bones['Arm']
bpy.context.scene.frame_set(1);a=bone.matrix.copy();bpy.context.scene.frame_set(16);b=bone.matrix.copy()
assert any(abs(a[i][j]-b[i][j])>.001 for i in range(4) for j in range(4)), 'Baked FBX has no bone motion'
bpy.ops.object.camera_add(location=(4,-6,3)); camera=bpy.context.object
from mathutils import Vector
camera.rotation_euler=(Vector((0,0,1))-camera.location).to_track_quat('-Z','Y').to_euler();bpy.context.scene.camera=camera
scene=bpy.context.scene;scene.render.engine='CYCLES';scene.cycles.samples=4;scene.render.resolution_x=128;scene.render.resolution_y=128;scene.render.resolution_percentage=100`});
 assert.ok(imported.manifest.animations.length);console.log('ART_VERIFICATION_PASSED');
} finally {cli.close();}
