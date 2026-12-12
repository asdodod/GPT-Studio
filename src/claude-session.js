import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { startCodexSession } from './codex-session.js';
import { McpClient } from './mcp-client.js';
import { killTree } from './process.js';
import { claudeEnvironment, withoutProviderKeys, redactProviderKey } from './providers.js';
import { atomicJson } from './runtime.js';

const blockedStudio = ['generate_mesh', 'generate_procedural_model', 'subagent'];
const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

async function claudeInput(input) {
  const content = await Promise.all(input.map(async part => {
    if (part.type === 'text') return { type: 'text', text: part.text };
    const media_type = mime[path.extname(part.path).toLowerCase()];
    if (!media_type) throw new Error('Claude Code does not support this image format.');
    const image = await fs.readFile(part.path);
    return { type: 'image', source: { type: 'base64', media_type, data: image.toString('base64') } };
  }));
  return JSON.stringify({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null }) + '\n';
}

export function startClaudeSession(options, onEvent, onClose) {
  return startCodexSession(options, onEvent, onClose, {
    discoverMcp: async () => [],
    createClient: (cli, _, hooks) => new ClaudeClient(cli, options, hooks)
  });
}

export class ClaudeClient {
  constructor(cli, options, { onNotification }) {
    this.cli = cli;
    this.options = options;
    this.notifyApp = onNotification;
    this.queued = [];
    this.tools = new Map();
  }

  notify() {}

  async request(method, params) {
    switch (method) {
      case 'initialize':
      case 'config/mcpServer/reload':
        return {};
      case 'thread/start':
      case 'thread/resume': {
        this.threadId = params.threadId || randomUUID();
        this.resuming = !!params.threadId;
        const toolBridge = path.join(path.dirname(this.options.assets), 'claude-mcp.cjs');
        const server = (command, args, env = {}) => ({
          command: process.execPath, args: [toolBridge, command, ...args], env: { ...env, ELECTRON_RUN_AS_NODE: '1' }
        });
        const mcpServers = {
          studio_assets: server(process.execPath, [this.options.assets], {
            STUDIO_CODEX_DATA: this.options.env.STUDIO_CODEX_DATA,
            STUDIO_CODEX_WORKSPACE: this.options.cwd
          })
        };
        if (this.options.studio) mcpServers.Roblox_Studio = server(this.options.studio, []);
        this.mcpConfig = path.join(params.cwd, '.gpt-studio-claude-mcp.json');
        this.promptFile = path.join(params.cwd, '.gpt-studio-claude-prompt.txt');
        await atomicJson(this.mcpConfig, { mcpServers });
        await fs.writeFile(this.promptFile, params.developerInstructions, 'utf8');
        return { thread: { id: this.threadId } };
      }
      case 'mcpServerStatus/list': {
        const probe = new McpClient(this.options.studio, [], { env: withoutProviderKeys(this.options.env) });
        this.probe = probe;
        try {
          await probe.connect();
          const list = await probe.request('tools/list');
          const exposed = list.tools.filter(item => !blockedStudio.includes(item.name));
          return { data: [{ name: 'Roblox_Studio', tools: Object.fromEntries(exposed.map(item => [item.name, item])) }] };
        } finally { probe.close(); this.probe = null; }
      }
      case 'turn/start': {
        const input = await claudeInput(params.input);
        if (this.closed) throw new Error('TASK_STOPPED');
        this.turnId = randomUUID();
        this.run(input, params);
        return { turn: { id: this.turnId } };
      }
      case 'turn/steer': {
        const input = await claudeInput(params.input);
        if (!this.child || this.closed || this.turnId !== params.expectedTurnId) throw new Error('No active turn');
        this.queued.push(input);
        return {};
      }
      case 'turn/interrupt':
        this.interrupted = true;
        killTree(this.child);
        return {};
      default:
        throw new Error(`Unsupported Claude Code request: ${method}`);
    }
  }

  run(input, params) {
    const args = [...this.cli.prefix, '--print', '--verbose', '--input-format', 'stream-json', '--output-format', 'stream-json',
      '--restricted', '--setting-sources', '', '--disable-slash-commands', '--tools', '', '--permission-mode', 'dontAsk',
      '--strict-mcp-config', '--mcp-config', this.mcpConfig, '--append-system-prompt-file', this.promptFile,
      this.resuming ? '--resume' : '--session-id', this.threadId,
      '--json-schema', JSON.stringify(params.outputSchema), '--model', params.model, '--effort', params.effort,
      '--allowedTools', 'mcp__studio_assets__*,mcp__Roblox_Studio__*',
      '--disallowedTools', blockedStudio.map(tool => 'mcp__Roblox_Studio__' + tool).join(',')];
    const env = claudeEnvironment({ ...this.options.env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' });
    const child = spawn(this.cli.file, args, { cwd: this.options.cwd, env, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child;
    this.tools.clear();
    let result, stderr = '', launchError;
    const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', line => {
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (message.type === 'result') result = message;
      else if (message.type === 'assistant' || message.type === 'user') this.toolEvents(message);
    });
    child.stderr.on('data', data => { stderr = (stderr + data).slice(-3000); });
    child.on('error', error => { launchError = error.message; });
    child.on('close', code => {
      lines.close();
      this.child = null;
      if (this.closed) return;
      const status = this.interrupted ? 'interrupted' : !code && result && !result.is_error && result.subtype === 'success' ? 'completed' : 'failed';
      if (status === 'completed') {
        this.resuming = true;
        this.emit('thread/persisted', {});
        const next = this.queued.shift();
        if (next) { this.run(next, params); return; }
        const text = result.structured_output ? JSON.stringify(result.structured_output) : String(result.result || '');
        if (text) this.emit('item/completed', { item: { id: randomUUID(), type: 'agentMessage', phase: 'final_answer', text } });
      }
      const rawError = result?.errors?.join('\n') || result?.result || launchError || stderr || 'Claude Code did not return a result.';
      const message = redactProviderKey(rawError, env.ANTHROPIC_API_KEY).slice(0, 4000);
      this.emit('turn/completed', { turn: { id: this.turnId, status, ...(status === 'failed' ? { error: { message } } : {}) } });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  }

  emit(method, params) { this.notifyApp(method, { ...params, threadId: this.threadId, turnId: this.turnId }); }

  toolEvents(message) {
    for (const part of message.message?.content || []) {
      if (part.type === 'tool_use') {
        const name = /^mcp__(Roblox_Studio|studio_assets)__(.+)$/.exec(part.name);
        if (!name) continue;
        const item = { id: part.id, type: 'mcpToolCall', server: name[1], tool: name[2], arguments: part.input, status: 'inProgress' };
        this.tools.set(part.id, item);
        this.emit('item/started', { item });
      } else if (part.type === 'tool_result' && this.tools.has(part.tool_use_id)) {
        const item = this.tools.get(part.tool_use_id);
        this.tools.delete(part.tool_use_id);
        const content = typeof part.content === 'string' ? [{ type: 'text', text: part.content }] : part.content || [];
        this.emit('item/completed', { item: { ...item, status: part.is_error ? 'failed' : 'completed', result: { content, isError: part.is_error } } });
      }
    }
  }

  close() { this.closed = true; this.probe?.close(); killTree(this.child); }
}
