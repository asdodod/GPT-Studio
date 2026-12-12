import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { atomicJson } from './runtime.js';

const legacyDefaults = new Set(['e5677f9ef73142c2464369a4b46fbc3491f03986ab5d1d897b34f179e861d559']);
const hash = text => createHash('sha256').update(text).digest('hex');
export async function installPrompts(data, root) {
  const folder = path.join(data, 'prompts'), registry = path.join(folder, '.defaults.json');
  const previous = await fs.readFile(registry, 'utf8').then(JSON.parse).catch(() => ({}));
  const state = {}, files = {};
  await fs.mkdir(folder, { recursive: true });
  for (const name of ['roblox-builder.md', 'roblox-ui.md', 'roblox-animation.md', 'roblox-gameplay.md', 'roblox-vfx.md', 'roblox-assets.md', 'roblox-lighting.md', 'short-video.md']) {
    const bundled = await fs.readFile(path.join(root, 'prompts', name), 'utf8');
    const file = path.join(folder, name);
    const current = await fs.readFile(file, 'utf8').catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    const untouched = current === null || hash(current) === previous[name] || legacyDefaults.has(hash(current));
    if (untouched) await fs.writeFile(file, bundled, 'utf8');
    state[name] = hash(bundled); files[name] = file;
  }
  await atomicJson(registry, state); return files;
}
