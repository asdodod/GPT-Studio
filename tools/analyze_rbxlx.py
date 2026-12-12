"""Read a user-owned .rbxlx reference as data; never execute or copy assets/scripts.
Reports aggregate construction statistics, not reproducible scene geometry.
"""
import argparse, collections, json, statistics, xml.etree.ElementTree as ET
from pathlib import Path

def analyze(file):
    with open(file, 'rb') as stream:
        header = stream.read(16384).upper()
        if b'<!DOCTYPE' in header or b'<!ENTITY' in header:
            raise ValueError('DTD/entities are not allowed')
    classes, materials, variants, colors = (collections.Counter() for _ in range(4))
    textures = collections.defaultdict(collections.Counter)
    sizes, tile_u, tile_v, transparency = [], [], [], []
    lighting, effects, stack = {}, [], []
    script_bytes = 0
    wanted = {'Material', 'MaterialVariant', 'Color3uint8', 'Color', 'Size', 'size', 'Transparency',
              'StudsPerTileU', 'StudsPerTileV', 'Texture', 'TextureID', 'TextureId', 'MeshId',
              'ColorMap', 'NormalMap', 'RoughnessMap', 'MetalnessMap', 'Brightness', 'ClockTime',
              'Ambient', 'OutdoorAmbient', 'ExposureCompensation', 'GlobalShadows', 'FogStart',
              'FogEnd', 'Technology', 'EnvironmentDiffuseScale', 'EnvironmentSpecularScale',
              'Density', 'Haze', 'Glare', 'Intensity', 'Threshold', 'Contrast', 'Saturation',
              'TintColor', 'Enabled', 'FarIntensity', 'NearIntensity', 'FocusDistance', 'InFocusRadius'}
    for event, elem in ET.iterparse(file, events=('start', 'end')):
        if event == 'start' and elem.tag == 'Item':
            stack.append({'class': elem.get('class'), 'props': {}})
        elif event == 'end' and elem.tag == 'Properties' and stack:
            props = stack[-1]['props']
            for p in elem:
                name = p.get('name')
                if name == 'Source': script_bytes += len(p.text or '')
                if name not in wanted: continue
                if p.tag in ('Vector3', 'Color3'):
                    props[name] = [float(c.text or 0) for c in p]
                elif p.tag == 'Content':
                    props[name] = (p.findtext('url') or '').strip()
                else: props[name] = (p.text or '').strip()
            elem.clear()
        elif event == 'end' and elem.tag == 'Item':
            current = stack.pop(); cls, p = current['class'], current['props']; classes[cls] += 1
            if 'Material' in p: materials[str(p['Material'])] += 1
            if p.get('MaterialVariant'): variants[p['MaterialVariant']] += 1
            color = p.get('Color3uint8')
            if color:
                val = int(color); rgb = ((val >> 16) & 255, (val >> 8) & 255, val & 255)
                # Coarse palette families, deliberately not an exact reference palette.
                colors['#' + ''.join(f'{min(255, round(c / 32) * 32):02x}' for c in rgb)] += 1
            size = p.get('size', p.get('Size'))
            if isinstance(size, list) and len(size) == 3: sizes.append(sorted(abs(v) for v in size))
            for key in ('Texture', 'TextureID', 'TextureId', 'ColorMap', 'NormalMap', 'RoughnessMap', 'MetalnessMap', 'MeshId'):
                if p.get(key): textures[key][p[key]] += 1
            for key, target in [('StudsPerTileU', tile_u), ('StudsPerTileV', tile_v), ('Transparency', transparency)]:
                if key in p:
                    try: target.append(float(p[key]))
                    except ValueError: pass
            if cls == 'Lighting': lighting = {k:v for k,v in p.items() if k not in ('Texture', 'MeshId')}
            if cls in ('Atmosphere', 'BloomEffect', 'ColorCorrectionEffect', 'DepthOfFieldEffect', 'SunRaysEffect'):
                effects.append({'class': cls, 'properties': p})
            elem.clear()
    top = lambda counter: [{'value': k, 'count': v} for k,v in counter.most_common(15)]
    return {'file': Path(file).name, 'bytes': Path(file).stat().st_size, 'instance_count': sum(classes.values()),
            'classes': dict(classes.most_common()), 'material_tokens': top(materials),
            'custom_material_variant_count': len(variants), 'custom_material_usage': sum(variants.values()),
            'coarse_color_families': top(colors),
            'assets': {k: {'references': sum(v.values()), 'unique': len(v), 'most_reused_count': max(v.values(), default=0)} for k,v in textures.items()},
            'part_size_summary': {'count': len(sizes), 'median_sorted_dimensions_studs': [round(statistics.median(s[i] for s in sizes), 3) for i in range(3)] if sizes else [], 'thin_element_fraction': round(sum(s[0] < 0.3 for s in sizes) / len(sizes), 4) if sizes else 0},
            'texture_tiling_median_studs': {'u': statistics.median(tile_u) if tile_u else None, 'v': statistics.median(tile_v) if tile_v else None},
            'lighting': lighting, 'effects': effects[:40], 'scripts': {'count': sum(classes[k] for k in ('Script', 'LocalScript', 'ModuleScript')), 'source_characters_seen_not_retained': script_bytes},
            'reference_policy': 'Analysis only. No script source, texture IDs, mesh IDs, part transforms, hierarchy names, or geometry are retained in this report.'}

if __name__ == '__main__':
    parser = argparse.ArgumentParser(); parser.add_argument('file'); parser.add_argument('--output', required=True)
    args = parser.parse_args(); report = analyze(args.file)
    Path(args.output).parent.mkdir(parents=True, exist_ok=True)
    Path(args.output).write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(report, ensure_ascii=False, indent=2))
