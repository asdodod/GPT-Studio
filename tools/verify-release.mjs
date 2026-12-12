import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { extractFile, listPackage } from '@electron/asar';

const { version } = JSON.parse(await fs.readFile('package.json', 'utf8'));
const folder = path.resolve('.data/release');
const resources = path.join(folder, 'win-unpacked', 'resources');
const archive = path.join(resources, 'app.asar');
const installer = 'GPTStudio-Setup-' + version + '.exe';
const localPattern = await fs.readFile('.data/private-release-pattern.txt', 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return '';
});
const privateNames = new RegExp(localPattern || String.raw`(?:users[\\/]+[^/\\]+[\\/](?:downloads|desktop|appdata)|drive-download|reference-analysis)`, 'i');
const privateFiles = /(?:^|\/)(?:chats|workspaces|attachments|reference-analysis|artifacts|\.data|\.codex)(?:\/|$)|\.(?:rbxlx?|rbxmx?|rar|zip|mp4|sqlite|log|key|pem)$/i;
const secrets = /\b(?:sk-rewind-[a-z0-9]{24,}|sk_[a-f0-9]{30,}|sk-(?:proj-)?[a-z0-9_-]{24,})\b/i;
const expected = /^(?:src|web|assets|prompts|knowledge|licenses|node_modules)(?:\/|$)|^(?:LICENSE|package\.json)$/;
const appAssets = new Set(['assets/chat-response.schema.json', 'assets/gpt-studio.ico', 'assets/gpt-studio.png']);
const payload = listPackage(archive).map(name => name.replaceAll('\\', '/').replace(/^\//, ''));
for (const name of payload) {
  assert.ok(expected.test(name) && !privateFiles.test(name) && !privateNames.test(name), 'Unexpected release entry: ' + name);
  if (name.startsWith('assets/')) assert.ok(appAssets.has(name), 'Unexpected bundled asset: ' + name);
  if (/^(?:src|web|prompts|knowledge)\//.test(name) && /\.(?:js|cjs|json|md|html|py|luau|css)$/.test(name)) {
    const content = extractFile(archive, name.split('/').join(path.sep)).toString('utf8');
    assert.ok(!privateNames.test(content) && !secrets.test(content), 'Private content in: ' + name);
  }
}
for (const filename of ['src/main.js', 'src/assets-mcp.js', 'web/index.html', 'licenses/Codex-LICENSE.txt']) {
  assert.ok(payload.includes(filename), 'Missing release file: ' + filename);
}
async function files(dir, base = dir) {
  const result = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const name = path.join(dir, entry.name);
    assert.ok(!entry.isSymbolicLink(), 'Unexpected link in release resources');
    if (entry.isDirectory()) result.push(...await files(name, base));
    else result.push(path.relative(base, name).replaceAll('\\', '/'));
  }
  return result.sort();
}
const codexFiles = await files(path.join(resources, 'codex'));
assert.deepEqual(codexFiles, await files('vendor/codex'));
assert.ok(codexFiles.includes('bin/codex.exe'));
assert.ok(!codexFiles.some(name => privateFiles.test(name) || privateNames.test(name)));
assert.ok((await files(path.join(resources, 'app.asar.unpacked'))).every(name => payload.includes(name)), 'Unexpected unpacked application file');
const resourceNames = await fs.readdir(resources);
assert.ok(resourceNames.every(name => ['app.asar', 'app.asar.unpacked', 'codex', 'elevate.exe', 'app-update.yml'].includes(name)), 'Unexpected installer resource');
if (resourceNames.includes('app-update.yml')) {
  const update = await fs.readFile(path.join(resources, 'app-update.yml'), 'utf8');
  assert.deepEqual(update.trim().split(/\r?\n/).sort(), [
    'owner: asdodod', 'provider: github', 'repo: GPT-Studio', 'updaterCacheDirName: gpt-studio-updater'
  ], 'Unexpected updater configuration');
}
const checksums = [];
for (const file of [installer, 'GPTStudio-' + version + '-x64.zip']) {
  const artifact = path.join(folder, file);
  assert.ok((await fs.stat(artifact)).size > 1024 * 1024, 'Incomplete artifact ' + file);
  const sha256 = createHash('sha256');
  for await (const chunk of createReadStream(artifact)) sha256.update(chunk);
  checksums.push(sha256.digest('hex') + '  ' + file);
}
await fs.writeFile(path.join(folder, 'SHA256SUMS.txt'), checksums.join('\n') + '\n');
console.log(JSON.stringify({ checksums, applicationEntries:payload.length, codexFiles:codexFiles.length }));
