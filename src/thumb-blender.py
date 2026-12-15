"""Local GFX render. Run a new scene or a revision of a chat-local .blend."""
import bpy, sys, json, math
from pathlib import Path

folder = Path(__file__).resolve().parent
width, height, quality, mode = sys.argv[sys.argv.index('--') + 1:]
if mode == 'new':
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.world = bpy.data.worlds.new('World')
config=json.loads((folder / 'input.json').read_text(encoding='utf8'))
exec((folder / 'transfer.py').read_text(encoding='utf8'))
stage=config['stage']
if stage:
    transfer(stage)
    if stage.get('avatar') and config.get('effect'):
        exec((folder/'action.py').read_text(encoding='utf8'),
             dict(gfx_rim=gfx_rim,stage=stage,config=config))
        stage['avatar']['effect']=config['effect']
    elif stage.get('avatar') and config.get('portraitLight'):
        avatar_lighting(bpy.context.scene,stage,config.get('palette'))
    bpy.context.scene['gfx_transfer']=json.dumps(dict(imported=len(stage['parts']),missing=stage['missing'],examples=stage['examples'],meshIssues=stage.get('meshIssues',[]),fixedView=bool(stage.get('plate')),plateError=stage.get('plateError'),avatar=stage.get('avatar')))
def framing():
    s=bpy.context.scene
    return tuple(v for row in s.camera.matrix_world for v in row)+(s.camera.data.lens,s.camera.data.shift_x,s.camera.data.shift_y)
locked=framing() if bpy.context.scene.camera and bpy.context.scene.camera.get('fixed_view') else None
if config.get('bloom') is not None:
    s=bpy.context.scene
    if config['bloom']>0: glow(s,config['bloom'])
    elif hasattr(s,'compositing_node_group'): s.compositing_node_group=None
    else: s.use_nodes=False
art = folder / 'art.py'
exec(compile(art.read_text(encoding='utf8'), str(art), 'exec'),
     {'__name__': '__main__', 'bpy': bpy, 'OUTPUT_DIR': str(folder),
      'blockout_groups':blockout_groups, 'sculpt_blockout':sculpt_blockout, 'gfx_passes':gfx_passes,
      'gfx_rim':gfx_rim})
scene = bpy.context.scene
if not scene.camera:
    raise ValueError('Assign scene.camera before rendering')
bpy.context.view_layer.update()
if locked and framing()!=locked:
    raise ValueError('Camera-locked actor. Transfer from Studio again using the new camera.')
scene.render.engine = 'CYCLES'
scene.cycles.samples = 6 if quality == 'draft' else 32
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 5
scene.render.resolution_x = int(width)
scene.render.resolution_y = int(height)
scene.render.resolution_percentage = 100
scene.render.pixel_aspect_x = scene.render.pixel_aspect_y = 1
scene.render.use_border = False
scene.render.use_multiview = False
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGBA'
scene.render.image_settings.color_depth = '8'
scene.render.filepath = str(folder / 'render.png')
bpy.context.view_layer.update()

# Inspect true rectangular base meshes, including rotated sets and pre-bevel boxes.
# Deliberate joins may be flagged. Ignore mere face contact and non-box shapes.
from mathutils import Vector
def review():
    boxes, examples = [], []
    skipped = 0
    for o in scene.objects:
        if o.type != 'MESH' or o.hide_render:
            continue
        if len(o.data.vertices) != 8 or len(boxes) >= 1200:
            skipped += 1
            continue
        # Evaluated bounds include modifiers. Derive corners from the raw mesh.
        vertices={tuple(v.co) for v in o.data.vertices}
        coords=[sorted(set(row)) for row in zip(*vertices)]
        if len(vertices)!=8 or any(len(axis)!=2 for axis in coords):
            skipped += 1
            continue
        corners = [o.matrix_world @ Vector((x,y,z)) for x in coords[0] for y in coords[1] for z in coords[2]]
        box = [o.name, (corners[0]+corners[7])*.5, [], []]
        for i,(low,high) in enumerate(coords):
            edge = o.matrix_world.to_3x3().col[i] * (high-low)
            box[2].append(edge.normalized())
            box[3].append(edge.length*.5)
        if min(box[3]) < 1e-6 or any(abs(box[2][a].dot(box[2][b])) > 1e-5 for a,b in ((0,1),(0,2),(1,2))):
            skipped += 1
            continue
        boxes.append((min(p.x for p in corners),max(p.x for p in corners),box))
    boxes.sort(key=lambda item:item[0])
    pairs = hits = 0
    limited = False
    for i,(_,end,a) in enumerate(boxes):
        for start,_,b in boxes[i+1:]:
            if start >= end-1e-5: break
            if pairs >= 30000:
                limited = True
                break
            pairs += 1
            delta = a[1]-b[1]
            axes = a[2]+b[2]+[u.cross(v) for u in a[2] for v in b[2]]
            depth = math.inf
            for axis in axes:
                if axis.length_squared < 1e-9: continue
                axis = axis.normalized()
                reach = sum(abs(axis.dot(u))*r for obj in (a,b) for u,r in zip(obj[2],obj[3]))
                depth = min(depth,reach-abs(delta.dot(axis)))
                if depth <= 1e-4: break
            if depth > 1e-4:
                hits += 1
                if len(examples)<10: examples.append([a[0],b[0],round(depth,5)])
        if limited: break
    return dict(baseBoxes=len(boxes),skippedMeshes=skipped,pairLimitReached=limited,
                overlapCandidates=hits,examples=examples,
                lights=sum(o.type=='LIGHT' and not o.hide_render for o in scene.objects))
report = review()
report['ballClusters']=[dict(first=g[0].name,count=len(g)) for g in blockout_groups()][:16]
if 'gfx_transfer' in scene:
    report['transfer']=json.loads(scene['gfx_transfer'])
bpy.ops.wm.save_as_mainfile(filepath=str(folder / 'scene.blend'), compress=True)
# Build export nodes after saving. The next revision must never write to the previous render folder.
if 'gfx_pass_settings' in scene:
    setup_passes(scene)
    report['passes']=True
bpy.ops.render.render(write_still=True)
(folder / 'review.json').write_text(json.dumps(report), encoding='utf8')
