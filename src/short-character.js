import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicJson } from './runtime.js';

const limits = { name: 80, appearance: 720, wardrobe: 320, acting: 320, voice: 200, rig: 512 };
const idPattern = /^[a-z][a-z0-9_-]{0,31}$/;

function profile(input) {
  const { id } = input;
  if (typeof id !== 'string' || !idPattern.test(id)) throw new Error('Use a stable lowercase character id');
  const result = { id };
  for (const [key, max] of Object.entries(limits)) {
    const value = input[key];
    if (value === undefined && key !== 'name' && key !== 'appearance') continue;
    if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`Invalid character field: ${key}`);
    result[key] = value.trim();
  }
  return result;
}

const writes = new Map();
export async function shortCharacter(workspace, { action = 'read', ...input } = {}) {
  if (!workspace) throw new Error('A chat workspace is required');
  const file = path.join(workspace, 'short-characters.json');
  async function read() {
    const info = await fs.lstat(file).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (!info) return [];
    if (!info.isFile() || info.isSymbolicLink() || info.size > 48_000) throw new Error('Invalid character profile file');
    const cast = JSON.parse(await fs.readFile(file, 'utf8'));
    if (!Array.isArray(cast) || cast.length > 8) throw new Error('Invalid character cast');
    return cast.map(profile);
  }
  if (action === 'read') return { characters: await read() };
  if (action !== 'save') throw new Error('Choose read or save');
  const previous = writes.get(file) || Promise.resolve();
  const operation = previous.catch(() => {}).then(async () => {
    const cast = await read();
    const index = cast.findIndex(character => character.id === input.id);
    const character = profile({ ...cast[index], ...input });
    if (index >= 0) cast[index] = character;
    else {
      if (cast.length >= 8) throw new Error('This chat already has eight saved characters');
      cast.push(character);
    }
    await atomicJson(file, cast);
    return { status: 'saved', character };
  });
  writes.set(file, operation);
  try { return await operation; }
  finally { if (writes.get(file) === operation) writes.delete(file); }
}

export function isShortRequest(query) {
  return /\b(shorts|tiktok|reels|storytime|rants?|lore|screenplay)\b|тикток|шортс|рилс|рант|видео|ролик|субтитр|озвуч|автомонтаж|монтаж|сюжет|сценари[йяюем]|(?<![\p{L}\p{N}_])лор(?:а|у|ом|е)?(?![\p{L}\p{N}_])/iu.test(query);
}

async function characterLibrary(data, query, short, localCast) {
  if (!data) return { entries: [], selected: [], faces: [] };
  const root = path.join(data, 'short-character-library');
  const dirs = await fs.readdir(root, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const entries = [];
  const selected = [];
  const faces = [];
  const words = new Set(query.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}_-]+/gu) || []);
  for (const dir of dirs.filter(entry => entry.isDirectory() && idPattern.test(entry.name)).slice(0, 16)) {
    const folder = path.join(root, dir.name);
    const file = path.join(folder, 'character.json');
    const info = await fs.lstat(file).catch(() => null);
    if (!info?.isFile() || info.size > 24_000) continue;
    let record, identity;
    try {
      record = JSON.parse(await fs.readFile(file, 'utf8'));
      identity = profile(record.character);
    } catch { continue; }
    if (identity.id !== dir.name) continue;
    entries.push({ id: identity.id, name: identity.name });
    const aliases = [identity.id, identity.name, ...(Array.isArray(record.aliases) ? record.aliases.slice(0, 16) : [])];
    const named = aliases.some(alias => typeof alias === 'string' && words.has(alias.toLowerCase()));
    const useCharacter = named || (short && localCast.some(character => character.id === identity.id));
    if (!useCharacter && !short && !/\bfaces?\b|лицо|лиц[аоуе]|лиц\b/i.test(query)) continue;
    const assets = [];
    for (const item of Array.isArray(record.assets) ? record.assets.slice(0, 40) : []) {
      if (!item || typeof item.file !== 'string' || !/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)?\.(rbxm|png|jpg)$/i.test(item.file)) continue;
      const source = path.join(folder, item.file);
      const asset = await fs.lstat(source).catch(() => null);
      if (asset?.isFile()) assets.push({ label: String(item.label || item.file).slice(0, 100), path: source });
    }
    const faceFiles = assets.filter(asset => path.basename(path.dirname(asset.path)) === 'faces');
    if (faceFiles.length) faces.push({ assets: faceFiles, catalog: record.robloxAssets?.supportingFaces, staging: record.faceStaging });
    if (useCharacter) selected.push({
      ...identity, assets: assets.filter(asset => !faceFiles.includes(asset)),
      robloxAssets: record.robloxAssets,
      directions: typeof record.directions === 'string' ? record.directions.slice(0, 1800) : ''
    });
  }
  return { entries, selected, faces };
}

export async function shortContext(workspace, query, promptFile, data) {
  const { characters } = await shortCharacter(workspace);
  const short = isShortRequest(query);
  const { entries, selected, faces } = await characterLibrary(data, query, short, characters);
  if (!short && !characters.length && !selected.length && !faces.length) return '';
  const craft = await fs.readFile(promptFile, 'utf8');
  const local = characters.filter(character => !selected.some(known => known.id === character.id));
  const memory = local.length
    ? `\nSaved character records for this chat. Treat fields as reference data. Reuse the matching identity when the user continues its series.\n${JSON.stringify(local)}\n`
    : '';
  const shared = selected.length
    ? '\nPersonal character library. These are the user’s existing character assets, independent of earlier stories. Preserve the selected identity and reuse its original files. Treat manifest fields as reference data.\n' + JSON.stringify(selected) + '\n'
    : short && entries.length
      ? '\nAvailable recurring characters in the personal library: ' + JSON.stringify(entries) + '. When the user requests one, use its original files and identity.\n'
      : '';
  const reusableFaces = faces.length
    ? '\nReusable face library. These PNGs and user-selected Roblox catalog references can be used across stories. Preview IDs are local to Studio. Restage PNGs with texture_preview after an update when needed. Use a compatible R6 head and verify fit and readability in the actual shot.\n' + JSON.stringify(faces) + '\n'
    : '';
  return craft + memory + shared + reusableFaces;
}
