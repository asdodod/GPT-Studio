import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { atomicJson, exists } from './runtime.js';

export const PROVIDER_KEYS = {
  deepseek: 'DEEPSEEK_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  claude: 'ANTHROPIC_API_KEY'
};
export const OPENROUTER_DEFAULT = 'openai/gpt-5.6-sol';
export const ACTIVE_PROVIDERS = ['codex', 'openrouter','opencode'];
const deepseekEfforts = ['low', 'high', 'max'];
export const PROVIDER_MODELS = [
  { model: 'deepseek/deepseek-flash', name: 'DeepSeek · V4 Flash', efforts: deepseekEfforts, defaultEffort: 'high', vision: true },
  { model: 'deepseek/deepseek-v4-pro', name: 'DeepSeek · V4 Pro', efforts: deepseekEfforts, defaultEffort: 'high', vision: false },
  { model: 'claude/sonnet', name: 'Claude Code · Sonnet', efforts: ['low', 'medium', 'high'], defaultEffort: 'high', vision: true },
  { model: 'claude/opus', name: 'Claude Code · Opus', efforts: ['low', 'medium', 'high', 'max'], defaultEffort: 'high', vision: true }
];
const OPENROUTER_ID = /^[a-z\d][a-z\d._-]{0,99}\/[a-z\d][a-z\d._:-]{0,149}$/i;

export function validateProviderSettings(values) {
  if ('openCodeModel' in values && (typeof values.openCodeModel!=='string'||values.openCodeModel&&!/^[\w.-]+\/[\w./:-]{1,200}$/.test(values.openCodeModel)))throw Error('OpenCode model must use provider/model');
  if ('model' in values && (typeof values.model !== 'string' || !(
    /^[a-zA-Z0-9._-]{0,100}$/.test(values.model) || PROVIDER_MODELS.some(entry => entry.model === values.model)
  ))) throw new Error('Invalid model name');
  if ('openRouterModel' in values && (typeof values.openRouterModel !== 'string' || !OPENROUTER_ID.test(values.openRouterModel))) {
    throw new Error('OpenRouter model ID must be in the publisher/model format.');
  }
  if ('openRouterVision' in values && typeof values.openRouterVision !== 'boolean') throw new Error('Invalid OpenRouter image setting');
}

export function providerSelection(settings, chat = {}) {
  const selected = chat.providerSelection?.id ?? (chat.threadId || chat.messages?.length ? '' : settings.model);
  const matched = PROVIDER_MODELS.find(entry => entry.model === selected);
  if (matched) {
    const [provider, model] = selected.split('/');
    return { id: selected, provider, model, vision: matched.vision, effort: matched.efforts.includes(settings.effort) ? settings.effort : matched.defaultEffort };
  }
  if(selected==='opencode')return {id:selected,provider:selected,model:chat.providerSelection?.model??settings.openCodeModel??'',vision:true};
  if (selected === 'openrouter') {
    const model = chat.providerSelection?.model || settings.openRouterModel || OPENROUTER_DEFAULT;
    return { id: selected, provider: selected, model, vision: chat.providerSelection?.vision ?? settings.openRouterVision, effort: undefined };
  }
  const model = /^[a-zA-Z0-9._-]{0,100}$/.test(settings.model || '') && !['openrouter','opencode'].includes(settings.model) ? settings.model : '';
  return { id: model, provider: 'codex', model, vision: true, effort: settings.effort };
}

export class ProviderKeys {
  constructor(data, secureStorage) { this.data = data; this.secureStorage = secureStorage; }
  file(provider) {
    if (!Object.hasOwn(PROVIDER_KEYS, provider)) throw new Error('Unknown provider');
    return path.join(this.data, 'credentials', provider + '.json');
  }
  async get(provider) {
    const value = await fs.readFile(this.file(provider), 'utf8').then(JSON.parse).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (!value) return process.env[PROVIDER_KEYS[provider]]?.trim() || '';
    this.checkEncryption();
    return this.secureStorage.decryptString(Buffer.from(value.encrypted, 'base64'));
  }
  checkEncryption() {
    if (!this.secureStorage?.isEncryptionAvailable() || this.secureStorage.getSelectedStorageBackend?.() === 'basic_text') {
      throw new Error('Encrypted system storage is unavailable.');
    }
  }
  async save(provider, key) {
    const file = this.file(provider);
    if (typeof key !== 'string' || (key && !/^[\x21-\x7e]{8,512}$/.test(key))) throw new Error('Invalid API key');
    if (!key) await fs.unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
    else {
      this.checkEncryption();
      const encrypted = this.secureStorage.encryptString(key).toString('base64');
      await atomicJson(file, { encrypted });
    }
  }
  async status(provider) {
    return { saved: await exists(this.file(provider)), environment: !!process.env[PROVIDER_KEYS[provider]]?.trim() };
  }
}

export function withoutProviderKeys(env) {
  const variables = new Set(Object.values(PROVIDER_KEYS));
  return Object.fromEntries(Object.entries(env).filter(([key]) => !variables.has(key.toUpperCase())));
}

export function redactProviderKey(value, key) {
  return key && typeof value === 'string' ? value.replaceAll(key, '[API key redacted]') : value;
}

export async function findClaude() {
  const exe = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const paths = [
    process.env.GPT_STUDIO_CLAUDE_BIN,
    path.join(os.homedir(), '.local', 'bin', exe),
    ...(process.platform === 'win32' && process.env.LOCALAPPDATA ? [
      path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', exe),
      path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages', 'Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe', exe)
    ] : []),
    ...(process.env.PATH || '').split(path.delimiter).filter(Boolean).map(dir => path.join(dir.replace(/^"|"$/g, ''), exe))
  ];
  for (const file of paths) if (file && (await fs.stat(file).catch(() => null))?.isFile()) return { file, prefix: [] };
  return null;
}

export function claudeEnvironment(env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) =>
    !/^(CLAUDECODE$|CLAUDE_CODE_USE_|ANTHROPIC_BASE_URL$|ANTHROPIC_CUSTOM_HEADERS$|ANTHROPIC_AUTH_TOKEN$)/i.test(name)
  ));
}

export function responsesProviderConfig(provider, catalog, endpoint) {
  if (provider === 'deepseek') return [
    '-c', 'model_provider="gpt_studio_deepseek"',
    '-c', `model_providers.gpt_studio_deepseek={name="DeepSeek",base_url=${JSON.stringify(endpoint || 'https://api.deepseek.com')},wire_api="responses",env_key="DEEPSEEK_API_KEY"}`,
    '-c', 'model_catalog_json=' + JSON.stringify(catalog)
  ];
  if (provider === 'openrouter') {
    const auth = process.platform === 'win32'
      ? { command: path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), args: ['-NoProfile', '-NonInteractive', '-Command', '[Console]::Write($env:OPENROUTER_API_KEY)'] }
      : { command: '/usr/bin/printenv', args: ['OPENROUTER_API_KEY'] };
    return [
      '-c', 'model_provider="gpt_studio_openrouter"',
      '-c', 'features.code_mode=false',
      ...(catalog ? ['-c', 'model_catalog_json=' + JSON.stringify(catalog)] : []),
      '-c', `model_providers.gpt_studio_openrouter={name="OpenRouter",request_max_retries=0,stream_max_retries=0,base_url=${JSON.stringify(endpoint || 'https://openrouter.ai/api/v1')},wire_api="responses",auth={command=${JSON.stringify(auth.command)},args=${JSON.stringify(auth.args)}}}`
    ];
  }
  return provider === 'codex' ? ['-c', 'model_provider="openai"'] : [];
}

export const DEEPSEEK_CATALOG = {
  models: PROVIDER_MODELS.filter(m => m.model.startsWith('deepseek/')).map((entry, priority) => ({
    slug: entry.model.split('/')[1],
    display_name: entry.name,
    description: entry.vision ? 'Accepts images and text.' : 'Accepts text.',
    default_reasoning_level: entry.defaultEffort,
    supported_reasoning_levels: entry.efforts.map(effort => ({ effort, description: effort })),
    shell_type: 'shell_command',
    visibility: 'list',
    supported_in_api: true,
    tool_mode: 'direct',
    minimal_client_version: '0.164.0',
    priority,
    base_instructions: 'Follow the GPT Studio task instructions and use the available Studio tools.',
    supports_reasoning_summaries: false,
    support_verbosity: true,
    default_verbosity: 'low',
    default_reasoning_summary: 'none',
    apply_patch_tool_type: 'freeform',
    experimental_supported_tools: [],
    truncation_policy: { mode: 'tokens', limit: 10000 },
    supports_parallel_tool_calls: true,
    context_window: 1048576,
    max_context_window: 1048576,
    effective_context_window_percent: 95,
    input_modalities: entry.vision ? ['text', 'image'] : ['text']
  }))
};

export function openRouterCatalog(model, vision) {
  return { models: [{
    ...DEEPSEEK_CATALOG.models[0],
    slug: model,
    display_name: model,
    description: 'Model served by OpenRouter.',
    context_window: 65536,
    max_context_window: 65536,
    apply_patch_tool_type: null,
    input_modalities: vision ? ['text', 'image'] : ['text']
  }] };
}
