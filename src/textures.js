import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { capture } from './process.js';

export const TEXTURE_KINDS = ['flame','crescent','wisp','star','ring','smoke','brushed_metal','stone','concrete','wood','leather'];
export const TEXTURE_SIZES = [64,128,256,512,1024];
export function textureOptions(input = {}) {
  const palette={wood:'#765136',leather:'#352b25',stone:'#777975',concrete:'#858681'};
  const value = { kind:'crescent', name:'OriginalTexture', size:512, seed:1, color:Object.hasOwn(palette,input.kind)?palette[input.kind]:'#647783', detail:.5, glow:.08, ...input };
  if (!TEXTURE_KINDS.includes(value.kind)) throw new Error('Unknown texture kind');
  if (!TEXTURE_SIZES.includes(value.size)) throw new Error('Unsupported texture size');
  if (!Number.isInteger(value.seed) || value.seed < 0 || value.seed > 2147483647) throw new Error('Invalid texture seed');
  if (typeof value.name !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value.name)) throw new Error('Use an ASCII texture name (1-64 characters)');
  if (!/^#[0-9a-f]{6}$/i.test(value.color)) throw new Error('Use #RRGGBB color');
  if (!Number.isFinite(value.detail) || value.detail < 0 || value.detail > 1) throw new Error('detail must be 0-1');
  if (!Number.isFinite(value.glow) || value.glow < 0 || value.glow > .5) throw new Error('glow must be 0-.5');
  if (value.python !== undefined && (typeof value.python !== 'string' || !value.python.trim() || value.python.length > 80000)) throw new Error('Use a Python script under 80,000 characters');
  if(value.python&&/^\s*(?:from\s+PIL\b|import\s+PIL\b)/m.test(value.python))throw new Error('Pillow/PIL is not provided by texture_build. Remove unused PIL imports. Use NumPy and gpt_texture.draw_texture for PNG output; gpt_texture.resize(field,size) creates smaller variants without Pillow.');
  return value;
}

export async function generateTexture(data, input, blender) {
  const options = textureOptions(input);
  if (!blender) throw new Error('Blender was not found. Choose its executable in GPT Studio settings. Texture generation uses its bundled Python/NumPy.');
  const id=randomUUID(), folder=path.join(data,'assets',id);
  await fs.mkdir(folder,{recursive:true});
  const kit=await fs.readFile(new URL('./texture-kit.py',import.meta.url),'utf8');
  const params=JSON.stringify(JSON.stringify(options));
  const script=`${kit}\nOUTPUT_DIR = ${JSON.stringify(folder)}\nOPTIONS = json.loads(${params})\nTEX_SIZE=OPTIONS['size']\ngpt_texture=TextureKit(OUTPUT_DIR,TEX_SIZE,OPTIONS['seed'])\n` +
    (options.python || `gpt_texture.preset(OPTIONS['kind'],OPTIONS['name'],TEX_SIZE,OPTIONS['color'],OPTIONS['detail'],OPTIONS['glow'])`) +
    `\ngpt_texture.finish()\nprint('GPT_STUDIO_TEXTURE_COMPLETE')\n`;
  const scriptFile=path.join(folder,'texture.py'); await fs.writeFile(scriptFile,script,'utf8');
  const result=await capture(blender,['--background','--factory-startup','--disable-autoexec','--python-exit-code','1','--python',scriptFile],{cwd:folder,timeout:180000,limit:1024*1024});
  if(result.code!==0) throw new Error('Texture generation failed: '+(result.stdout+'\n'+result.stderr).slice(-5000));
  const manifest=JSON.parse(await fs.readFile(path.join(folder,'textures.json'),'utf8'));
  if(!Array.isArray(manifest.files)||!manifest.files.length)throw new Error('No texture maps were generated');
  const metadata={kind:'texture',label:options.name,textureKind:options.python?'custom':options.kind,size:options.size,seed:options.seed};
  await fs.writeFile(path.join(folder,'asset.json'),JSON.stringify(metadata,null,2));
  return {job_id:id,folder,...metadata,status:'local_only',files:manifest.files.map(f=>({...f,path:path.join(folder,f.name)})),
    helper:'texture.py retains editable source. asset_preview(job_id,file) inspects an individual map. texture_preview(job_id,studio_id,files) stages free local Studio IDs BEFORE upload; apply those to your effect and inspect vfx_capture moments. Only after iteration, texture_upload publishes selected final PNGs and returns actual IDs; replace every local URI and verify loading. No upload or scene edits have happened yet.',
    normalConvention:manifest.normalConvention};
}
