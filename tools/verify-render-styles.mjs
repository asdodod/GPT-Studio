// Real Blender renders; no model inference, Studio edits or account access.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { McpClient } from '../src/mcp-client.js';

const data = path.resolve('.data/render-style-verification');
await fs.mkdir(data, { recursive: true });
await fs.writeFile(path.join(data, 'settings.json'), JSON.stringify({ renderStyle: { preset: 'vivid', lighting: 'rim', sparkles: false } }));
const client = new McpClient(process.execPath, [path.resolve('src/assets-mcp.js')], { env: { ...process.env, STUDIO_CODEX_DATA: data } });
const outputs = [];
const directory = path.resolve('artifacts/render-presets'); await fs.mkdir(directory, { recursive: true });
try {
  await client.connect();
  const info = await client.request('tools/call', { name: 'blender_info', arguments: {} });
  assert.equal(JSON.parse(info.content[0].text).renderStyle.sparkles, false);
  for (const preset of ['studio', 'vivid', 'clean']) {
    const result = await client.request('tools/call', { name: 'blender_render_icon', arguments: { symbol: 'crate', name: `Render check ${preset}`, render_style: { preset, lighting: 'auto' } } }, 300000);
    assert.ok(!result.isError, JSON.stringify(result));
    const value = JSON.parse(result.content[0].text); assert.equal(value.renderStyle.preset, preset);
    const png = value.files.find(file => file.name === 'preview.png').path;
    const glb = await fs.readFile(value.files.find(file => file.name === 'model.glb').path);
    const json = JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)).toString());
    const materials = json.materials.map(m => m.pbrMetallicRoughness);
    if (outputs.length) assert.deepEqual(materials, outputs[0].materials, 'Render gloss must not leak into exported materials');
    await fs.copyFile(png, path.join(directory, `${preset}.png`));
    outputs.push({ preset, png, materials, job: value.job_id });
    console.log('PASS '+preset);
  }
  assert.notDeepEqual(await fs.readFile(outputs[0].png), await fs.readFile(outputs[1].png));
  await fs.writeFile(path.join(directory, 'verification.json'), JSON.stringify(outputs, null, 2));
  console.log('RENDER_STYLES_VERIFIED');
} finally { client.close(); }
