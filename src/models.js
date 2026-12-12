import packageInfo from '../package.json' with { type: 'json' };
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { findCodex } from './runtime.js';
import { killTree } from './process.js';

// Ask the official CLI for its catalog. No credentials are read by GPT Studio,
// and listing models never starts an inference turn.
export async function listModels(cliOverride) {
  const cli = cliOverride || await findCodex();
  if (!cli) throw new Error('Codex CLI не найден.');
  const child = spawn(cli.file, [...cli.prefix, 'app-server', '--listen', 'stdio://'], { windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map(); let sequence = 0, stderr = '';
  const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  const fail = error => { for (const p of pending.values()) { clearTimeout(p.timer); p.reject(error); } pending.clear(); };
  const send = value => child.stdin.write(JSON.stringify(value) + '\n');
  child.stderr.on('data', b => { stderr = (stderr + b).slice(-3000); });
  child.stdin.on('error', fail); child.on('error', fail);
  child.on('exit', code => fail(new Error(`Не удалось получить модели Codex (${code}). ${stderr}`)));
  lines.on('line', line => {
    let message; try { message = JSON.parse(line); } catch { return; }
    const p = pending.get(message.id); if (!p) return;
    pending.delete(message.id); clearTimeout(p.timer);
    message.error ? p.reject(new Error(message.error.message)) : p.resolve(message.result);
  });
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('Codex не ответил при загрузке моделей. Повторите попытку.')); }, 20000);
    pending.set(id, { resolve, reject, timer });
    try { send({ id, method, params }); } catch (e) { clearTimeout(timer); pending.delete(id); reject(e); }
  });
  try {
    await request('initialize', { clientInfo: { name: 'gpt_studio', title: 'GPT Studio', version: packageInfo.version }, capabilities: {} });
    send({ method: 'initialized', params: {} });
    const models = []; let cursor = null;
    for (let page = 0; page < 10; page++) {
      const result = await request('model/list', { limit: 100, cursor, includeHidden: false });
      for (const m of result.data || []) {
        if (m.hidden || typeof m.model !== 'string') continue;
        models.push({ model: m.model, name: m.displayName || m.model, description: m.description || '', isDefault: !!m.isDefault, defaultEffort: m.defaultReasoningEffort || 'high', efforts: (m.supportedReasoningEfforts || []).map(e => e.reasoningEffort).filter(Boolean) });
      }
      cursor = result.nextCursor; if (!cursor) break;
    }
    return [...new Map(models.map(m => [m.model, m])).values()];
  } finally { fail(new Error('Catalog request closed')); lines.close(); killTree(child); }
}
