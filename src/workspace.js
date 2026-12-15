import {isGfxTask,parseGfxCard,priorGfxReference} from './thumb-chat.js';
import {findOpenCode,startOpenCodeSession,listOpenCodeModels} from './opencode-session.js';
import { taskLog } from './task-log.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA, ROOT, atomicJson, findCodex, findStudioMcp, findBlender, contained } from './runtime.js';
import { Store } from './store.js';
import { capture } from './process.js';
import { McpClient } from './mcp-client.js';
import { discoverStudioWindows } from './studio-connection.js';
import { startCodexSession } from './codex-session.js';
import { startClaudeSession } from './claude-session.js';
import { claudeAuthStatus } from './claude-connection.js';
import { ACTIVE_PROVIDERS, DEEPSEEK_CATALOG, findClaude, OPENROUTER_DEFAULT, PROVIDER_KEYS, PROVIDER_MODELS, ProviderKeys, providerSelection, redactProviderKey, validateProviderSettings, withoutProviderKeys } from './providers.js';
import { listModels } from './models.js';
import { saveAttachment, publicAttachment, stageAttachments, retainedImages, MAX_ATTACHMENTS } from './attachments.js';
import { installPrompts } from './prompt-files.js';
import { STYLE_IDS, designContext, resolveDesignDirection, isUiDesignTask } from './design-system.js';
import { materializeDesignGuide } from './ui-design-guide.js';
import { developmentContext } from './development-reference.js';
import { needsVisualReview, isEnvironmentReferenceRequest } from './studio-vision.js';
import { resolveRenderStyle } from './render-style.js';
import { environmentPlanContext } from './environment-plan.js';
import { gamePlanContext } from './game-plan.js';
import { gameFocus, gameDirection } from './game-review.js';
import { buildingReferenceContext } from './building-reference.js';
import { compactToolText } from './tool-summary.js';

export const DEFAULT_SETTINGS = { theme: 'dark', language: 'en', animations: true, autoPlaytest: false, builderEnabled: true, uiDesignEnabled: true, guiStyle: 'auto', model: '', effort: 'high', openRouterModel: OPENROUTER_DEFAULT, openRouterVision: true };

export function summarizeEvent(event) {
  const item = event.item;
  if(event.type==='playtest_cleanup')return {role:'tool',text:'Завершение плейтеста',detail:JSON.stringify({studioId:event.studioId,status:event.status,error:event.error}),status:['stopped','already_stopped'].includes(event.status)?'completed':'failed'};
  if(event.type==='visual_review')return {role:'tool',text:'Визуальная проверка',detail:JSON.stringify({stage:event.stage,status:event.status,pass:event.pass??event.passes,path:event.path,studioId:event.studioId,message:event.message}),status:event.status,...(event.localNotesAfter?.length ? {localNotesAfter:event.localNotesAfter} : {})};
  if (event.type === 'error' || event.type === 'turn.failed') return { role: 'error', text: event.message || event.error?.message || 'Codex failed' };
  if (event.type !== 'item.completed' || !item) return null;
  if(item.type==='reasoning')return typeof item.text==='string'&&item.text.trim()?{role:'reasoning',text:item.text.slice(0,16000),status:item.status,sourceId:item.id}:null;
  if (item.type === 'agent_message') {
    const text = item.unannotatedText ?? item.text;
    const notes = item.unannotatedText === undefined ? {} : { localNotesBefore: item.localNotesBefore, localNotesAfter: item.localNotesAfter };
    let structured; try { structured = JSON.parse(text); } catch {}
    if (typeof structured?.title === 'string' && typeof structured?.response === 'string') return { role: 'assistant', text: structured.response, generatedTitle: structured.title.replace(/\s+/g, ' ').trim().slice(0, 80), ...notes };
    return { role: 'assistant', text: text || '', ...notes };
  }
  if (item.type === 'mcp_tool_call') {
    const text = item.result?.content?.filter(c => c.type === 'text').map(c => c.text).join('\n') || '';
    let artifact=parseGfxCard(item,text);
    if(item.server==='studio_assets'&&item.tool==='environment_plan'&&!item.error&&!item.result?.isError){
      try{const r=JSON.parse(text);if(r.status==='plan_drawing'&&/^[0-9a-f-]{36}$/.test(r.job_id||''))artifact={type:'environment-plan',id:r.job_id,label:String(r.label||'Environment working plan').slice(0,120)};}catch{}
    }
    // Do not persist giant binary images or arbitrary entire Studio assets in chat history.
    return { role: 'tool', text: `${item.server || ''} · ${item.tool || 'Studio'}`, detail: compactToolText(item.error?.message || text).slice(0, 16000), status: item.error||item.result?.isError?'failed':item.status, arguments: compactToolText(JSON.stringify(item.arguments || {})).slice(0, 4000),...(artifact?{artifact}:{}) };
  }
  if (item.type === 'command_execution') return { role: 'tool', text: 'Команда', detail: [item.command, item.aggregated_output].filter(Boolean).join('\n').slice(-12000), status: item.status };
  if (item.type === 'file_change') return { role: 'tool', text: 'Изменены файлы', detail: (item.changes || []).map(c => c.path).join('\n'), status: item.status };
  return null;
}
export class Workspace {
  constructor({ data = DATA, root = ROOT, emit = () => {}, run = startCodexSession, runClaude = startClaudeSession, assets, previewImage, secureStorage, resolveClaude = findClaude, resolveCodex = findCodex, resolveStudio = findStudioMcp, activeProviders = ACTIVE_PROVIDERS } = {}) {
    this.data = data; this.root = root; this.emit = emit; this.run = run; this.assets = assets || path.join(ROOT, 'src', 'assets-mcp.js');
    this.store = new Store(data); this.jobs = new Map(); this.settings = {}; this.attachments = new Map();
    this.previewImage = previewImage;
    this.runClaude = runClaude;
    this.resolveClaude = resolveClaude;
    this.activeProviders = new Set(activeProviders);
    this.providerKeys = new ProviderKeys(data, secureStorage);
    this.resolveCodex = resolveCodex; this.resolveStudio = resolveStudio;
  }
  async init() {
    await this.store.init();
    // External executables cannot read Electron's virtual app.asar filesystem.
    // Refresh this app-owned file on startup so schema updates reach existing installs.
    this.responseSchema = path.join(this.data, 'runtime', 'chat-response.schema.json');
    await atomicJson(this.responseSchema, JSON.parse(await fs.readFile(path.join(this.root, 'assets', 'chat-response.schema.json'), 'utf8')));
    this.providerCatalog = path.join(this.data, 'runtime', 'deepseek-models.json');
    await atomicJson(this.providerCatalog, DEEPSEEK_CATALOG);
    const prompts = await installPrompts(this.data, this.root);
    this.builderFile = prompts['roblox-builder.md']; this.designFile = prompts['roblox-ui.md']; this.animationFile = prompts['roblox-animation.md'];
    this.gfxFile = prompts['roblox-gfx.md'];
    this.gameplayFile = prompts['roblox-gameplay.md'];
    this.vfxFile = prompts['roblox-vfx.md'];
    this.assetPromptFile = prompts['roblox-assets.md'];
    this.lightingPromptFile = prompts['roblox-lighting.md'];
    const saved = await fs.readFile(path.join(this.data, 'settings.json'), 'utf8').then(JSON.parse).catch(() => null);
    this.settings = { ...DEFAULT_SETTINGS, ...saved };
    // Profiles created before the welcome screen already have preferences or chats.
    this.settings.setupComplete = saved?.setupComplete ?? (saved !== null || this.store.list().length > 0);
    if (!this.activeProviders.has(providerSelection(this.settings).provider)) this.settings.model = '';
    if (!STYLE_IDS.includes(this.settings.guiStyle)) this.settings.guiStyle='auto';
    try { this.settings.renderStyle = resolveRenderStyle(this.settings.renderStyle); }
    catch { this.settings.renderStyle = resolveRenderStyle(); }
  }
  async status() {
    const [cli, studio, blender, providers] = await Promise.all([
      this.resolveCodex(), this.resolveStudio(), findBlender(this.settings.blenderPath), this.providerStatus()
    ]);
    let auth = { loggedIn: false, text: 'Codex CLI не найден' };
    if (cli) {
      try { const r = await capture(cli.file, [...cli.prefix, 'login', 'status']); auth = { loggedIn: r.code === 0, text: (r.stdout + r.stderr).split('\n').filter(s => !/WARNING:|arg0|PATH aliases|Отказано/.test(s)).join('\n').trim() }; }
      catch (e) { auth.text = e.message; }
    }
    return { cli: cli?.file || null, studio, blender, auth, providers, running: this.jobs.size > 0, data: this.data };
  }
  async providerStatus() {
    const [entries, claude] = await Promise.all([
      Promise.all(Object.keys(PROVIDER_KEYS).map(async id => [id, await this.providerKeys.status(id)])),
      this.activeProviders.has('claude') ? this.resolveClaude().then(claudeAuthStatus) : null
    ]);
    const providers = Object.fromEntries(entries);
    providers.opencode = {installed:!!(await findOpenCode())};
    providers.claude = { ...providers.claude, ...claude };
    for (const [id, state] of Object.entries(providers)) state.available = this.activeProviders.has(id);
    return providers;
  }
  async useOnlyConnectedEngine(status) {
    if (!this.settings.model && !status.auth.loggedIn && this.activeProviders.has('claude') && status.providers.claude.loggedIn) {
      await this.saveSettings({ model: 'claude/sonnet', claudeAuthMethod: 'cli' });
    } else if (!this.settings.model && !status.auth.loggedIn && this.activeProviders.has('openrouter') && (status.providers.openrouter?.saved || status.providers.openrouter?.environment)) {
      await this.saveSettings({ model: 'openrouter' });
    }
  }
  async saveProviderKey(provider, key) {
    if (!this.activeProviders.has(provider)) throw new Error('PROVIDER_DISABLED');
    await this.providerKeys.save(provider, key);
    if (provider === 'claude') await this.saveSettings({ claudeAuthMethod: key ? 'key' : 'auto' });
    return this.providerStatus();
  }
  async checkStudio() {
    const executable = await this.resolveStudio();
    if (!executable) throw new Error('STUDIO_MCP_NOT_FOUND');
    const client = new McpClient(executable);
    try {
      await client.connect();
      const windows = await discoverStudioWindows(client);
      return { connected: windows.length > 0 };
    } finally { client.close(); }
  }
  listChats() { return this.store.list().map(c => ({ ...c, running: this.jobs.has(c.id) })); }
  async openCodeModels(refresh=false) {
    if(!this.activeProviders.has('opencode'))return [];
    if(!refresh&&this.ocCache&&Date.now()-this.ocCache.at<300000)return this.ocCache.models;
    if(!this.ocRequest)this.ocRequest=(async()=>{
      const cli=await findOpenCode();
      let models;
      try{models=await listOpenCodeModels(cli,refresh)}
      catch{models=refresh?await listOpenCodeModels(cli).catch(()=>[]):[]}
      if(!models.length&&this.ocCache)return this.ocCache.models;
      if(models.length)this.ocCache={at:Date.now(),models};
      return models;
    })().finally(()=>{this.ocRequest=null});
    return this.ocRequest;
  }
  async getModels(refresh = false) {
    const external = [...PROVIDER_MODELS, { model: 'openrouter', name: 'OpenRouter · ' + this.settings.openRouterModel }]
      .filter(entry => this.activeProviders.has(providerSelection({ model: entry.model }).provider));
    if (!refresh && this.modelCache && Date.now() - this.modelCache.at < 300000) return [...this.modelCache.models, ...external];
    if (!this.modelRequest) this.modelRequest = listModels().then(models => { this.modelCache = { at: Date.now(), models }; return models; }).finally(() => { this.modelRequest = null; });
    return [...await this.modelRequest.catch(() => this.modelCache?.models || []), ...external];
  }
  async createChat() { return this.store.create(this.settings.language === 'en' ? 'New chat' : 'Новый чат'); }
  async deleteChat(id) {
    if (this.jobs.has(id) || this.startingSend) throw new Error('Stop the task before deleting this chat.');
    await this.store.delete(id);
  }
  async updateChat(id, values) {
    const chat = this.store.get(id);
    if ('openCodeModel' in values) {
      if(this.jobs.has(id)||this.startingSend)throw Error('TURN_NOT_ACTIVE');
      if(chat.providerSelection?.id!=='opencode')throw Error('PROVIDER_NEW_CHAT');
      validateProviderSettings({openCodeModel:values.openCodeModel});
      chat.providerSelection.model=values.openCodeModel;
    }
    if ('title' in values) { if (typeof values.title !== 'string' || !values.title.trim()) throw new Error('Title required'); chat.title = values.title.trim().slice(0, 100); chat.titleSource = 'manual'; }
    await this.store.save(chat); return chat;
  }
  async saveSettings(values) {
    const allowed = ['theme', 'language', 'setupComplete', 'animations', 'autoPlaytest', 'builderEnabled', 'uiDesignEnabled', 'guiStyle', 'model', 'effort', 'blenderPath', 'renderStyle', 'openRouterModel', 'openRouterVision', 'openCodeModel', 'claudeAuthMethod'];
    for (const key of Object.keys(values)) if (!allowed.includes(key)) throw new Error('Unknown setting');
    if (values.theme && !['dark', 'light', 'system'].includes(values.theme)) throw new Error('Invalid theme');
    if ('language' in values && !['ru', 'en'].includes(values.language)) throw new Error('Invalid language');
    if ('guiStyle' in values && !STYLE_IDS.includes(values.guiStyle)) throw new Error('Invalid GUI style');
    if (values.effort && !['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'].includes(values.effort)) throw new Error('Invalid reasoning effort');
    validateProviderSettings(values);
    if ('model' in values && !this.activeProviders.has(providerSelection(values).provider)) throw new Error('PROVIDER_DISABLED');
    if ('claudeAuthMethod' in values && !['auto', 'key', 'cli'].includes(values.claudeAuthMethod)) throw new Error('Invalid Claude authentication method');
    for (const key of ['setupComplete', 'animations', 'autoPlaytest', 'builderEnabled', 'uiDesignEnabled']) if (key in values && typeof values[key] !== 'boolean') throw new Error('Invalid setting');
    const normalized = { ...values };
    if ('renderStyle' in values) normalized.renderStyle = resolveRenderStyle(values.renderStyle, this.settings.renderStyle);
    this.settings = { ...this.settings, ...normalized };
    const snapshot = structuredClone(this.settings);
    this.settingsWrite = (this.settingsWrite || Promise.resolve()).catch(() => {}).then(() => atomicJson(path.join(this.data, 'settings.json'), snapshot));
    await this.settingsWrite; return this.settings;
  }
  async attach(file) {
    const attachment = await saveAttachment(this.data, { file }, this.previewImage);
    this.attachments.set(attachment.id, attachment); return publicAttachment(attachment);
  }
  async attachBytes(name, bytes) {
    const attachment = await saveAttachment(this.data, { name, bytes }, this.previewImage);
    this.attachments.set(attachment.id, attachment); return publicAttachment(attachment);
  }
  async discardAttachment(id) {
    const attachment = this.attachments.get(id); if (!attachment) return;
    this.attachments.delete(id);
    await fs.unlink(attachment.path).catch(() => {}); await fs.rmdir(path.dirname(attachment.path)).catch(() => {});
  }
  async attachMany(files) {
    if (!Array.isArray(files) || files.length > MAX_ATTACHMENTS || files.some(file => typeof file !== 'string' || !path.isAbsolute(file))) throw new Error('ATTACHMENT_COUNT');
    const added = [];
    try { for (const file of files) added.push(await this.attach(file)); return added; }
    catch (error) { await Promise.all(added.map(a => this.discardAttachment(a.id))); throw error; }
  }
  async thumbnailInstructions() {
    return (await fs.readFile(this.gfxFile,'utf8'))+'\n'+await fs.readFile(path.join(this.root,'prompts','thumbnail-designer.md'),'utf8');
  }
  async send(id, text, attachmentIds = []) {
    if (!Array.isArray(attachmentIds) || attachmentIds.length > MAX_ATTACHMENTS || new Set(attachmentIds).size !== attachmentIds.length) throw new Error('ATTACHMENT_COUNT');
    if (typeof text !== 'string' || (!text.trim() && !attachmentIds.length) || text.length > 80000) throw new Error('Enter a message (up to 80,000 characters)');
    if (this.jobs.has(id)) return this.steer(id, text, attachmentIds);
    if (this.jobs.size || this.startingSend) throw new Error('OTHER_CHAT_RUNNING');
    this.startingSend = true;
    try {
    const chat = this.store.get(id);
    const selection = providerSelection(this.settings, chat);
    const { provider, model, effort, vision } = selection;
    if (!this.activeProviders.has(provider)) throw new Error('PROVIDER_DISABLED');
    const cli = await (provider==='opencode'? findOpenCode():provider === 'claude' ? this.resolveClaude() : this.resolveCodex());
    if(!cli&&provider==='opencode')throw Error('OPENCODE_NOT_INSTALLED');
    if (!cli) throw new Error(provider === 'claude' ? 'CLAUDE_NOT_INSTALLED' : 'Codex CLI is required.');
    const key = provider === 'opencode' || provider === 'codex' || (provider === 'claude' && this.settings.claudeAuthMethod === 'cli') ? '' : await this.providerKeys.get(provider);
    if (!key && (provider === 'deepseek' || provider === 'openrouter')) throw new Error(provider === 'deepseek' ? 'DEEPSEEK_KEY_REQUIRED' : 'OPENROUTER_KEY_REQUIRED');
    const knowledgeQuery = [...chat.messages.filter(message=>message.role==='user').slice(-2).map(message=>message.text || ''),text].join('\n');
    const greeting = !attachmentIds.length && /^(?:hi|hello|hey|привет|здравствуй(?:те)?|ку|алло|ало|ау|тест|test)[.!?\s]*$/iu.test(text.trim());
    const log = taskLog(this.data, provider);
    log('start');
    const gfx = isGfxTask(text,chat.messages,!!await fs.stat(path.join(this.data,'workspaces',chat.id,'thumbnail','project.json')).catch(()=>null));
    const studio = greeting ? null : await this.resolveStudio();
    if (!studio && !greeting && !gfx) log('studio.unavailable');
    if (!studio && !greeting && !gfx) throw new Error('Установите Roblox Studio. Официальный MCP-сервер не найден.');
    const attachments = attachmentIds.map(id => { const a = this.attachments.get(id); if (!a) throw new Error('Attachment not found'); return a; });
    if (!vision && attachments.some(a => a.kind === 'image')) throw new Error('PROVIDER_TEXT_ONLY');
    const { cwd, images, files } = await stageAttachments(this.data, chat.id, attachments);
    if(gfx&&vision&&!images.length){
      const prior=priorGfxReference(text,chat.messages);
      if(prior)images.push(...await retainedImages(cwd,prior,MAX_ATTACHMENTS));
    }
    const resumeReference = /^(?:продолжай|доделай|continue|finish it)[.!\s]*$/i.test(text.trim()) ||
      (/^(?:продолж|додел|исправ|передел|continue\b|finish\b|fix\b|revise\b)/i.test(text.trim()) &&
       /\b(?:map|environment|island)\b|карт[аыуе]|остров|ландшафт|окружени/i.test(text));
    const priorReference = !images.length && resumeReference
      ? chat.messages.filter(message => message.role === 'user').slice(-3).findLast(message =>
        message.attachments?.some(file => file.kind === 'image') && isEnvironmentReferenceRequest(message.text))
      : undefined;
    const environmentReferences = !vision ? [] : isEnvironmentReferenceRequest(text) && images.length ? images.slice(0, 2)
      : priorReference ? await retainedImages(cwd, priorReference.attachments) : [];
    const focus = gameFocus(text,chat.messages.filter(m=>m.role==='user').slice(-8).map(m=>m.text||''));
    const builderPrompt = (this.settings.builderEnabled ? await fs.readFile(this.builderFile, 'utf8') : '') + await environmentPlanContext(cwd);
    const designPrompt = this.settings.uiDesignEnabled ? (await fs.readFile(this.designFile, 'utf8'))+'\n'+designContext(this.settings.guiStyle,text) : '';
    const designReference = vision&&this.settings.uiDesignEnabled&&isUiDesignTask(text)?await materializeDesignGuide(cwd,resolveDesignDirection(this.settings.guiStyle,text),this.data):null;
    const animationPrompt = await fs.readFile(this.animationFile, 'utf8');
    const gameplayPrompt = (await fs.readFile(this.gameplayFile, 'utf8'))+'\n'+(await fs.readFile(this.vfxFile,'utf8'))+'\n'+(await fs.readFile(this.assetPromptFile,'utf8'))+'\n'+(await fs.readFile(this.lightingPromptFile,'utf8'))+'\n'+developmentContext(knowledgeQuery)+buildingReferenceContext(knowledgeQuery);
    const job = { starting: true, stopped: false, failed: false, queue: Promise.resolve(), vision, gfx }; this.jobs.set(id, job);
    job.done = new Promise(resolve => { job.resolveDone = resolve; });
    job.processReady = new Promise(resolve => { job.resolveProcess = resolve; });
    try {
      if (!chat.messages.length && chat.titleSource !== 'manual') { chat.title = this.settings.language === 'en' ? 'New chat' : 'Новый чат'; chat.titleSource = 'pending'; }
      if (!chat.providerSelection) chat.providerSelection = { provider, id: provider === 'codex' ? '' : selection.id, ...(['opencode','openrouter'].includes(provider) ? { model, vision } : {}) };
      await this.store.append(chat, { role: 'user', text: text.trim(), attachments: attachments.map(publicAttachment),...(gfx?{gfx:true}:{}) });
      this.emit({ type: 'chat.updated', chatId: id });
      const env = { ...withoutProviderKeys(process.env), STUDIO_CODEX_DATA: this.data };
      if (key) env[PROVIDER_KEYS[provider]] = key;
      const options = { cli, studio, assets: this.assets, cwd, threadId: chat.threadId, model, effort, provider, vision, providerCatalog: this.providerCatalog, autoPlaytest: this.settings.autoPlaytest, language:this.settings.language,visualReview:needsVisualReview(knowledgeQuery,images.length>0), prompt: text.trim() || (this.settings.language === 'en' ? 'Inspect the attachments.' : 'Посмотри вложения.'), builderPrompt, designPrompt, animationPrompt, gameplayPrompt, responseSchema: this.responseSchema, images, attachedFiles: files, designReference, env };
      options.log = (event, fields) => {
        log(event, fields);
        if (event === 'retry') this.emit({type:'provider.wait',chatId:id,seconds:Math.ceil(fields.delayMs/1000)});
      };
      if (greeting) {
        options.visualReview = false;
        options.builderPrompt = options.designPrompt = options.animationPrompt = options.gameplayPrompt = '';
      }
      options.environmentReferences = environmentReferences;
      if (gfx) {
        options.studioOptional=true;
        options.thumbnailPrompt = await this.thumbnailInstructions();
        options.environmentReferences=[];options.designReference=null;
        options.visualReview=false;
        options.gameFocus={};
      } else if (!greeting) {
        options.gameFocus = focus;
        options.gameplayPrompt += await gamePlanContext(cwd) + gameDirection(focus);
        if (focus.full || focus.model || focus.realism) options.visualReview = true;
      }
      if (!gfx && environmentReferences.length) options.visualReview = true;
      const event = e => {
        job.queue = job.queue.then(async () => {
          if (e.type === 'thread.started') { chat.threadId = e.thread_id; await this.store.save(chat); }
          if (await this.recordEvent(chat, e, key) === 'error') job.failed = true;
          // Public summaries stream without per-token disk writes; raw reasoning is never included.
          this.emit({ type: 'codex.event', chatId: id, event: { type: e.type, turnId: e.turn_id, item: e.item ? { id: e.item.id, type: e.item.type, tool: e.item.tool, server: e.item.server, status:e.item.status, text: ['agent_message','reasoning'].includes(e.item.type) ? redactProviderKey(e.item.text, key) : undefined } : undefined } });
        }).catch(e => this.emit({ type: 'app.error', message: e.message }));
      };
      const closed = result => {
        log(job.stopped ? 'stopped' : result.code ? 'failed' : 'success');
        job.ending = true;
        job.queue = job.queue.then(async () => {
          if (result.code && !job.failed) await this.store.append(chat, {
            role: 'error', ...(job.stopped ? { messageKey: 'taskStoppedNotice' } : result.messageKey ? {
              messageKey: result.messageKey, messageArgs: result.messageArgs, diagnostic: redactProviderKey(result.diagnostic, key)
            } : !result.error ? { messageKey: 'AGENT_EXITED', messageArgs: { code: result.code } } : {}),
            ...(result.localNotesAfter?.length ? { localNotesAfter: result.localNotesAfter } : {}),
            text: job.stopped
              ? this.settings.language === 'en'
                ? 'Task stopped. Changes already applied in Studio are preserved. If a playtest was started, stop it in Studio.'
                : 'Задача остановлена. Уже применённые изменения в Studio сохранены. Если был запущен playtest, остановите его в Studio.'
              : redactProviderKey(result.error, key) || (this.settings.language === 'en' ? `Agent exited with code ${result.code}` : `Агент завершился с кодом ${result.code}`)
          });
          this.jobs.delete(id); job.resolveDone(); this.emit({ type: 'chat.finished', chatId: id });
        }).catch(e => { this.jobs.delete(id); job.resolveDone(); this.emit({ type: 'app.error', message: e.message }); });
      };
      job.process = (provider==='opencode'?startOpenCodeSession:provider === 'claude' ? this.runClaude : this.run)(options, event, closed); job.starting = false;
      job.resolveProcess(job.process);
      if (job.stopped) job.process.stop();
      await Promise.all(attachments.map(a => this.discardAttachment(a.id)));
      return { started: true };
    } catch (e) { this.jobs.delete(id); job.resolveProcess(null); job.resolveDone(); throw e; }
    } finally { this.startingSend = false; }
  }
  async steer(id, text, attachmentIds) {
    const job = this.jobs.get(id);
    const request = (job.controls || Promise.resolve()).then(async () => {
      if (job.stopped || this.closing) throw new Error('TASK_STOPPED');
      if (job.ending || this.jobs.get(id) !== job) { await job.done; return this.send(id, text, attachmentIds); }
      const attachments = attachmentIds.map(id => { const attachment = this.attachments.get(id); if (!attachment) throw new Error('Attachment not found'); return attachment; });
      if (!job.vision && attachments.some(a => a.kind === 'image')) throw new Error('PROVIDER_TEXT_ONLY');
      const { cwd, images, files } = await stageAttachments(this.data, id, attachments);
      // A reference and its caption often arrive as separate corrections during a build.
      const enterArt = !job.gfx && isGfxTask(text, [], false);
      const thumbnailPrompt = enterArt ? await this.thumbnailInstructions() : undefined;
      if (enterArt && job.vision && !images.length) {
        const previous = this.store.get(id).messages.findLast(m => m.role === 'user');
        if (previous?.correction) images.push(...await retainedImages(cwd, previous.attachments, MAX_ATTACHMENTS));
      }
      const process = await job.processReady;
      if (job.stopped || this.closing) throw new Error('TASK_STOPPED');
      if (job.ending || !process) { await job.done; return this.send(id, text, attachmentIds); }
      const correction = job.queue.then(async () => {
        const result = await process.steer({ prompt: text.trim() || (this.settings.language === 'en' ? 'Apply this attachment to the current task.' : 'Учти это вложение в текущей задаче.'), images, attachedFiles: files, ...(enterArt ? {thumbnailPrompt} : {}) });
        if (enterArt) job.gfx = true;
        await this.store.append(this.store.get(id), { role: 'user', text: text.trim(), attachments: attachments.map(publicAttachment), correction: true, ...(enterArt ? {gfx:true} : {}) });
        return result;
      });
      job.queue = correction.catch(() => {});
      let result;
      try { result = await correction; }
      catch (error) {
        if (error.message === 'TURN_NOT_ACTIVE' && job.ending && !job.stopped && !this.closing) { await job.done; return this.send(id, text, attachmentIds); }
        throw error;
      }
      await Promise.all(attachments.map(a => this.discardAttachment(a.id)));
      this.emit({ type: 'chat.updated', chatId: id });
      return { steered: true, turnId: result?.turnId };
    });
    job.controls = request.catch(() => {}); return request;
  }
  async recordEvent(chat, event, key) {
    const summary = summarizeEvent(event);
    if (!summary) return;
    for (const field of ['text', 'detail', 'arguments', 'generatedTitle']) {
      if (typeof summary[field] === 'string') summary[field] = redactProviderKey(summary[field], key);
    }
    for (const field of ['localNotesBefore', 'localNotesAfter']) {
      if (summary[field]) summary[field] = summary[field].map(note => ({
        en: redactProviderKey(note.en, key), ru: redactProviderKey(note.ru, key)
      }));
    }
    const { generatedTitle, ...message } = summary;
    if (generatedTitle && chat.titleSource === 'pending') { chat.title = generatedTitle; chat.titleSource = 'ai'; }
    await this.store.append(chat, message);
    return message.role;
  }
  chatForDisplay(id){
    const chat=this.store.get(id);
    return {...chat,messages:chat.messages.map(message=>message.role==='tool'?{...message,detail:compactToolText(message.detail),arguments:compactToolText(message.arguments)}:message)};
  }
  stop(id) { const job = this.jobs.get(id); if (job) { job.stopped = true; job.process?.stop(); } }
  close() { this.closing = true; for (const [id, job] of this.jobs) { this.stop(id); job.process?.close?.(); } }
  async listAssets() {
    const base = path.join(this.data, 'assets'); const dirs = await fs.readdir(base, { withFileTypes: true }).catch(() => []);
    const assets = [];
    for (const dir of dirs) {
      if (!dir.isDirectory() || !/^[0-9a-f-]{36}$/.test(dir.name)) continue;
      const folder = contained(base, dir.name); const files = await fs.readdir(folder);
      const stat = await fs.stat(folder); let preview = null;
      if (files.includes('preview.png')) { const p = await fs.readFile(path.join(folder, 'preview.png')); if (p.length < 12 * 1024 * 1024) preview = 'data:image/png;base64,' + p.toString('base64'); }
      const metadata = await fs.readFile(path.join(folder, 'asset.json'), 'utf8').then(JSON.parse).catch(() => ({}));
      const registry=await fs.readFile(path.join(folder,'uploads.json'),'utf8').then(JSON.parse).catch(()=>({}));
      const uploads=Array.isArray(registry.uploads)?registry.uploads.filter(item=>typeof item.name==='string'&&/^rbxassetid:\/\/[1-9][0-9]*$/.test(item.assetId)).map(item=>({name:item.name,assetId:item.assetId})):[];
      assets.push({ id: dir.name, name: typeof metadata.label === 'string' ? metadata.label.slice(0, 100) : undefined, kind: metadata.kind, folder, files: files.filter(f => /\.(blend|fbx|glb|png|svg)$/.test(f)), preview, uploads, time: stat.mtimeMs });
    }
    return assets.sort((a, b) => b.time - a.time).slice(0, 30);
  }
  async assetImage(id) {
    if (!/^[0-9a-f-]{36}$/.test(id || '')) throw new Error('Invalid asset ID');
    const base=await fs.realpath(path.join(this.data,'assets'));
    const file=await fs.realpath(contained(base,`${id}/preview.png`));
    const relative=path.relative(base,file);
    if(relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw new Error('Image is outside the data folder');
    const stat=await fs.stat(file);if(!stat.isFile()||stat.size>12*1024*1024)throw new Error('Image preview exceeds its limit');
    const bytes=await fs.readFile(file);
    if(!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw new Error('Invalid PNG preview');
    return 'data:image/png;base64,'+bytes.toString('base64');
  }
  async assetModel(id) {
    if (!/^[0-9a-f-]{36}$/.test(id || '')) throw new Error('Invalid asset ID');
    const base = await fs.realpath(path.join(this.data, 'assets'));
    const file = await fs.realpath(contained(base, `${id}/model.glb`));
    const relative = path.relative(base, file);
    if (relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error('Asset is outside the data folder');
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > 64 * 1024 * 1024) throw new Error('3D preview supports GLB files under 64 MB');
    return (await fs.readFile(file)).toString('base64');
  }
}
