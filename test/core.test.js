import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildArgs } from '../src/codex.js';
import { contained } from '../src/runtime.js';
import { Store } from '../src/store.js';
import { summarizeEvent, Workspace } from '../src/workspace.js';
import { saveAttachment, stageAttachments, safeAttachmentName, MAX_IMAGE_BYTES } from '../src/attachments.js';
import { parseClipboardFiles } from '../src/clipboard-files.js';
const testRoot = path.resolve('.data', 'tests');
await fs.mkdir(testRoot, { recursive: true });

test('Codex uses explicit per-chat resume ID, not --last, and passes paths as arguments', () => {
  const options = { cli: { prefix: [] }, studio: 'C:\\Program Files\\Roblox\\StudioMCP.exe', assets: 'C:\\An App\\assets-mcp.js', cwd: 'C:\\A Project', model: 'chosen-model', effort: 'high', prompt: 'Make a door', builderPrompt: 'Original architecture only', autoPlaytest: false, responseSchema: 'C:\\An App\\response.schema.json' };
  const fresh = buildArgs(options);
  assert.equal(fresh.args.at(-1), '-');
  assert.equal(fresh.args[fresh.args.indexOf('--model') + 1], 'chosen-model');
  assert.equal(fresh.args[fresh.args.indexOf('--output-schema') + 1], options.responseSchema);
  assert.ok(fresh.args.includes(options.cwd));
  assert.ok(fresh.input.includes('Original architecture only'));
  assert.ok(fresh.input.includes('Auto playtest: disabled'));
  assert.ok(!fresh.args.some(a => a.includes('dangerously')));
  const continued = buildArgs({ ...options, threadId: 'thread-A', images: ['C:\\Images\\door.png'] });
  assert.deepEqual(continued.args.slice(continued.args.indexOf('resume'), continued.args.indexOf('resume') + 2), ['resume', 'thread-A']);
  assert.ok(!continued.args.includes('--last')); assert.ok(!continued.args.includes('--color'));
  assert.ok(continued.args.includes('C:\\Images\\door.png'));
  assert.equal(continued.args[continued.args.indexOf('--model') + 1], 'chosen-model');
});
test('chat persistence keeps separate Codex threads and serializes overlapping writes', async () => {
  const folder = await fs.mkdtemp(path.join(testRoot, 'store-'));
  const store = new Store(folder); await store.init(); const a = await store.create('A'), b = await store.create('B');
  a.threadId = 'thread-A'; b.threadId = 'thread-B';
  await Promise.all([store.append(a, { role: 'user', text: 'one' }), store.append(a, { role: 'assistant', text: 'two' }), store.append(b, { role: 'user', text: 'other' })]);
  const restored = new Store(folder); await restored.init();
  assert.equal(restored.get(a.id).threadId, 'thread-A'); assert.equal(restored.get(b.id).threadId, 'thread-B');
  assert.deepEqual(restored.get(a.id).messages.map(m => m.text), ['one', 'two']);
  assert.equal(restored.get(b.id).messages.length, 1);
});

test('new and resumed chats explicitly trust the app MCP servers without disabling the sandbox', () => {
  for (const threadId of [undefined, 'existing-thread']) {
    const { args } = buildArgs({ cli: { prefix: [] }, studio: 'C:\\Roblox\\StudioMCP.exe', assets: 'C:\\GPT Studio\\assets-mcp.js', cwd: 'C:\\Chats', prompt: 'Build', threadId, inheritedServers: [
      { name: 'unrelated_example', transport: 'stdio' },
      { name: 'unrelated_http', transport: 'streamable_http' },
      { name: 'studio_assets', transport: 'stdio' },
      { name: 'Roblox_Studio', transport: 'stdio' }
    ] });
    const overrides = args.filter((_, index) => args[index - 1] === '-c');
    for (const server of ['Roblox_Studio', 'studio_assets']) {
      const config = overrides.find(value => value.startsWith(`mcp_servers.${server}=`));
      assert.ok(config.includes('default_tools_approval_mode="approve"')); assert.ok(config.includes('required=true'));
    }
    assert.ok(overrides.includes('sandbox_mode="workspace-write"'));
    assert.ok(overrides.includes('mcp_servers.unrelated_example={enabled=false,command=""}'));
    assert.ok(overrides.includes('mcp_servers.unrelated_http={enabled=false,url="http://127.0.0.1:1"}'));
    assert.ok(!overrides.some(value => value.startsWith('mcp_servers.Roblox_Studio') && value.includes('enabled=false')));
    assert.ok(!args.some(value => value.includes('danger-full-access') || value.includes('dangerously') || value.includes('ignore-rules')));
    assert.ok(!overrides.some(value => value.startsWith('approval_policy=') || value.startsWith('apps._default.')));
  }
});
test('tool history strips binary images while retaining useful diagnostics', () => {
  const event = { type: 'item.completed', item: { type: 'mcp_tool_call', server: 'Roblox_Studio', tool: 'screen_capture', result: { content: [{ type: 'image', data: 'sensitive-binary' }, { type: 'text', text: 'Capture complete' }] } } };
  const message = summarizeEvent(event); assert.equal(message.detail, 'Capture complete'); assert.ok(!JSON.stringify(message).includes('sensitive-binary'));
});
test('filesystem helper rejects path traversal and absolute paths', () => {
  const root = path.join(os.tmpdir(), 'assets'); assert.throws(() => contained(root, '../outside'));
  assert.throws(() => contained(root, path.resolve(root, '..', 'outside')));
  assert.equal(contained(root, 'job/preview.png'), path.join(root, 'job', 'preview.png'));
});
test('settings reject invalid model names and preserve unrelated preferences', async () => {
  const folder = await fs.mkdtemp(path.join(testRoot, 'settings-'));
  const workspace = new Workspace({ data: folder }); await workspace.init();
  await workspace.saveSettings({ theme: 'dark', builderEnabled: true });
  await workspace.saveSettings({ autoPlaytest: true });
  assert.equal(workspace.settings.theme, 'dark'); assert.equal(workspace.settings.builderEnabled, true);
  await assert.rejects(() => workspace.saveSettings({ model: '--malicious switch' }));
  await assert.rejects(() => workspace.saveSettings({ unknown: true }));
  await assert.rejects(() => workspace.saveSettings({ language: 'invalid' }));
  await workspace.saveSettings({ language: 'en', animations: false });
  const restored = new Workspace({ data: folder }); await restored.init();
  assert.equal(restored.settings.language, 'en'); assert.equal(restored.settings.animations, false);
});

test('AI titles are persisted separately from replies and never overwrite manual titles', async () => {
  const folder = await fs.mkdtemp(path.join(testRoot, 'title-'));
  const workspace = new Workspace({ data: folder }); await workspace.init();
  const chat = await workspace.createChat(); chat.titleSource = 'pending';
  const event = { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify({ title: '  Центральный   вестибюль ', response: 'Создан входной зал.' }) } };
  await workspace.recordEvent(chat, event);
  assert.equal(chat.title, 'Центральный вестибюль'); assert.equal(chat.titleSource, 'ai');
  assert.equal(chat.messages[0].text, 'Создан входной зал.');
  await workspace.updateChat(chat.id, { title: 'Моё название' });
  await workspace.recordEvent(chat, event);
  const restored = new Store(folder); await restored.init();
  assert.equal(restored.get(chat.id).title, 'Моё название'); assert.equal(restored.get(chat.id).messages.length, 2);
});

test('deleting one chat preserves other chats after restart and refuses active tasks', async () => {
  const folder = await fs.mkdtemp(path.join(testRoot, 'delete-'));
  const workspace = new Workspace({ data: folder }); await workspace.init();
  const a = await workspace.createChat(), b = await workspace.createChat();
  workspace.jobs.set(a.id, {});
  await assert.rejects(() => workspace.deleteChat(a.id)); workspace.jobs.delete(a.id);
  await workspace.deleteChat(a.id);
  const restored = new Store(folder); await restored.init();
  assert.throws(() => restored.get(a.id)); assert.equal(restored.get(b.id).id, b.id);
  await assert.rejects(() => workspace.deleteChat('../settings'));
});

test('attachment copies survive source deletion, retain names, and reach Codex as local files', async () => {
  const folder = await fs.mkdtemp(path.join(testRoot, 'files-'));
  const source = path.join(folder, 'door script.luau'); await fs.writeFile(source, 'return "Door"');
  const file = await saveAttachment(folder, { file: source });
  const image = await saveAttachment(folder, { name: 'screenshot.png', bytes: new Uint8Array([1, 2, 3]) });
  await fs.unlink(source);
  assert.equal(await fs.readFile(file.path, 'utf8'), 'return "Door"');
  const staged = await stageAttachments(folder, 'test-chat', [file, image]);
  assert.equal(staged.images.length, 1); assert.equal(staged.files.length, 2);
  assert.equal(await fs.readFile(path.join(staged.cwd, staged.files[0].path), 'utf8'), 'return "Door"');
  const built = buildArgs({ cli: { prefix: [] }, assets: 'assets.js', cwd: staged.cwd, prompt: 'Inspect', images: staged.images, attachedFiles: staged.files });
  assert.ok(built.args.includes(staged.images[0])); assert.ok(built.input.includes('door script.luau'));
  assert.ok(!built.input.includes('return "Door"')); // File contents are read by tools, not interpolated into instructions.
});

test('attachment import rejects folders and oversized images, rolls back failed batches', async () => {
  const folder = await fs.mkdtemp(path.join(testRoot, 'invalid-files-'));
  const workspace = new Workspace({ data: folder }); await workspace.init();
  const source = path.join(folder, 'notes.txt'); await fs.writeFile(source, 'notes');
  await assert.rejects(() => workspace.attachMany([source, folder]), /ATTACHMENT_FILE_REQUIRED/);
  assert.equal(workspace.attachments.size, 0);
  const large = path.join(folder, 'large.png'); const handle = await fs.open(large, 'w'); await handle.truncate(MAX_IMAGE_BYTES + 1); await handle.close();
  await assert.rejects(() => workspace.attach(large), /ATTACHMENT_IMAGE_SIZE/);
  assert.equal(safeAttachmentName('..\\..\\door.luau'), 'door.luau');
  assert.equal(safeAttachmentName('CON.txt'), '_CON.txt');
});

test('Windows clipboard file lists handle Unicode, multiple files, and malformed offsets', () => {
  const names = ['C:\\Модели\\дверь.fbx', 'C:\\Notes\\read me.txt'];
  const header = Buffer.alloc(20); header.writeUInt32LE(20, 0); header.writeUInt32LE(1, 16);
  const list = Buffer.concat([header, Buffer.from(names.join('\0') + '\0\0', 'utf16le')]);
  assert.deepEqual(parseClipboardFiles('electron application/osclipboard;format="CF_HDROP"', list), names);
  assert.deepEqual(parseClipboardFiles('electron application/osclipboard;format="FileNameW"', Buffer.from(names[0] + '\0', 'utf16le')), [names[0]]);
  list.writeUInt32LE(999999, 0); assert.deepEqual(parseClipboardFiles('electron application/osclipboard;format="CF_HDROP"', list), []);
});

test('response schema is materialized outside the application bundle and refreshed on startup', async () => {
  const folder = await fs.mkdtemp(path.join(testRoot, 'schema-'));
  const workspace = new Workspace({ data: folder }); await workspace.init();
  assert.equal(workspace.responseSchema, path.join(folder, 'runtime', 'chat-response.schema.json'));
  const schema = JSON.parse(await fs.readFile(workspace.responseSchema, 'utf8'));
  assert.deepEqual(schema.required, ['title', 'response']);
  await fs.writeFile(workspace.responseSchema, '{}');
  await fs.writeFile(workspace.builderFile, 'User customized builder prompt');
  const restarted = new Workspace({ data: folder }); await restarted.init();
  assert.deepEqual(JSON.parse(await fs.readFile(restarted.responseSchema, 'utf8')), schema);
  assert.equal(await fs.readFile(restarted.builderFile, 'utf8'), 'User customized builder prompt');
  for (const threadId of [undefined, 'thread-A']) {
    const { args } = buildArgs({ cli: { prefix: [] }, assets: 'assets.js', cwd: folder, prompt: 'Test', threadId, responseSchema: restarted.responseSchema });
    assert.deepEqual(JSON.parse(await fs.readFile(args[args.indexOf('--output-schema') + 1], 'utf8')), schema);
  }
});
