# Original bounded transform authoring helper, executed inside a fresh Blender process.
# CONFIG is JSON data supplied by validated JS. This is not an IK/contact solver.
import bisect
import json

import_asset(CONFIG['source_file'])
scene = bpy.context.scene
scene.render.fps = CONFIG['fps']
scene.frame_start, scene.frame_end = CONFIG['start'], CONFIG['end']
start, end, fps = scene.frame_start, scene.frame_end, scene.render.fps
warnings = []

def resolve(track):
    if track['type'] == 'bone':
        matches = [o.pose.bones[track['target']] for o in scene.objects
                   if o.type == 'ARMATURE' and (not track.get('armature') or o.name == track['armature'])
                   and track['target'] in o.pose.bones]
    else:
        matches = [o for o in scene.objects if o.name == track['target'] and o.type not in {'CAMERA', 'LIGHT'}]
    if len(matches) != 1:
        raise ValueError('Target must exist exactly once; qualify ambiguous bones with armature: ' + track['target'])
    return matches[0]

# Resolve all names before authoring. Keep a neutral imported snapshot as the base,
# rather than reading a changing pose after other tracks have already been keyed.
targets = [(track, resolve(track)) for track in CONFIG['tracks']]
bases = [target.matrix_basis.decompose() for _, target in targets]
contacts = [(contact, resolve(contact)) for contact in CONFIG['contacts']]
removed_actions = [a.name for a in bpy.data.actions]
for obj in list(scene.objects):
    obj.animation_data_clear()  # Removes imported active actions, drivers and NLA in this new scene only.
    if obj.data and hasattr(obj.data, 'animation_data_clear'):
        obj.data.animation_data_clear()
        if getattr(obj.data, 'shape_keys', None): obj.data.shape_keys.animation_data_clear()
for action in list(bpy.data.actions):
    # FBX import can retain fake-user actions even after NLA/active users are cleared.
    # This fresh process contains only the imported source; remove those datablocks too.
    bpy.data.actions.remove(action, do_unlink=True)

def ease(t, kind):
    if kind == 'CONSTANT': return 0.0
    if kind == 'SMOOTH': return t * t * (3 - 2 * t)
    if kind == 'EASE_IN': return t * t
    if kind == 'EASE_OUT': return 1 - (1 - t) ** 2
    return t

def sample(keys, frame, channel, track, base):
    frames = [k['frame'] for k in keys]
    idx = bisect.bisect_right(frames, frame) - 1
    a = keys[max(idx, 0)]
    def value(key):
        if channel == 'rotation': return base @ Euler(key[channel], 'XYZ').to_quaternion()
        if channel == 'location': return base + Vector(key[channel])
        return Vector(tuple(base[i] * key[channel][i] for i in range(3)))
    if idx < 0 or idx >= len(keys) - 1: return value(a)
    b = keys[idx + 1]
    t = ease((frame - a['frame']) / (b['frame'] - a['frame']), a.get('interpolation', track.get('interpolation', 'LINEAR')))
    va, vb = value(a), value(b)
    if channel == 'rotation':
        if va.dot(vb) < 0: vb.negate()
        return va.slerp(vb, t).normalized()
    return va.lerp(vb, t)

authored = []
for (track, target), (loc, rot, scale) in zip(targets, bases):
    channels = {c: [k for k in track['keys'] if c in k] for c in ('location', 'rotation', 'scale')}
    target.rotation_mode = 'QUATERNION'
    target.location, target.rotation_quaternion, target.scale = loc, rot, scale
    previous_rotation = None
    values = []
    for frame in range(start, end + 1):
        for channel, base in [('location', loc), ('rotation', rot), ('scale', scale)]:
            if not channels[channel]: continue
            v = sample(channels[channel], frame, channel, track, base)
            prop = 'rotation_quaternion' if channel == 'rotation' else channel
            if channel == 'rotation':
                if previous_rotation is not None and previous_rotation.dot(v) < 0: v.negate()
                previous_rotation = v.copy()
            setattr(target, prop, v)
            target.keyframe_insert(data_path=prop, frame=frame)
        values.append((target.location.copy(), target.rotation_quaternion.copy(), target.scale.copy()))
    owner = target.id_data
    owner.animation_data.action.name = CONFIG['name'] + '__' + owner.name
    # Explicit baked curves prevent default Bezier handles altering frame samples.
    # Preserve authored holds in .blend. Mixed-interpolation GLB/FBX baking remains
    # limited to the export sample rate; inspect sharp boundaries after import.
    action = owner.animation_data.action
    curves = []
    if hasattr(action, 'layers'):
        for layer in action.layers:
            for strip in layer.strips:
                if hasattr(strip, 'channelbags'):
                    for bag in strip.channelbags: curves.extend(bag.fcurves)
    elif hasattr(action, 'fcurves'): curves.extend(action.fcurves)
    for channel, keys in channels.items():
        if not keys: continue
        prop = 'rotation_quaternion' if channel == 'rotation' else channel
        data_path = target.path_from_id(prop)
        frames = [k['frame'] for k in keys]
        for curve in curves:
            if curve.data_path != data_path: continue
            for key in curve.keyframe_points:
                source_key = keys[max(0, bisect.bisect_right(frames, key.co.x) - 1)]
                kind = source_key.get('interpolation', track.get('interpolation', 'LINEAR'))
                key.interpolation = 'CONSTANT' if kind == 'CONSTANT' else 'LINEAR'
    a, b = values[0], values[-1]
    angle = a[1].rotation_difference(b[1]).angle
    angle = min(angle, abs(2 * math.pi - angle))
    velocity_delta = ((values[1][0] - a[0]) - (b[0] - values[-2][0])).length * fps
    angular_in = a[1].rotation_difference(values[1][1]).to_exponential_map() * fps
    angular_out = values[-2][1].rotation_difference(b[1]).to_exponential_map() * fps
    angular_delta = (angular_in - angular_out).length
    scale_velocity = ((values[1][2] - a[2]) - (b[2] - values[-2][2])).length * fps
    report = {'type': track['type'], 'target': track['target'], 'armature': track.get('armature'),
              'position_delta': (a[0] - b[0]).length, 'rotation_delta_radians': angle,
              'scale_delta': (a[2] - b[2]).length, 'velocity_delta_per_second': velocity_delta,
              'angular_velocity_delta_radians_per_second': angular_delta, 'scale_velocity_delta_per_second': scale_velocity}
    if CONFIG['loop']:
        if report['position_delta'] > .0001 or angle > math.radians(.25) or report['scale_delta'] > .0001:
            warnings.append('Loop boundary pose differs: ' + track['target'])
        if velocity_delta > .01 or angular_delta > math.radians(5) or scale_velocity > .01:
            warnings.append('Loop boundary velocity differs: ' + track['target'])
        if any(keys and (keys[0]['frame'] != start or keys[-1]['frame'] != end) for keys in channels.values()):
            warnings.append('Loop channel lacks explicit boundary keys; nearest keys held: ' + track['target'])
    authored.append(report)

contact_reports = []
for contact, target in contacts:
    points = []
    for frame in range(contact['start'], contact['end'] + 1):
        scene.frame_set(frame)
        bpy.context.view_layer.update()
        matrix = target.id_data.matrix_world @ target.matrix if contact['type'] == 'bone' else target.matrix_world
        points.append(matrix @ Vector(contact.get('point', [0, 0, 0])))
    drift = max((p - points[0]).length for p in points)
    contact_reports.append({**contact, 'max_world_drift': drift, 'exceeds_tolerance': drift > contact['tolerance']})
    if drift > contact['tolerance']:
        warnings.append('Contact drifts above tolerance: ' + contact['target'] + ' frames ' + str(contact['start']) + '-' + str(contact['end']))

review_frames = CONFIG['review_frames']
# Stable camera fitted to evaluated (deformed) bounds sampled over the clip,
# including every requested review pose. A few poses cannot certify all extremes.
bounds = []
for frame in sorted(set(review_frames + [round(start + (end - start) * i / 24) for i in range(25)])):
    scene.frame_set(frame)
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for obj in scene.objects:
        if obj.type == 'MESH' and not obj.hide_render:
            evaluated = obj.evaluated_get(depsgraph)
            bounds.extend(evaluated.matrix_world @ Vector(c) for c in evaluated.bound_box)
scene.frame_set(start)
studio_camera(bounds=bounds)
camera = scene.camera
center = Vector(tuple((min(p[i] for p in bounds) + max(p[i] for p in bounds)) / 2 for i in range(3)))
original_camera = camera.matrix_world.copy()
camera.location = center + Vector((1, .25, .25)).normalized() * (original_camera.translation - center).length
camera.rotation_euler = (center - camera.location).to_track_quat('-Z', 'Y').to_euler()
bpy.context.view_layer.update()
side_points = [camera.matrix_world.inverted() @ p for p in bounds]
camera.data.ortho_scale = max(camera.data.ortho_scale,
    max(max(p.x for p in side_points) - min(p.x for p in side_points),
        max(p.y for p in side_points) - min(p.y for p in side_points)) * 1.24)
camera.matrix_world = original_camera.copy()
original_resolution = (scene.render.resolution_x, scene.render.resolution_y, scene.cycles.samples)
captures = []
try:
    scene.render.resolution_x = scene.render.resolution_y = 256
    scene.cycles.samples = 8
    for index, frame in enumerate(review_frames):
        for view in range(2):
            camera.matrix_world = original_camera.copy()
            if view:
                camera.location = center + Vector((1, .25, .25)).normalized() * (original_camera.translation - center).length
                camera.rotation_euler = (center - camera.location).to_track_quat('-Z', 'Y').to_euler()
            scene.frame_set(frame)
            filename = 'pose-' + str(index * 2 + view + 1).zfill(2) + '.png'
            scene.render.filepath = os.path.join(OUTPUT_DIR, filename)
            bpy.ops.render.render(write_still=True)
            captures.append({'frame': frame, 'seconds': (frame - start) / fps, 'view': view + 1, 'file': filename})
finally:
    camera.matrix_world = original_camera
    scene.render.resolution_x, scene.render.resolution_y, scene.cycles.samples = original_resolution
    scene.frame_set(start)

LOOP_HINT = CONFIG['loop']
ANIMATION_REVIEW = {'base_pose': 'Imported transform snapshot; original source file is unchanged.',
                    'removed_source_actions': removed_actions, 'sampled_frames': end - start + 1,
                    'interpolation': 'Baked each integer frame, explicit linear curves; shortest quaternion arcs.',
                    'tracks': authored, 'contacts': contact_reports, 'frames': captures, 'warnings': warnings[:64],
                    'scope': 'Numeric candidates in source units, world-fixed contact points and two-view pose renders. Not an IK solver, full-speed motion review, collision test or proof of Roblox compatibility.'}
with open(os.path.join(OUTPUT_DIR, 'animation-review.json'), 'w', encoding='utf-8') as file:
    json.dump(ANIMATION_REVIEW, file, indent=2)
