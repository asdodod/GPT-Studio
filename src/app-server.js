import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { killTree } from './process.js';

export class AppServerClient {
  constructor(cli, config, { cwd, env, onNotification = () => {}, onExit = () => {} } = {}) {
    this.pending = new Map(); this.sequence = 0; this.closed = false; this.onNotification = onNotification;
    this.child = spawn(cli.file, [...cli.prefix, 'app-server', ...config, '--listen', 'stdio://'], { cwd, env: env || process.env, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    this.stderr = '';
    this.child.stderr.on('data', bytes => { this.stderr = (this.stderr + bytes).slice(-8000); });
    this.child.stdin.on('error', error => this.fail(error));
    this.child.on('error', error => { this.fail(error); onExit(error); });
    this.child.on('close', code => { const error = new Error(this.stderr || `Codex app-server exited (${code})`); this.fail(error); if (!this.closed) onExit(error); });
    this.lines = readline.createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    this.lines.on('line', line => {
      if (this.closed) return;
      let message; try { message = JSON.parse(line); } catch { return; }
      if (message.method && message.id !== undefined) {
        // MCP trust is configured per server. Other approval requests are not auto-approved.
        if (message.method === 'item/tool/requestUserInput') this.send({ id: message.id, result: { answers: {} } });
        else this.send({ id: message.id, error: { code: -32601, message: 'GPT Studio cannot answer this interactive request' } });
        return;
      }
      if (message.method) { this.onNotification(message.method, message.params || {}); return; }
      const pending = this.pending.get(message.id); if (!pending) return;
      this.pending.delete(message.id); clearTimeout(pending.timer);
      if (message.error) { const error = new Error(message.error.message); error.code = message.error.code; pending.reject(error); }
      else pending.resolve(message.result);
    });
  }
  send(value) { if (this.closed) throw new Error('Codex connection is closed'); this.child.stdin.write(JSON.stringify(value) + '\n'); }
  notify(method, params = {}) { this.send({ method, params }); }
  request(method, params, timeout = 60000) {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new Error('Codex connection is closed'));
      const id = ++this.sequence;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Codex request timed out: ${method}`)); }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      try { this.send({ id, method, params }); } catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }
  fail(error) { for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(error); } this.pending.clear(); }
  close() { if (this.closed) return; this.closed = true; this.fail(new Error('Codex connection is closed')); this.lines.close(); killTree(this.child); }
}
