import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveRenderStyle, renderRig } from '../src/render-style.js';
import { Workspace } from '../src/workspace.js';

test('Render preferences preserve overrides, reset effects on preset change and reject malformed input', () => {
  const vivid = resolveRenderStyle({ preset: 'vivid' });
  assert.ok(vivid.gloss && vivid.sparkles && vivid.halo);
  const reduced = resolveRenderStyle({ sparkles: false }, vivid);
  assert.equal(reduced.sparkles, false); assert.equal(reduced.gloss, true);
  const clean = resolveRenderStyle({ preset: 'clean' }, reduced);
  assert.equal(clean.gloss, false); assert.equal(clean.outline, false);
  assert.deepEqual(vivid, resolveRenderStyle({ preset: 'vivid' }));
  for (const bad of [null, [], { preset: 'missing' }, { lighting: 'daylight' }, { glow: 'false' }, { unknown: true }]) assert.throws(() => resolveRenderStyle(bad));
  assert.notDeepEqual(renderRig(vivid), renderRig(clean));
  assert.equal(renderRig(resolveRenderStyle({ lighting: 'rim' }, vivid)).lighting, 'rim');
});

test('Saved render preferences survive restart and invalid patches leave settings intact', async () => {
  const base = path.resolve('.data/tests'); await fs.mkdir(base, { recursive: true });
  const folder = await fs.mkdtemp(path.join(base, 'render-style-'));
  const workspace = new Workspace({ data: folder }); await workspace.init();
  await workspace.saveSettings({ renderStyle: { preset: 'vivid', lighting: 'rim', sparkles: false } });
  const restored = new Workspace({ data: folder }); await restored.init();
  assert.equal(restored.settings.renderStyle.lighting, 'rim');
  assert.equal(restored.settings.renderStyle.sparkles, false);
  assert.equal(restored.settings.renderStyle.gloss, true);
  const before = structuredClone(restored.settings);
  await assert.rejects(() => restored.saveSettings({ theme: 'light', renderStyle: { glow: 'yes' } }));
  assert.deepEqual(restored.settings, before);
});
