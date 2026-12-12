import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { startCodexSession } from '../src/codex-session.js';
import { Workspace } from '../src/workspace.js';

const testRoot = path.resolve('.data/tests');
await fs.mkdir(testRoot, { recursive: true });
async function folder() { return fs.mkdtemp(path.join(testRoot, 'steer-')); }
async function until(predicate) { for (let i = 0; i < 200; i++) { if (predicate()) return; await new Promise(r => setTimeout(r, 5)); } throw new Error('Condition timed out'); }

async function controllerFixture({ threadId, race = false } = {}) {
  const data = await folder(), schema = path.join(data, 'response.json'); await fs.writeFile(schema, '{"type":"object"}');
  let hooks, closed = [], calls = [], starts = 0;
  const emit = (method, params) => hooks.onNotification(method, { threadId: 'thread-A', ...params });
  const fake = { close() {}, notify() {}, async request(method, params) {
    calls.push({ method, params });
    if (method === 'initialize') return {};
    if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: 'thread-A' } };
    if (method === 'turn/start') { const id = 'turn-' + ++starts; emit('turn/started', { turn: { id } }); return { turn: { id } }; }
    if (method === 'turn/steer') {
      if (race) { emit('turn/completed', { turn: { id: 'turn-1', status: 'completed' } }); throw new Error('no active turn'); }
      return { turnId: params.expectedTurnId };
    }
    if (method === 'turn/interrupt') { emit('turn/completed', { turn: { id: params.turnId, status: 'interrupted' } }); return {}; }
    throw new Error(method);
  } };
  const session = startCodexSession({ cli: { file: 'fake', prefix: [] }, cwd: data, assets: 'assets.js', prompt: 'Original', builderPrompt:'Builder direction', designPrompt:'GUI direction', animationPrompt:'Animation direction', gameplayPrompt:'Playable game direction', responseSchema: schema, threadId }, () => {}, result => closed.push(result), { discoverMcp:async()=>[],createClient: (_cli, _config, options) => { hooks = options; return fake; } });
  await until(() => starts === 1);
  const instructions=calls.find(call=>['thread/start','thread/resume'].includes(call.method)).params.developerInstructions;
  for(const value of ['Builder direction','GUI direction','Animation direction','Playable game direction'])assert.ok(instructions.includes(value));
  return { session, emit, calls, closed };
}

test('steering uses the active turn ID with local images, without restarting the turn', async () => {
  const fixture = await controllerFixture({ threadId: 'thread-A' });
  try {
    const result = await fixture.session.steer({ prompt: 'Make the door blue', images: ['C:\\Shots\\door.png'], attachedFiles: [{ path: 'attachments/note.txt', name: 'note.txt', kind: 'file' }] });
    assert.equal(result.turnId, 'turn-1');
    const steer = fixture.calls.find(call => call.method === 'turn/steer');
    assert.equal(steer.params.expectedTurnId, 'turn-1'); assert.equal(steer.params.threadId, 'thread-A');
    assert.equal(steer.params.input[1].type, 'localImage'); assert.equal(steer.params.input[1].path, 'C:\\Shots\\door.png');
    assert.ok(steer.params.input[0].text.includes('attachments/note.txt'));
    assert.equal(fixture.calls.filter(call => call.method === 'turn/start').length, 1);
    assert.ok(fixture.calls.some(call => call.method === 'thread/resume' && call.params.threadId === 'thread-A'));
    fixture.emit('turn/completed', { turn: { id: 'turn-1', status: 'completed' } });
    await until(() => fixture.closed.length === 1); assert.equal(fixture.closed[0].code, 0);
  } finally { fixture.session.stop(); }
});

test('correction racing turn completion starts once on the same thread; stop stays effective', async () => {
  const fixture = await controllerFixture({ race: true });
  try {
    const result = await fixture.session.steer({ prompt: 'Correction' });
    assert.equal(result.turnId, 'turn-2');
    assert.equal(fixture.calls.filter(call => call.method === 'turn/start').length, 2);
    assert.equal(fixture.calls.filter(call => call.method === 'thread/start').length, 1);
    assert.equal(fixture.closed.length, 0);
    fixture.session.stop(); await until(() => fixture.closed.length === 1);
    assert.equal(fixture.closed[0].code, 130);
    await assert.rejects(() => fixture.session.steer({ prompt: 'Late correction' }), /TURN_NOT_ACTIVE/);
  } finally { fixture.session.stop(); }
});

test('workspace serializes corrections, saves accepted images, and retains rejected drafts', async () => {
  const data = await folder(); let startCount = 0, close, event, delivered = [], rejectNext = true;
  const workspace = new Workspace({ data, resolveCodex: async () => ({ file: 'fake', prefix: [] }), resolveStudio: async () => 'StudioMCP.exe', run: (_options, emit, closed) => {
    startCount++; close = closed; event = emit; emit({ type: 'thread.started', thread_id: 'thread-A' });
    return { stop() { closed({ code: 130 }); }, async steer(input) { if (rejectNext) { rejectNext = false; throw new Error('Delivery failed'); } delivered.push(input); await new Promise(r => setTimeout(r, 5)); return { turnId: 'turn-A' }; } };
  } });
  await workspace.init(); const chat = await workspace.createChat(), other = await workspace.createChat();
  await workspace.send(chat.id, 'Original task');
  const image = await workspace.attachBytes('correction.png', new Uint8Array([1, 2, 3]));
  await assert.rejects(() => workspace.send(chat.id, 'First correction', [image.id]), /Delivery failed/);
  assert.ok(workspace.attachments.has(image.id)); assert.equal(chat.messages.length, 1);
  await assert.rejects(() => workspace.send(other.id, 'Other task'), /OTHER_CHAT_RUNNING/);
  await Promise.all([workspace.send(chat.id, 'First correction', [image.id]), workspace.send(chat.id, 'Second correction')]);
  assert.equal(startCount, 1); assert.deepEqual(delivered.map(input => input.prompt), ['First correction', 'Second correction']);
  assert.ok((await fs.stat(delivered[0].images[0])).isFile()); assert.ok(!workspace.attachments.has(image.id));
  assert.deepEqual(chat.messages.filter(m => m.role === 'user').map(m => m.text), ['Original task', 'First correction', 'Second correction']);
  event({ type: 'item.completed', item: { type: 'agent_message', text: '{"title":"Corrected task","response":"Done"}' } });
  const job = workspace.jobs.get(chat.id); close({ code: 0 }); await job.done;
  assert.equal(chat.messages.at(-1).text, 'Done'); assert.equal(workspace.jobs.size, 0);
});
