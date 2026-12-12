# Original render-only finishing. Runs inside Blender after clean model export.
import numpy as np

def gpt_render_materials(options):
    restored, copies = [], {}
    if not options.get('gloss'):
        return restored, copies
    for obj in bpy.context.scene.objects:
        if obj.type != 'MESH':
            continue
        for slot in obj.material_slots:
            original = slot.material
            if original is None:
                continue
            if original not in copies:
                copied = original.copy()
                copies[original] = copied
                if copied.use_nodes:
                    for node in copied.node_tree.nodes:
                        if node.type == 'BSDF_PRINCIPLED':
                            roughness = node.inputs.get('Roughness')
                            for link in list(roughness.links):
                                copied.node_tree.links.remove(link)
                            roughness.default_value = .17 if options['preset'] == 'vivid' else .3
            restored.append((slot, original))
            slot.material = copies[original]
    return restored, copies

def gpt_restore_materials(state):
    restored, copies = state
    for slot, original in restored:
        slot.material = original
    for copied in copies.values():
        bpy.data.materials.remove(copied)

def gpt_blur(values, radius):
    # Separable bounded Gaussian, zero padding (no wrapping across the image).
    radius = max(1, int(radius))
    weights = np.exp(-.5 * (np.arange(-radius, radius+1) / max(radius/2, 1)) ** 2)
    weights /= weights.sum()
    result = values
    for axis in (0, 1):
        padding = [(0,0)] * result.ndim
        padding[axis] = (radius, radius)
        padded = np.pad(result, padding)
        blurred = np.zeros_like(result)
        for i, weight in enumerate(weights):
            region = [slice(None)] * result.ndim
            region[axis] = slice(i, i+result.shape[axis])
            blurred += padded[tuple(region)] * weight
        result = blurred
    return result

def gpt_dilate(values, radius):
    padded = np.pad(values, radius)
    out = values.copy()
    height, width = values.shape
    for y in range(-radius, radius+1):
        for x in range(-radius, radius+1):
            if x*x+y*y <= radius*radius:
                out = np.maximum(out, padded[radius+y:radius+y+height, radius+x:radius+x+width])
    return out

def gpt_finish_icon(file, options):
    if not any(options.get(key) for key in ('outline','halo','sparkles','glow')):
        return
    source = bpy.data.images.load(file, check_existing=False)
    width, height = source.size
    values = np.empty(width*height*4, dtype=np.float32)
    source.pixels.foreach_get(values)
    rgba = values.reshape(height,width,4)
    alpha = np.clip(rgba[:,:,3],0,1)
    rgb = np.maximum(rgba[:,:,:3],0) * alpha[:,:,None]
    original_alpha = alpha.copy()
    def behind(color, mask):
        nonlocal rgb, alpha
        amount = np.clip(mask,0,1) * (1-alpha)
        rgb += np.asarray(color, dtype=np.float32) * amount[:,:,None]
        alpha += amount
    radius = max(1, round(width/256))
    if options.get('outline'):
        behind([.008,.012,.018], gpt_dilate(original_alpha, radius))
    if options.get('halo'):
        mask = gpt_blur(gpt_dilate(original_alpha, radius*2), radius*5)
        behind([1,1,1], mask*.65)
    if options.get('glow'):
        # Bloom only from bright rendered pixels, with matching transparent coverage.
        bright = np.maximum(rgba[:,:,:3]-.72,0) * original_alpha[:,:,None]
        bloom = gpt_blur(bright, radius*5)*.5
        rgb += bloom
        alpha = np.maximum(alpha, np.clip(np.max(bloom,axis=2),0,1))
    if options.get('sparkles') and np.any(original_alpha>.1):
        ys,xs = np.where(original_alpha>.1)
        x0,x1,y0,y1 = xs.min(),xs.max(),ys.min(),ys.max()
        yy,xx = np.mgrid[:height,:width]
        # Three deliberately placed accents; positions are deterministic for revisions.
        for fx,fy,scale in [(.18,.78,1),(.84,.6,.7),(.68,.2,.5)]:
            cx=x0+(x1-x0)*fx; cy=y0+(y1-y0)*fy
            length=max(3,width*.024*scale); thickness=max(.65,width*.002*scale)
            dx=np.abs(xx-cx);dy=np.abs(yy-cy)
            cross=np.maximum(np.exp(-dx/thickness-dy/length),np.exp(-dy/thickness-dx/length))
            cross[cross<.012]=0
            strength=np.clip(cross*.95,0,1)
            rgb=rgb*(1-strength[:,:,None])+strength[:,:,None]
            alpha=alpha+(1-alpha)*strength
    result=np.zeros_like(rgba)
    result[:,:,:3]=rgb/np.maximum(alpha[:,:,None],1e-6)
    result[:,:,3]=alpha
    output=bpy.data.images.new('GPT Studio finished icon',width=width,height=height,alpha=True,float_buffer=True)
    try:
        output.pixels.foreach_set(result.ravel())
        output.file_format='PNG'
        # Pixels loaded from PNG are linear; save() applies the image's color transform once.
        output.filepath_raw=file
        output.save()
    finally:
        bpy.data.images.remove(output)
        bpy.data.images.remove(source)
