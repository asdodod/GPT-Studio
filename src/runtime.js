import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
export const DATA = process.env.STUDIO_CODEX_DATA || path.join(ROOT, '.data');
export async function exists(p) { return !!p && !!(await fs.stat(p).catch(() => null)); }
async function onPath(name) {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const candidate = path.join(dir.replace(/^"|"$/g, ''), name);
    if (await exists(candidate)) return candidate;
  }
  return null;
}
export async function findCodex() {
  if (await exists(process.env.CODEX_BIN)) return { file: process.env.CODEX_BIN, prefix: [] };
  if (await exists(process.env.STUDIO_CODEX_BUNDLED_CLI)) return { file: process.env.STUDIO_CODEX_BUNDLED_CLI, prefix: [] };
  const cli = await onPath(process.platform === 'win32' ? 'codex.exe' : 'codex');
  if (cli) return { file: cli, prefix: [] };
  if (process.platform === 'win32') {
    const bundled = path.join(process.env.LOCALAPPDATA || '', 'OpenAI', 'Codex', 'bin');
    const dirs = await fs.readdir(bundled, { withFileTypes: true }).catch(() => []);
    const matches = [];
    for (const d of dirs) {
      const p = path.join(bundled, d.name, 'codex.exe');
      const stat = await fs.stat(p).catch(() => null);
      if (stat?.isFile()) matches.push({ p, time: stat.mtimeMs });
    }
    matches.sort((a, b) => b.time - a.time);
    if (matches.length) return { file: matches[0].p, prefix: [] };
    const localBinary = path.join(ROOT.replace(/app\.asar$/, 'app.asar.unpacked'), 'vendor', 'codex', 'bin', 'codex.exe');
    if (await exists(localBinary)) return { file: localBinary, prefix: [] };
    const npmCli = path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    if (await exists(npmCli)) return { file: process.execPath, prefix: [npmCli] };
  }
  return null;
}
export async function findStudioMcp() {
  if (await exists(process.env.ROBLOX_MCP_PATH)) return process.env.ROBLOX_MCP_PATH;
  if (process.platform === 'win32') {
    const base = path.join(process.env.LOCALAPPDATA || '', 'Roblox');
    const bat = await fs.readFile(path.join(base, 'mcp.bat'), 'utf8').catch(() => '');
    for (const match of bat.matchAll(/"([^"\r\n]*StudioMCP\.exe)"/gi)) {
      if (await exists(match[1])) return match[1];
    }
    const dirs = await fs.readdir(path.join(base, 'Versions'), { withFileTypes: true }).catch(() => []);
    const matches = [];
    for (const d of dirs) {
      const p = path.join(base, 'Versions', d.name, 'StudioMCP.exe');
      const stat = await fs.stat(p).catch(() => null);
      if (stat?.isFile()) matches.push({ p, time: stat.mtimeMs });
    }
    matches.sort((a, b) => b.time - a.time);
    return matches[0]?.p || null;
  }
  for (const base of ['/Applications', path.join(os.homedir(), 'Applications')]) {
    const p = path.join(base, 'RobloxStudio.app', 'Contents', 'MacOS', 'StudioMCP');
    if (await exists(p)) return p;
  }
  return null;
}
export async function findBlender(override) {
  // Blender's Windows launcher can detach from the worker and lose stdout/exit status.
  // A file selected in the UI should resolve to the real worker beside that launcher.
  async function worker(candidate) {
    if(!candidate||!await exists(candidate))return null;
    if(process.platform==='win32'&&path.basename(candidate).toLowerCase()==='blender-launcher.exe'){
      const sibling=path.join(path.dirname(candidate),'blender.exe');
      return await exists(sibling)?sibling:null;
    }
    return candidate;
  }
  const selected=await worker(override);if(selected)return selected;
  const configured=await worker(process.env.BLENDER_PATH);if(configured)return configured;
  const cli = await onPath(process.platform === 'win32' ? 'blender.exe' : 'blender');
  if (cli) return cli;
  if (process.platform === 'win32') {
    const base = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Blender Foundation');
    const dirs = await fs.readdir(base).catch(() => []);
    dirs.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const d of dirs) {
      const p = path.join(base, d, 'blender.exe');
      if (await exists(p)) return p;
    }
  }
  const mac = '/Applications/Blender.app/Contents/MacOS/Blender';
  return await exists(mac) ? mac : null;
}
export function contained(root, relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative)) throw new Error('Expected a relative file path');
  const absolute = path.resolve(root, relative);
  const rel = path.relative(root, absolute);
  if (rel.startsWith('..' + path.sep) || rel === '..' || path.isAbsolute(rel)) throw new Error('Path is outside the workspace');
  return absolute;
}
export async function atomicJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 2), 'utf8');
  await fs.rename(tmp, file);
}
