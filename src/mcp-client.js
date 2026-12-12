import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { killTree } from './process.js';

export class McpClient {
  constructor(file, args = [], { env = process.env } = {}) { this.file = file; this.args = args; this.env = env; this.pending = new Map(); this.sequence = 0; }
  async connect() {
    this.child = spawn(this.file, this.args, { env: this.env, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    this.stderr = '';
    this.child.stderr.on('data', b => { this.stderr = (this.stderr + b).slice(-4000); });
    this.child.stdin.on('error', e => this.fail(e));
    this.child.on('error', e => this.fail(e));
    this.child.on('exit', code => this.fail(new Error(`Studio MCP exited (${code}): ${this.stderr}`)));
    this.lines = readline.createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    this.lines.on('line', line => {
      let message; try { message = JSON.parse(line); } catch { return; }
      if (message.method && message.id !== undefined) {
        const result = message.method === 'ping' ? { result: {} } : { error: { code: -32601, message: 'Client does not support this request' } };
        this.send({ jsonrpc: '2.0', id: message.id, ...result }); return;
      }
      const waiter = this.pending.get(message.id);
      if (!waiter) return;
      this.pending.delete(message.id); clearTimeout(waiter.timer);
      message.error ? waiter.reject(new Error(message.error.message)) : waiter.resolve(message.result);
    });
    const initialized = await this.request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'GPT Studio', version: '0.1.0' } });
    this.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    return initialized;
  }
  send(message) { this.child.stdin.write(JSON.stringify(message) + '\n'); }
  request(method, params = {}, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`MCP timeout: ${method}. Enable Studio as MCP server in Studio's Assistant settings.`)); }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      try { this.send({ jsonrpc: '2.0', id, method, params }); } catch (e) { this.pending.delete(id); clearTimeout(timer); reject(e); }
    });
  }
  fail(error) { for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(error); } this.pending.clear(); }
  close() { this.fail(new Error('MCP client closed')); this.lines?.close(); killTree(this.child); }
}
