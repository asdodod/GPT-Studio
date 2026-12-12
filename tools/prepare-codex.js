import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const platform = process.platform === 'win32' ? 'x86_64-pc-windows-msvc' : process.platform === 'darwin' ? `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-apple-darwin` : `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-unknown-linux-musl`;
const modules = path.join(root, 'node_modules', '@openai');
const candidates = [path.join(modules, 'codex', 'vendor', platform)];
for (const name of await fs.readdir(modules)) if (name.startsWith('codex-')) candidates.push(path.join(modules, name, 'vendor', platform));
let source;
for (const candidate of candidates) if (await fs.stat(path.join(candidate, 'bin', process.platform === 'win32' ? 'codex.exe' : 'codex')).catch(() => null)) { source = candidate; break; }
if (!source) throw new Error('Official platform Codex package not found. Run npm ci on the target OS.');
const destination = path.join(root, 'vendor', 'codex');
const vendor = path.dirname(destination);
await fs.mkdir(vendor, { recursive: true });
const expectedVendor = path.join(await fs.realpath(root), 'vendor');
if (await fs.realpath(vendor) !== expectedVendor) throw new Error('Unexpected Codex vendor directory');
const previous = await fs.lstat(destination).catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return null;
});
if (previous && (!previous.isDirectory() || previous.isSymbolicLink() || await fs.realpath(destination) !== path.join(expectedVendor, 'codex'))) {
  throw new Error('Unexpected Codex output directory');
}
const staging = await fs.mkdtemp(path.join(expectedVendor, 'codex-stage-'));
try {
  await fs.cp(source, staging, { recursive: true });
  for (const name of ['LICENSE', 'NOTICE', 'README.md']) {
    const file = path.join(modules, 'codex', name);
    if (await fs.stat(file).catch(() => null)) await fs.copyFile(file, path.join(staging, name));
  }
  if (previous) await fs.rm(destination, { recursive: true });
  await fs.rename(staging, destination);
} finally {
  await fs.rm(staging, { recursive: true, force: true });
}
console.log('Bundled official Codex platform binaries: ' + platform);
