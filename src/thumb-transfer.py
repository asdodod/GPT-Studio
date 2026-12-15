"""Convert a fixed Roblox pose to a renderable Blender scene, Y-up to Z-up."""
import bpy, math, json
from mathutils import Matrix, Vector

def transfer(stage):
    s = bpy.context.scene
    axis = Matrix(((1,0,0,0),(0,0,-1,0),(0,1,0,0),(0,0,0,1)))
    def pose(p):
        return axis @ Matrix(((*p[3:6],p[0]),(*p[6:9],p[1]),(*p[9:12],p[2]),(0,0,0,1)))
    def linear(hexcolor):
        return tuple((v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4) for v in (i/255 for i in bytes.fromhex(hexcolor)))
    materials = {}
    actors = []
    for part in stage['parts']:
        shape = part['shape']
        x,y,z = part['size']
        if shape in ('Cylinder','Ball','Head'):
            if shape != 'Ball':
                bpy.ops.mesh.primitive_cylinder_add(vertices=40,radius=.5,depth=1)
                ob=bpy.context.object
                ob.data.transform(Matrix.Rotation(math.pi/2,4,'X' if shape=='Head' else 'Y'))
                for f in ob.data.polygons: f.use_smooth=len(f.vertices)==4
            else:
                bpy.ops.mesh.primitive_uv_sphere_add(segments=32,ring_count=16,radius=.5)
                ob=bpy.context.object
                for f in ob.data.polygons: f.use_smooth=True
            ob.data.transform(Matrix.Diagonal((x,y,z,1)))
        else:
            if shape=='MeshPart':
                verts,faces=part['geometry']['vertices'],part['geometry']['faces']
            elif shape in ('Wedge','WedgePart'):
                verts=[(i*x/2,j*y/2,k*z/2) for i in (-1,1) for j,k in ((-1,-1),(-1,1),(1,1))]
                faces=[(0,1,2),(5,4,3),(0,3,4,1),(1,4,5,2),(0,2,5,3)]
            else:
                verts=[(i*x/2,j*y/2,k*z/2) for i in (-1,1) for j in (-1,1) for k in (-1,1)]
                faces=[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)]
            mesh=bpy.data.meshes.new(part['name'])
            mesh.from_pydata(verts,[],faces)
            mesh.update()
            ob=bpy.data.objects.new(part['name'],mesh)
            s.collection.objects.link(ob)
        ob.name=part['name']
        if shape=='Ball' and not part.get('actor'):
            ob['studio_ball']=part['name']
        ob.matrix_world=pose(part['pose'])
        if part.get('actor') and stage.get('plate'):
            actors.append(ob)
            ob.visible_camera=False
        if shape in ('Block','Cylinder','Head','Wedge','WedgePart') and min(x,y,z)>.03:
            bevel=ob.modifiers.new('Edge light','BEVEL')
            bevel.width=min(x,y,z)*.16 if shape=='Head' else min(.045,min(x,y,z)*.055)
            bevel.segments=3
            bevel.harden_normals=True
        kind=part['material']
        key=(kind,part['color'],part['alpha'])
        if key not in materials:
            m=bpy.data.materials.new(kind+' '+part['color'])
            m.use_nodes=True
            rgba=(*linear(part['color']),1)
            m.diffuse_color=rgba
            node=m.node_tree.nodes.get('Principled BSDF')
            node.inputs['Base Color'].default_value=rgba
            node.inputs['Alpha'].default_value=part['alpha']
            node.inputs['Roughness'].default_value=.32 if kind in ('Glass','Metal','SmoothPlastic') else .58
            if kind in ('Metal','DiamondPlate','CorrodedMetal'):node.inputs['Metallic'].default_value=.75
            if kind=='Neon':
                node.inputs['Emission Color'].default_value=rgba
                node.inputs['Emission Strength'].default_value=1.1
            materials[key]=m
        ob.data.materials.append(materials[key])
    cam=bpy.data.cameras.new('Studio Camera')
    ob=bpy.data.objects.new('Studio Camera',cam)
    s.collection.objects.link(ob)
    ob.matrix_world=pose(stage['camera'])
    cam.sensor_fit='VERTICAL'
    if stage.get('shift'):
        cam.shift_x,cam.shift_y=stage['shift']
    cam.lens=cam.sensor_height/(2*math.tan(math.radians(stage['fov'])/2))
    s.camera=ob
    if actors or (stage.get('avatar') and stage.get('plate')):
        info=stage['plateInfo']
        depth=info['depth']
        if depth<=0: raise ValueError('Actor behind camera')
        h=2*depth*math.tan(math.radians(info['fov'])/2)
        bpy.ops.mesh.primitive_plane_add(size=1)
        plate=bpy.context.object
        plate.name='Studio appearance (fixed view)'
        plate.matrix_world=pose(info['camera']) @ Matrix.Translation((0,0,-depth))
        plate.scale=(h*info['aspect'],h,1)
        plate.visible_shadow=plate.visible_diffuse=plate.visible_glossy=False
        m=bpy.data.materials.new('Studio appearance')
        m.use_nodes=True
        tree=m.node_tree
        tex=tree.nodes.new('ShaderNodeTexImage')
        tex.name='Studio capture'
        tex.image=bpy.data.images.load(str(folder / 'actor.png'))
        tex.image.pack()
        mix=tree.nodes.new('ShaderNodeMixShader')
        lit=tree.nodes.new('ShaderNodeEmission')
        diffuse=tree.nodes.new('ShaderNodeBsdfDiffuse')
        balance=tree.nodes.new('ShaderNodeMixShader')
        balance.name='Scene lighting'
        balance.label='Blend Studio color with Cycles lighting'
        # A proxy intersecting the card would cast a second, displaced shadow on the face.
        balance.inputs[0].default_value=0 if stage.get('avatar') else .32
        trans=tree.nodes.new('ShaderNodeBsdfTransparent')
        tree.links.new(tex.outputs['Color'],lit.inputs['Color'])
        tree.links.new(tex.outputs['Color'],diffuse.inputs['Color'])
        tree.links.new(lit.outputs[0],balance.inputs[1])
        tree.links.new(diffuse.outputs[0],balance.inputs[2])
        tree.links.new(tex.outputs['Alpha'],mix.inputs[0])
        tree.links.new(trans.outputs[0],mix.inputs[1])
        tree.links.new(balance.outputs[0],mix.inputs[2])
        tree.links.new(mix.outputs[0],tree.nodes.get('Material Output').inputs['Surface'])
        plate.data.materials.append(m)
        ob['fixed_view']=True
    s.world.use_nodes=True
    s.world.node_tree.nodes.get('Background').inputs['Color'].default_value=(.17,.24,.43,1)
    for name,rot,power,color in [('Key',(27,-30,-28),3.4,(1,.86,.69)),('Rim',(-58,42,14),2.7,(.4,.8,1))]:
        light=bpy.data.lights.new(name,'SUN')
        light.energy=power
        light.angle=.18
        light.color=color
        lamp=bpy.data.objects.new(name,light)
        lamp.rotation_euler=tuple(math.radians(n) for n in rot)
        s.collection.objects.link(lamp)
    bpy.context.view_layer.update()

def gfx_rim(left, right, strength=.6, width=.006):
    """Two directional rim lights in linear RGB, restricted to the Studio matte."""
    import numpy as np
    mat=bpy.data.materials.get('Studio appearance')
    if not mat or not mat.use_nodes:
        raise ValueError('gfx_rim needs the fixed Studio appearance material')
    tree=mat.node_tree
    source=tree.nodes.get('Studio capture') or tree.nodes.get('Image Texture')
    if not source or not source.image:
        raise ValueError('No registered Studio capture in this scene')
    if not (0 <= strength <= 8 and .001 <= width <= .05):
        raise ValueError('Use strength 0..8 and width .001..05')
    w,h=source.image.size
    pixels=np.empty(w*h*4,dtype=np.float32)
    source.image.pixels.foreach_get(pixels)
    alpha=pixels.reshape(h,w,4)[:,:,3]
    colors=np.asarray([left,right],dtype=np.float32)
    if colors.shape!=(2,3) or not np.isfinite(colors).all() or colors.min()<0:
        raise ValueError('Expected two linear RGB triples')
    rim=np.zeros((h,w,4),dtype=np.float32)
    rim[:,:,3]=1
    # Weighted offset silhouettes approximate edge falloff without baking
    # light into the original capture or lifting the empty background.
    radius=max(1,round(width*min(w,h)))
    pad=radius*8
    padded=np.pad(alpha,pad)
    # Summed-area boxes soften wide offsets. Sampling raw alpha at a few
    # distances produces multiple stepped outlines on dark clothing.
    integral=np.pad(padded,((1,0),(1,0))).cumsum(0,dtype=np.float64).cumsum(1)
    def sample(x,y,r):
        x0,x1=x-r,x+r+1
        y0,y1=y-r,y+r+1
        return ((integral[y1:y1+h,x1:x1+w]-integral[y0:y0+h,x1:x1+w])
               -(integral[y1:y1+h,x0:x0+w]-integral[y0:y0+h,x0:x0+w]))/(2*r+1)**2
    for sign,color in zip((-1,1),colors):
        light=np.zeros_like(alpha)
        for step,weight in ((.35,.45),(.8,.26),(1.4,.15),(2.5,.09),(4,.05)):
            dx=max(1,round(radius*step))
            for dy in (0,dx,round(-.35*dx)):
                x,y=pad+sign*dx,pad+dy
                light+=np.maximum(0,alpha-sample(x,y,round(dx*.68)))*(weight/3)
        rim[:,:,:3]+=light[:,:,None]*color
    texture=tree.nodes.get('Edge light')
    if not texture:
        texture=tree.nodes.new('ShaderNodeTexImage')
        texture.name='Edge light'
        texture.image=bpy.data.images.new('Edge light',width=w,height=h,float_buffer=True)
        texture.image.colorspace_settings.name='Non-Color'
        add=tree.nodes.new('ShaderNodeMixRGB')
        add.name='Rim strength'
        add.blend_type='ADD'
        emission=next(n for n in tree.nodes if n.type=='EMISSION')
        tree.links.new(emission.inputs['Color'].links[0].from_socket,add.inputs[1])
        tree.links.new(texture.outputs['Color'],add.inputs[2])
        tree.links.new(add.outputs[0],emission.inputs['Color'])
    rim[:,:,:3]*=max(1,strength)
    texture.image.pixels.foreach_set(rim.ravel())
    texture.image.update()
    texture.image.pack()
    tree.nodes['Rim strength'].inputs[0].default_value=min(1,strength)

def avatar_lighting(scene, stage, palette):
    """Editable studio lighting for standalone portraits, derived from the actual outfit."""
    import colorsys
    import numpy as np
    src=bpy.data.materials['Studio appearance'].node_tree.nodes['Studio capture'].image
    pixels=np.empty(src.size[0]*src.size[1]*4,dtype=np.float32)
    src.pixels.foreach_get(pixels)
    pixels=pixels.reshape(-1,4)
    rgb=pixels[pixels[:,3]>.9,:3]
    if not len(rgb):
        raise ValueError('Cannot light a transparent avatar')
    if palette:
        colors=[tuple((channel/255)**2.2 for channel in bytes.fromhex(code[1:])) for code in palette]
    else:
        # Use chromatic pixels rather than averaging dark hair and white cloth into gray.
        srgb=rgb**(1/2.2)
        contrast=srgb.max(axis=1)-srgb.min(axis=1)
        chroma=srgb[contrast>max(.26,np.percentile(contrast,70))]
        hue=colorsys.rgb_to_hsv(*chroma.mean(axis=0))[0] if len(chroma)>len(rgb)*.025 else .08
        colors=[tuple(c**2.2 for c in colorsys.hsv_to_rgb((hue+shift)%1,.85,1)) for shift in (.47,.64)]
    left,right=colors
    gfx_rim(left,right,.92,.005)
    tree=scene.world.node_tree
    link=tree.links.new
    def node(kind,x,y):
        n=tree.nodes.new('ShaderNode'+kind)
        n.location=(x,y)
        return n
    coord=node('TexCoord',-1250,0)
    split=node('SeparateXYZ',-1050,120)
    link(coord.outputs['Window'],split.inputs[0])
    hue=node('ValToRGB',-820,240)
    hue.name='Backdrop palette'
    for stop,color in zip(hue.color_ramp.elements,colors):
        stop.color=(*color,1)
    link(split.outputs[0],hue.inputs[0])
    distance=node('VectorMath',-1040,-130)
    distance.operation='DISTANCE'
    distance.inputs[1].default_value=(.48,.58,0)
    link(coord.outputs['Window'],distance.inputs[0])
    pool=node('ValToRGB',-820,-130)
    pool.name='Falloff'
    pool.color_ramp.interpolation='EASE'
    pool.color_ramp.elements[1].position=.73
    pool.color_ramp.elements[0].color=(1,1,1,1)
    pool.color_ramp.elements[1].color=(.015,.022,.06,1)
    link(distance.outputs['Value'],pool.inputs[0])
    mix=node('MixRGB',-470,0)
    mix.blend_type='MULTIPLY'
    mix.inputs[0].default_value=1
    link(hue.outputs[0],mix.inputs[1])
    link(pool.outputs[0],mix.inputs[2])
    bg=tree.nodes.get('Background')
    link(mix.outputs[0],bg.inputs[0])
    brightness=float(rgb.mean())
    bg.inputs[1].default_value=max(.21,1.32-brightness*1.6)
    scene.view_settings.view_transform='AgX'
    scene.view_settings.look='AgX - Medium High Contrast'
    for n in bpy.data.materials['Studio appearance'].node_tree.nodes:
        if n.type=='EMISSION':
            n.inputs['Strength'].default_value=1.78
    stage['avatar']['lighting']='palette' if palette else 'outfit'

def blockout_groups():
    """Connected runs of imported balls. These are review candidates, never automatic edits."""
    groups={}
    for ob in bpy.context.scene.objects:
        if ob.type=='MESH' and 'studio_ball' in ob and not ob.hide_render and ob.visible_camera:
            groups.setdefault(ob['studio_ball'],[]).append(ob)
    for name,objects in groups.items():
        if len(objects)<8: continue
        # Use the enclosing radius for stretched ellipsoids. Keep separate copies apart.
        points=[o.matrix_world.translation for o in objects]
        radii=[max(o.dimensions)*.5 for o in objects]
        unseen=set(range(len(objects)))
        for i in range(len(objects)):
            if i not in unseen: continue
            unseen.remove(i)
            connected=[i]
            for j in connected:
                near=[k for k in unseen if (points[j]-points[k]).length_squared <= (radii[j]+radii[k])**2]
                unseen.difference_update(near)
                connected.extend(near)
            if len(connected)>=8:
                yield [objects[k] for k in sorted(connected)]

def sculpt_blockout(objects, resolution=120, smooth=16):
    """Create an editable, single-material sculpt base from explicitly selected posed volumes."""
    objects=list(dict.fromkeys(objects))
    if not 2<=len(objects)<=256 or any(o.type!='MESH' or o.hide_render or not o.visible_camera or
            o.parent or o.animation_data or o.data.shape_keys or o.modifiers for o in objects):
        raise ValueError('Select 2–256 visible static base meshes without modifiers, parents or animation')
    if not (48<=resolution<=192 and 0<=smooth<=60):
        raise ValueError('Use resolution 48–192 and smooth 0–60')
    if sum(len(o.data.vertices) for o in objects)>300000:
        raise ValueError('Use low resolution blockout volumes')
    bpy.context.view_layer.update()
    verts,faces=[],[]
    for o in objects:
        start=len(verts)
        verts.extend(o.matrix_world @ v.co for v in o.data.vertices)
        faces.extend(tuple(start+i for i in f.vertices) for f in o.data.polygons)
    if not faces: raise ValueError('Empty blockout')
    low=Vector(tuple(min(v[i] for v in verts) for i in range(3)))
    high=Vector(tuple(max(v[i] for v in verts) for i in range(3)))
    center=(high+low)*.5
    if min(high-low)<1e-5: raise ValueError('Flat blockout')
    mesh=bpy.data.meshes.new(objects[0].name+' surface')
    mesh.from_pydata([v-center for v in verts],[],faces)
    mesh.update()
    body=bpy.data.objects.new(mesh.name,mesh)
    bpy.context.scene.collection.objects.link(body)
    body.location=center
    if objects[0].active_material: mesh.materials.append(objects[0].active_material.copy())
    remesh=body.modifiers.new('Continuous skin','REMESH')
    remesh.mode='VOXEL'
    remesh.voxel_size=max(high-low)/resolution
    remesh.use_smooth_shade=True
    if smooth:
        relax=body.modifiers.new('Blend transitions','SMOOTH')
        relax.factor=.95
        relax.iterations=int(smooth)
    bpy.context.view_layer.update()
    if not body.evaluated_get(bpy.context.evaluated_depsgraph_get()).data.polygons:
        raise ValueError('Empty remesh. Select one contiguous form at a time.')
    for ob in objects:
        ob.hide_render=ob.hide_viewport=True
        ob['sculpt_source_for']=body.name
    return body

def gfx_passes(objects, start, depth):
    """Request an aligned object matte, AO and distance fade from this one render."""
    s=bpy.context.scene
    names=list(dict.fromkeys(o.name for o in objects if o.type=='MESH' and not o.hide_render and o.visible_camera))
    if not names or len(names)>256 or any(',' in n for n in names):
        raise ValueError('Select 1–256 visible meshes with comma-free names')
    if not (0<=start<100000 and .01<=depth<=100000):
        raise ValueError('Specify mist start and positive depth in scene units')
    s['gfx_pass_settings']=json.dumps([names,start,depth])

def setup_passes(s):
    names,start,depth=json.loads(s['gfx_pass_settings'])
    layer=bpy.context.view_layer
    layer.use_pass_mist=layer.use_pass_ambient_occlusion=layer.use_pass_cryptomatte_object=True
    layer.cycles.denoising_store_passes=True
    if not s.world: s.world=bpy.data.worlds.new('World')
    s.world.mist_settings.start=start
    s.world.mist_settings.depth=depth
    s.world.mist_settings.falloff='LINEAR'
    if hasattr(s,'compositing_node_group'):
        tree=s.compositing_node_group
        if not tree:
            tree=bpy.data.node_groups.new('GFX passes','CompositorNodeTree')
            s.compositing_node_group=tree
            tree.interface.new_socket(name='Image',in_out='OUTPUT',socket_type='NodeSocketColor')
            out=tree.nodes.new('NodeGroupOutput')
            beauty=tree.nodes.new('CompositorNodeRLayers')
            tree.links.new(beauty.outputs['Image'],out.inputs[0])
    else:
        s.use_nodes=True
        tree=s.node_tree
    def node(kind):
        n=tree.nodes.new('CompositorNode'+kind)
        return n
    link=tree.links.new
    layer.update_render_passes()
    source=node('RLayers')
    crypto=node('CryptomatteV2')
    crypto.source='RENDER'
    crypto.scene=s
    crypto.layer_name=layer.name+'.CryptoObject'
    crypto.matte_id=','.join(names)
    for key in ['AO','Mist','Subject']:
        if key=='Subject':
            result=crypto.outputs['Matte']
        else:
            clean=node('Denoise')
            link(source.outputs['Ambient Occlusion' if key=='AO' and not source.outputs.get('AO') else key],clean.inputs['Image'])
            for attr in ['Normal','Albedo']:
                link(source.outputs['Denoising '+attr],clean.inputs[attr])
            result=clean.outputs[0]
        f=node('OutputFile')
        if hasattr(f.format,'media_type'): f.format.media_type='IMAGE'
        f.format.file_format='PNG'
        f.format.color_mode='RGB'
        f.format.color_depth='8'
        if hasattr(f,'save_as_render'): f.save_as_render=False
        dest=str(folder/key)
        if hasattr(f,'file_output_items'):
            f.directory=dest
            f.file_name=key
            f.file_output_items.clear()
            slot=f.file_output_items.new('RGBA',key)
            slot.save_as_render=False
        else:
            f.base_path=dest
            f.file_slots[0].path=key
            f.file_slots[0].save_as_render=False
        link(result,f.inputs[0])

def glow(s, strength):
    if hasattr(s,'compositing_node_group'):
        tree=bpy.data.node_groups.new('GFX bloom','CompositorNodeTree')
        s.compositing_node_group=tree
        tree.interface.new_socket(name='Image',in_out='OUTPUT',socket_type='NodeSocketColor')
        out=tree.nodes.new('NodeGroupOutput')
    else:
        s.use_nodes=True
        tree=s.node_tree
        tree.nodes.clear()
        out=tree.nodes.new('CompositorNodeComposite')
    src=tree.nodes.new('CompositorNodeRLayers')
    g=tree.nodes.new('CompositorNodeGlare')
    if g.inputs.get('Type'):g.inputs['Type'].default_value='Fog Glow'
    else:g.glare_type='FOG_GLOW'
    if g.inputs.get('Strength'):
        g.inputs['Strength'].default_value=strength
        g.inputs['Threshold'].default_value=1.4
        g.inputs['Size'].default_value=.3
    else:
        g.threshold=1.4
        g.mix=strength-1
    src.location=(-400,0)
    out.location=(320,0)
    tree.links.new(src.outputs['Image'],g.inputs['Image'])
    tree.links.new(g.outputs['Image'],out.inputs['Image'])
