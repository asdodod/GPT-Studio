import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveRenderStyle, renderRig } from './render-style.js';
const animationPython = await fs.readFile(new URL('./animation-author.py', import.meta.url), 'utf8');
export const ANIMATION_INTERPOLATION = ['LINEAR','CONSTANT','SMOOTH','EASE_IN','EASE_OUT'];

export async function sourceAsset(data, file) {
  if (typeof file !== 'string' || !/\.(glb|fbx)$/i.test(file)) throw new Error('Use a local GLB or FBX asset');
  const root = await fs.realpath(data), source = await fs.realpath(path.resolve(data, file));
  if (!/\.(glb|fbx)$/i.test(source)) throw new Error('Resolved source must be GLB or FBX');
  const relative = path.relative(root, source);
  if (!relative || relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) throw new Error('Source must be inside GPT Studio data or attached files');
  const stat = await fs.stat(source);
  if (!stat.isFile() || stat.size > 128 * 1024 * 1024) throw new Error('Source must be a file under 128 MB');
  return source;
}

const setup = `
import bpy, math, os
from mathutils import Vector, Euler
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
def material(name, color, metal=0, rough=.34):
    m=bpy.data.materials.new(name); m.diffuse_color=(*color,1); m.use_nodes=True
    p=m.node_tree.nodes.get('Principled BSDF'); p.inputs['Base Color'].default_value=(*color,1)
    p.inputs['Metallic'].default_value=metal; p.inputs['Roughness'].default_value=rough
    return m
def cube(name, loc, scale, mat, bevel=.06):
    bpy.ops.mesh.primitive_cube_add(size=1,location=loc); o=bpy.context.object; o.name=name
    o.scale=scale; bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    o.data.materials.append(mat)
    b=o.modifiers.new('Soft machined edges','BEVEL'); b.width=bevel; b.segments=3
    o.modifiers.new('Weighted normals','WEIGHTED_NORMAL')
    return o
def import_asset(file):
    if file.lower().endswith('.glb'): bpy.ops.import_scene.gltf(filepath=file)
    else: bpy.ops.import_scene.fbx(filepath=file)
    # Importers may create Blender-only bone display widgets. They are not asset geometry.
    widgets=set()
    for rig in bpy.context.scene.objects:
        if rig.type=='ARMATURE':
            for bone in rig.pose.bones:
                if bone.custom_shape: widgets.add(bone.custom_shape); bone.custom_shape=None
    for widget in widgets: bpy.data.objects.remove(widget,do_unlink=True)
def studio_camera(lights=None, exposure=0, bounds=None):
    scene=bpy.context.scene; scene.render.engine='CYCLES'; scene.cycles.samples=32
    scene.cycles.use_denoising=True; scene.render.film_transparent=True
    scene.render.image_settings.color_mode='RGBA'; scene.render.image_settings.file_format='PNG'
    scene.render.resolution_x=512; scene.render.resolution_y=512; scene.render.resolution_percentage=100
    scene.world.color=(.12,.12,.12)
    meshes=[o for o in scene.objects if o.type=='MESH' and not o.hide_render]
    if not meshes: raise ValueError('No visible mesh to render')
    points=bounds or [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
    lo=Vector(tuple(min(p[i] for p in points) for i in range(3))); hi=Vector(tuple(max(p[i] for p in points) for i in range(3)))
    center=(lo+hi)*.5; extent=max((hi-lo).length, .1)
    bpy.ops.object.camera_add(location=center+Vector((.65,-1,.48))*extent)
    camera=bpy.context.object; camera.name='IconCamera'; camera.rotation_euler=(center-camera.location).to_track_quat('-Z','Y').to_euler()
    camera.data.type='ORTHO'; camera.data.ortho_scale=extent*1.12; scene.camera=camera
    # Fit the actual projected bounds, rather than the diagonal sphere.
    bpy.context.view_layer.update(); inverse=camera.matrix_world.inverted()
    projected=[inverse @ p for p in points]
    camera.data.ortho_scale=max(max(p.x for p in projected)-min(p.x for p in projected), max(p.y for p in projected)-min(p.y for p in projected))*1.24
    if lights is None: lights=[[(-.8,-1,1.4),950,(.86,.94,1),1.1],[(1,-.2,.5),500,(.6,.75,1),1.4],[(.2,.9,1),1200,(1,.7,.4),.9]]
    for index,(delta,power,color,size) in enumerate(lights):
        bpy.ops.object.light_add(type='AREA', location=center+Vector(delta)*extent)
        light=bpy.context.object; light.name='RenderLight_'+str(index); light.data.energy=power*extent*extent/16
        light.data.color=color; light.data.shape='DISK'; light.data.size=extent*size
        light.rotation_euler=(center-light.location).to_track_quat('-Z','Y').to_euler()
    scene.view_settings.view_transform='AgX'
    scene.view_settings.exposure=exposure
`;

export function renderIconScript({ kind = 'icon', symbol = 'shield', color = '#38bdf8', source_file, size = 512, render_style = {} } = {}) {
  if (!['icon', 'character'].includes(kind) || !['shield', 'play', 'crate'].includes(symbol)) throw new Error('Unsupported icon kind or symbol');
  if (!/^#[\da-f]{6}$/i.test(color) || ![512, 1024].includes(size)) throw new Error('Use a hex color and size 512 or 1024');
  const rgb = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255);
  const style = resolveRenderStyle(render_style), rig = renderRig(style);
  return setup + `
base=material('Anodized slate',(.035,.055,.085),.65,.27)
accent=material('Accent',${JSON.stringify(rgb)},.45,.25)
edge=material('Brushed alloy',(.56,.63,.7),.8,.23)
skin=material('Warm porcelain',(.68,.48,.3),.05,.4)
source=${JSON.stringify(source_file || '')}
if source: import_asset(source)
elif ${JSON.stringify(kind)}=='character':
    cube('Torso',(0,0,2.6),(1.55,.72,1.5),base,.09)
    cube('Chest plate',(0,-.4,2.75),(1.25,.12,.94),accent,.045)
    cube('Belt',(0,-.02,1.94),(1.62,.8,.18),edge,.025)
    cube('Head',(0,0,3.83),(.98,.88,.98),skin,.12)
    cube('Helmet',(0,.02,4.17),(1.12,1,.5),base,.13)
    cube('Visor',(0,-.49,3.98),(.94,.13,.28),accent,.055)
    for side in [-1,1]:
        arm=cube('Arm_'+str(side),(side*1.03,0,2.62),(.5,.68,1.44),base,.07); arm.rotation_euler[1]=side*-.12
        cube('Glove_'+str(side),(side*1.12,-.03,1.83),(.52,.72,.38),edge,.065)
        cube('Leg_'+str(side),(side*.41,0,1.05),(.69,.7,1.56),base,.07)
        cube('Kneepad_'+str(side),(side*.41,-.4,1.12),(.5,.16,.5),accent,.055)
        cube('Boot_'+str(side),(side*.41,-.16,.26),(.75,1,.38),edge,.065)
elif ${JSON.stringify(symbol)}=='shield':
    vertices=[(-1,0,1.2),(1,0,1.2),(.85,0,-.45),(0,0,-1.25),(-.85,0,-.45)]
    mesh=bpy.data.meshes.new('Shield'); mesh.from_pydata(vertices,[],[(0,4,3,2,1)]); mesh.update()
    o=bpy.data.objects.new('Shield',mesh); bpy.context.collection.objects.link(o); o.data.materials.append(base)
    s=o.modifiers.new('Solid metal','SOLIDIFY'); s.thickness=.3
    b=o.modifiers.new('Rounded edge','BEVEL'); b.width=.09; b.segments=4
    o.modifiers.new('Weighted normals','WEIGHTED_NORMAL')
    cube('Vertical inlay',(0,-.22,.18),(.2,.16,1.35),accent,.04)
    cube('Horizontal inlay',(0,-.23,.35),(1.12,.16,.2),accent,.04)
elif ${JSON.stringify(symbol)}=='play':
    m=bpy.data.meshes.new('Triangle'); m.from_pydata([(-.7,0,-1),(-.7,0,1),(1,0,0)],[],[(0,1,2)]); m.update()
    o=bpy.data.objects.new('Play',m); bpy.context.collection.objects.link(o); o.data.materials.append(accent)
    s=o.modifiers.new('Depth','SOLIDIFY'); s.thickness=.3
    b=o.modifiers.new('Soft bevel','BEVEL'); b.width=.12; b.segments=5
else:
    cube('Case',(0,0,0),(1.8,1.25,1.55),base,.13)
    for x in [-.65,.65]: cube('Reinforcement',(x,-.03,0),(.2,1.4,1.7),edge,.04)
    cube('Lock',(0,-.7,.15),(.45,.12,.55),accent,.04)
studio_camera(lights=${JSON.stringify(rig.lights)}, exposure=${rig.exposure})
import json
GPT_STUDIO_RENDER_OPTIONS=json.loads(${JSON.stringify(JSON.stringify(style))})
bpy.context.scene.render.resolution_x=${size}; bpy.context.scene.render.resolution_y=${size}
ICON_SIZES=[128,256,512]
`;
}

export function animateScript({ source_file, tracks, fps = 30, start = 1, end = 60, loop = false, name = 'Motion', contacts = [], review_frames }) {
  if (!source_file || !Number.isInteger(fps) || fps < 1 || fps > 120 || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end - start > 3600) throw new Error('Invalid animation timing');
  if (!Array.isArray(tracks) || !tracks.length || tracks.length > 100) throw new Error('Provide 1–100 object or bone tracks');
  if ((end-start+1)*tracks.length>40000) throw new Error('Animation exceeds 40000 baked target frames; shorten the clip or split tracks');
  if (typeof loop!=='boolean' || typeof name!=='string' || !name.trim() || name.length>100) throw new Error('Invalid animation name or loop');
  const vector=(v,scale=false)=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<=10000&&(!scale||n>0));
  const targetValid=t=>t&&['object','bone'].includes(t.type)&&typeof t.target==='string'&&t.target.length>0&&t.target.length<=120&&(t.armature===undefined||(t.type==='bone'&&typeof t.armature==='string'&&t.armature.length>0&&t.armature.length<=120));
  let count = 0; const seen = new Set();
  for (const track of tracks) {
    if (!targetValid(track) || !Array.isArray(track.keys) || !track.keys.length || track.keys.length > 500 || (track.interpolation!==undefined&&!ANIMATION_INTERPOLATION.includes(track.interpolation))) throw new Error('Invalid animation track');
    // A qualified and an unqualified track could resolve to the same bone.
    const overlapping=tracks.some(other=>other!==track&&other.type===track.type&&other.target===track.target&&(!other.armature||!track.armature||other.armature===track.armature));
    const id = JSON.stringify([track.type,track.armature,track.target]); if (seen.has(id)||overlapping) throw new Error('Duplicate animation track'); seen.add(id);
    let previous = -1;
    for (const key of track.keys) {
      if (++count > 5000 || !key || !Number.isInteger(key.frame) || key.frame < start || key.frame > end || key.frame <= previous) throw new Error('Keyframes must be ordered and inside the clip');
      previous = key.frame;
      if (key.rotation===undefined&&key.location===undefined&&key.scale===undefined) throw new Error('Empty keyframe');
      if (key.interpolation!==undefined&&!ANIMATION_INTERPOLATION.includes(key.interpolation)) throw new Error('Invalid interpolation');
      for (const property of ['rotation','location','scale']) if (key[property]!==undefined&&!vector(key[property],property==='scale')) throw new Error('Invalid transform');
    }
  }
  if(!Array.isArray(contacts)||contacts.length>16||contacts.some(c=>!targetValid(c)||!Number.isInteger(c.start)||!Number.isInteger(c.end)||c.start<start||c.end>end||c.end<=c.start||!Number.isFinite(c.tolerance)||c.tolerance<=0||c.tolerance>10000||(c.point!==undefined&&!vector(c.point)))) throw new Error('Invalid contact interval, target, point or tolerance');
  const frames=review_frames??[...new Set(Array.from({length:6},(_,i)=>Math.round(start+(end-start)*i/5)))];
  if(!Array.isArray(frames)||frames.length<2||frames.length>6||frames.some((f,i)=>!Number.isInteger(f)||f<start||f>end||i>0&&f<=frames[i-1]))throw new Error('Use 2–6 ascending review frames inside the clip');
  const config={source_file,tracks,fps,start,end,loop,name,contacts,review_frames:frames};
  return setup+'\nimport json\nCONFIG=json.loads('+JSON.stringify(JSON.stringify(config))+')\n'+animationPython;
}
