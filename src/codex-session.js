import packageInfo from '../package.json' with { type: 'json' };
import fs from 'node:fs/promises';
import path from 'node:path';
import { AppServerClient } from './app-server.js';
import { INSTRUCTIONS, buildConfigArgs, attachmentContext, configuredMcpServers } from './codex.js';
import { StudioVision, needsVisualReview, visualReviewInput, isEnvironmentReferenceRequest, environmentReferenceBrief } from './studio-vision.js';
import { FailureReview } from './failure-review.js';
import { ensureStudioTools } from './studio-connection.js';
import { ReasoningSummaryStream } from './reasoning-summary.js';
import { observePlaytestOwner,stopOwnedPlaytests } from './playtest-cleanup.js';
import { isStoryOnlyRequest, productionBrief, ShortProductionReview } from './short-production.js';
import { openRouterCatalog, PROVIDER_KEYS, withoutProviderKeys } from './providers.js';
import { startResponsesBridge } from './responses-bridge.js';
import { atomicJson } from './runtime.js';

export function sessionInput({ prompt, images = [], attachedFiles = [], designReference, environmentReferences = [] }) {
  const references = environmentReferences.filter(path => !images.includes(path));
  const brief = environmentReferences.length ? '\nUser map reference attached for this task. ' + environmentReferenceBrief : '';
  return [{ type: 'text', text: prompt + attachmentContext(attachedFiles)+brief+(designReference?'\nA source UI reference image is appended after the user attachments. '+designReference.description:''), text_elements: [] }, ...[...images,...references].map(path => ({ type: 'localImage', path })),...(designReference?[{type:'localImage',path:designReference.path}]:[])];
}
export function normalizeItem(item) {
  if(item.type==='reasoning')return {id:item.id,type:'reasoning',summary:Array.isArray(item.summary)?item.summary.filter(p=>typeof p==='string'):[]};
  const types = { agentMessage: 'agent_message', mcpToolCall: 'mcp_tool_call', commandExecution: 'command_execution', fileChange: 'file_change' };
  return { ...item, type: types[item.type] || item.type, aggregated_output: item.aggregatedOutput, changes: item.changes?.map(change => ({ ...change, path: change.path })) };
}

export function startCodexSession(options, onEvent, onClose, {
  createClient = (cli, config, hooks) => new AppServerClient(cli, config, hooks),
  createVision = value => new StudioVision(value), cleanupPlaytests=stopOwnedPlaytests,
  createProductionReview = value => new ShortProductionReview(value.cwd), discoverMcp = configuredMcpServers,
  createResponsesBridge = startResponsesBridge
} = {}) {
  let threadId, turnId, finished = false, stopped = false, pendingSteers = 0, completion = null, stopTimer;
  let production = options.shortProduction ? createProductionReview(options) : null;
  let vision=options.visualReview && options.vision !== false && !production?createVision(options):null, before, heldFinal, transition=null, reviewCount=0, sceneRevision=0, seenRevision=0, preferredStudio, preferredView, reviewUnavailable=false;
  let latestTask=options.prompt, cleanupWarning;
  const visualWarnings = [];
  const language = options.language === 'en' ? 'en' : 'ru';
  let environmentReferences=options.environmentReferences || [];
  const failures=new FailureReview();let errorsReviewed=0,errorPasses=0;
  const completedItems = new Set();
  let lastList, repeated = 0;
  const log = options.log || (()=>{});
  const ownedPlaytests=new Set();
  const summaries=new ReasoningSummaryStream(onEvent);
  function finish(result) {
    if (finished) return; finished = true; clearTimeout(stopTimer); vision?.close();
    if (result.code === 1 && options.provider === 'openrouter' && (providerBridge?.limited || /429 Too Many Requests/i.test(result.error || ''))) {
      result.messageKey = 'OPENROUTER_LIMIT';
      log('rate.limit');
    }
    if (result.code === 1 && /Roblox_Studio.*(?:handshak|initialize response)/is.test(result.error || '')) {
      result.messageKey = 'STUDIO_HANDSHAKE';
      log('handshake');
    }
    summaries.finish(result.code===0?'completed':result.code===130?'interrupted':'incomplete');
    client?.close();
    providerBridge?.close();
    if(ownedPlaytests.size){
      const ids=[...ownedPlaytests];ownedPlaytests.clear();
      Promise.resolve().then(()=>cleanupPlaytests(options.studio,ids)).then(results=>{
        for(const item of results||[])onEvent({type:'playtest_cleanup',...item});
        const failures=(results||[]).filter(r=>!['stopped','already_stopped'].includes(r.status));
        if (failures.length) {
          cleanupWarning = { en: 'Could not confirm that the playtest stopped. Stop it in the indicated Studio window.', ru: 'Не удалось подтвердить остановку плейтеста. Остановите его в указанном окне Studio.' };
          visualWarnings.push(cleanupWarning);
        }
        finalize(result);
      }).catch(error=>{
        onEvent({type:'playtest_cleanup',status:'failed',error:error.message});
        cleanupWarning = { en: 'Could not stop the playtest. Check Roblox Studio.', ru: 'Не удалось остановить плейтест. Проверьте Roblox Studio.' };
        visualWarnings.push(cleanupWarning);
        finalize(result);
      });
      return;
    }
    finalize(result);
  }
  function finalize(result){
    if(result.code!==0&&cleanupWarning)result={...result, localNotesAfter: [cleanupWarning]};
    if(result.code===0&&heldFinal){
      const release = production && { en: production.warning('en'), ru: production.warning('ru') };
      const localNotesBefore = release?.[language] ? [release] : [];
      const headings = vision ? { en: 'Automatic visual review incomplete.', ru: 'Автоматическая визуальная проверка не завершена.' }
        : { en: 'Error review incomplete.', ru: 'Проверка исправления ошибок не завершена.' };
      const localNotesAfter = visualWarnings.length ? [headings, ...visualWarnings] : [];
      if (localNotesBefore.length || localNotesAfter.length) {
        let value;
        try { value=JSON.parse(heldFinal.text); } catch {}
        const response = [...localNotesBefore.map(note => note[language]), value?.response ?? heldFinal.text, ...localNotesAfter.map(note => note[language])].join('\n\n');
        heldFinal = { ...heldFinal, unannotatedText: heldFinal.text, localNotesBefore, localNotesAfter,
          text: typeof value?.response === 'string' ? JSON.stringify({ ...value, response }) : response };
      }
      onEvent({type:'item.completed',item:heldFinal});
    }
    onClose(result);
  }
  async function capture(stage){
    onEvent({type:'visual_review',stage,status:'capturing'});
    try{const shot=await vision.capture(stage,preferredStudio,preferredView&&preferredView.studioId===preferredStudio?preferredView.pose:undefined);if(stopped||finished)throw new Error('TASK_STOPPED');onEvent({type:'visual_review',stage,status:'captured',path:shot.path,studioId:shot.studioId});return shot;}
    catch(error){if(!stopped&&!finished)onEvent({type:'visual_review',stage,status:'unavailable',message:error.message});throw error;}
  }
  async function review(){
    let after;
    try{after=await capture('after');}catch(error){if(stopped||finished)return;reviewUnavailable=true;visualWarnings.push({ en: error.message, ru: error.message });return;}
    if(stopped||finished)return;
    reviewCount++;seenRevision=sceneRevision;visualWarnings.length=0;
    onEvent({type:'visual_review',stage:'review',status:'reviewing',pass:reviewCount});
    const input=visualReviewInput({before,after,pass:reviewCount,task:latestTask,designReference:options.designReference,environmentReferences});
    input[0].text+=failures.prompt();errorsReviewed=failures.revision;
    await startTurn(input);
  }
  async function repairReview(){
    errorPasses++;errorsReviewed=failures.revision;
    await startTurn([{type:'text',text:'MANDATORY ERROR REPAIR REVIEW. Continue the existing task; this is a bounded check before revealing its final answer.\nTask: '+latestTask.slice(-4000)+failures.prompt(),text_elements:[]}]);
  }
  async function reviewShort() {
    onEvent({type:'visual_review',stage:'release',status:'reviewing',pass:production.passes+1});
    const input = await production.review(latestTask,failures.prompt());
    if (stopped || finished) return;
    errorsReviewed=failures.revision;
    await startTurn(options.vision === false ? input.filter(part => part.type === 'text') : input);
  }
  function maybeFinish() {
    if(turnId||!completion||pendingSteers||transition||finished)return;
    if(completion.code)return finish(completion);
    if (production) {
      if (production.shouldReview()) {
        transition=reviewShort().catch(error=>{if(!finished)finish({code:1,error:error.message});}).finally(()=>{transition=null;maybeFinish();});
        return;
      }
      const warning = { en: production.warning('en'), ru: production.warning('ru') };
      onEvent({type:'visual_review',stage:'release',status:warning[language]?'incomplete':'completed',passes:production.passes,localNotesAfter:warning[language]?[warning]:[]});
      return finish(completion);
    }
    if(vision&&!reviewUnavailable&&reviewCount<2&&(reviewCount===0||sceneRevision>seenRevision||failures.revision>errorsReviewed)){
      transition=review().catch(error=>{if(!finished)finish({code:1,error:error.message});}).finally(()=>{transition=null;maybeFinish();});return;
    }
    if(failures.revision>errorsReviewed&&errorPasses<1&&(!vision||reviewUnavailable)){
      transition=repairReview().catch(error=>{if(!finished)finish({code:1,error:error.message});}).finally(()=>{transition=null;maybeFinish();});return;
    }
    if(!vision){
      if(failures.revision>errorsReviewed)visualWarnings.push({ en: 'New tool failures occurred after the repair review. Their correction is still unverified.', ru: 'После проверочного прохода возникли новые ошибки инструментов. Их исправление ещё не проверено.' });
      return finish(completion);
    }
    if(!reviewUnavailable&&sceneRevision>seenRevision)visualWarnings.push({ en: 'The scene may have changed after the last inspected frame. Check the current result.', ru: 'После последнего просмотренного кадра сцена могла измениться. Проверьте текущий результат.' });
    if(failures.revision>errorsReviewed)visualWarnings.push({ en: 'New tool failures occurred after the last repair check.', ru: 'После последней проверки возникли новые ошибки инструментов.' });
    onEvent({type:'visual_review',stage:'review',status:visualWarnings.length?'incomplete':'completed',passes:reviewCount,localNotesAfter:visualWarnings.slice()});
    finish(completion);
  }
  function observe(item){
    observePlaytestOwner(ownedPlaytests,item);
    failures.observe(item);
    production?.observe(item);
    if(item.type==='command_execution'||item.type==='file_change')sceneRevision++;
    if(item.type==='mcp_tool_call'&&item.server==='studio_assets'){
      if(typeof item.arguments?.studio_id==='string')preferredStudio=item.arguments.studio_id;
      if(item.tool==='vfx_player_install')sceneRevision++;
      if(item.tool==='vfx_capture'&&!item.error&&!item.result?.isError&&item.result?.content?.some(p=>p.type==='image')){
        seenRevision=sceneRevision;
        preferredView={studioId:preferredStudio,pose:{camera_position:item.arguments?.camera_position,look_at_position:item.arguments?.look_at_position}};
      }
    }
    if(item.type!=='mcp_tool_call'||item.server!=='Roblox_Studio')return;
    if(typeof item.arguments?.studio_id==='string')preferredStudio=item.arguments.studio_id;
    if(item.tool==='screen_capture'&&!item.error&&!item.result?.isError&&item.result?.content?.some(part=>part.type==='image')){seenRevision=sceneRevision;preferredView={studioId:preferredStudio,pose:{camera_position:item.arguments?.camera_position,look_at_position:item.arguments?.look_at_position}};}
    else if(!/^(screen_capture|list_|get_|search_|inspect_|script_read$|skill$|http_get$|wait_job_finished$)/.test(item.tool||'')){
      sceneRevision++;
      if(!production&&!vision&&options.vision!==false&&options.studio&&/^(insert_asset|generate_mesh|generate_procedural_model|generate_texture|generate_material)$/.test(item.tool||''))vision=createVision(options);
    }
  }
  function acceptedCorrection(input){
    repeated = 0;
    latestTask=(latestTask+'\nLATEST USER CORRECTION:\n'+input.prompt).slice(-6000);
    if(input.environmentReferences?.length) environmentReferences=input.environmentReferences;
    if (production && isStoryOnlyRequest(input.prompt)) production=null;
    production?.correction();
    if(!production&&!vision&&options.vision!==false&&options.studio&&needsVisualReview(input.prompt,input.images?.length>0))vision=createVision(options);
    reviewCount=0;errorPasses=0;reviewUnavailable=false;visualWarnings.length=0;sceneRevision++;
  }
  function notification(method, params) {
    if (finished || (threadId && params.threadId && params.threadId !== threadId)) return;
    if (method === 'thread/persisted' && options.provider === 'claude' && !options.threadId) {
      options.threadId = threadId;
      onEvent({ type: 'thread.started', thread_id: threadId });
    }
    if (method === 'turn/started') { turnId = params.turn.id; completion = null; onEvent({ type: 'turn.started', turn_id: turnId }); }
    if(method==='item/reasoning/summaryTextDelta'){
      if(!completedItems.has(params.itemId)&&(!turnId||!params.turnId||turnId===params.turnId))summaries.delta(params);
      return;
    }
    if (method === 'item/started' || method === 'item/completed') {
      if (!params.item) return;
      if (method === 'item/completed') { if (completedItems.has(params.item.id)) return; completedItems.add(params.item.id); }
      if(params.item.type==='reasoning'){
        if(method==='item/started')summaries.started(params.item);else summaries.completed(params.item);
        return;
      }
      const item=normalizeItem(params.item);
      if (options.provider === 'openrouter' && method === 'item/completed') {
        if (item.type === 'mcp_tool_call' && item.server === 'Roblox_Studio' && item.tool === 'list_roblox_studios') {
          const signature = JSON.stringify([item.arguments,item.result,item.error]);
          repeated = signature === lastList ? repeated + 1 : 1;
          lastList = signature;
          if (repeated >= 3) {
            log('studio.loop', {count:repeated});
            return finish({code:1, messageKey:'STUDIO_LOOP'});
          }
        } else if (['mcp_tool_call','command_execution','file_change'].includes(item.type)) repeated = 0;
      }
      if(method==='item/completed')observe(item);
      let structured=false;if(item.type==='agent_message'){try{structured=typeof JSON.parse(item.text)?.response==='string';}catch{}}
      if((production||vision||failures.revision>0)&&item.type==='agent_message'&&(item.phase==='final_answer'||structured)){if(method==='item/completed')heldFinal=item;return;}
      onEvent({ type: method === 'item/started' ? 'item.started' : 'item.completed', item });
    }
    if (method === 'turn/completed' && (!turnId || params.turn.id === turnId)) {
      summaries.finish(stopped||params.turn.status==='interrupted'?'interrupted':'incomplete');
      turnId = null;
      completion = { code: stopped || params.turn.status === 'interrupted' ? 130 : params.turn.status === 'failed' ? 1 : 0, error: params.turn.error?.message };
      // Allow an already submitted correction to cross a completion boundary safely.
      queueMicrotask(maybeFinish);
    }
  }
  let client;
  let providerBridge;
  let outputSchema;
  async function startTurn(input) {
    completion = null;
    repeated = 0;
    const result = await client.request('turn/start', { threadId, input, ...(options.model ? { model: options.model } : {}), ...(options.effort ? { effort: options.effort } : {}), ...(options.provider === 'deepseek' || options.provider === 'openrouter' ? {} : { summary:'concise' }), outputSchema });
    // A very short turn can complete before the request acknowledgement.
    if (!completion) turnId = result.turn.id;
    return result.turn.id;
  }
  const ready = (async () => {
    const inheritedServers = await discoverMcp({ ...options, env: withoutProviderKeys(options.env || process.env) });
    if (stopped || finished) return;
    let env = options.env;
    let providerCatalog = options.providerCatalog;
    if (options.provider === 'openrouter') {
      providerCatalog = path.join(options.cwd, '.gpt-studio-openrouter-models.json');
      await atomicJson(providerCatalog, openRouterCatalog(options.model, options.vision));
    }
    if (options.provider === 'deepseek' || options.provider === 'openrouter') {
      const variable = PROVIDER_KEYS[options.provider];
      providerBridge = await createResponsesBridge(options.provider, env[variable], {log});
      if (stopped || finished) { providerBridge.close(); return; }
      env = { ...env, [variable]: providerBridge.token };
    }
    // Let the thread start even during Studio's handshake. The catalog check
    // below still blocks an editing turn until the actual tools are available.
    client = createClient(options.cli, buildConfigArgs({ ...options, studioOptional:true, inheritedServers, providerCatalog, providerEndpoint: providerBridge?.endpoint }), { cwd: options.cwd, env, onNotification: notification, onExit: error => finish({ code: stopped ? 130 : 1, error: error.message }) });
    await client.request('initialize', { clientInfo: { name: 'gpt_studio', title: 'GPT Studio', version: options.version || packageInfo.version }, capabilities: {} });
    client.notify('initialized');
    outputSchema = JSON.parse(await fs.readFile(options.responseSchema, 'utf8'));
    const params = { cwd: options.cwd, approvalPolicy: 'never', sandbox: 'workspace-write', ...(options.model ? { model: options.model } : {}), developerInstructions: `${INSTRUCTIONS}\n${options.builderPrompt || ''}\n${options.designPrompt || ''}\n${options.animationPrompt || ''}\n${options.gameplayPrompt || ''}\nAuto playtest: ${options.autoPlaytest ? 'enabled' : 'disabled'}.\nUser follow-up messages during a turn steer the current task. Apply corrections promptly, preserving the original objective unless the user changes or cancels it.` };
    if (options.vision === false) params.developerInstructions += '\nThis session accepts text only. Avoid calls returning images. Verify what you can through textual Studio state and report that visual verification is unavailable.';
    if(options.provider === 'openrouter') params.developerInstructions += '\nReuse Studio discovery results. Once a place is identified, inspect its state instead of repeating the plan or listing the same places. Ask for a place only if ambiguous.';
    const result = await client.request(options.threadId ? 'thread/resume' : 'thread/start', options.threadId ? { ...params, threadId: options.threadId, excludeTurns: true } : params);
    threadId = result.thread.id;
    if (options.provider !== 'claude') onEvent({ type: 'thread.started', thread_id: threadId });
    if (stopped) throw new Error('Task stopped');
    let connection;
    if (options.studio) {
      try { connection = await ensureStudioTools(client,threadId,{cancelled:()=>stopped||finished}); log('studio.ready',{count:connection.tools.length}); }
      catch (error) {
        log('studio.unavailable');
        if (!options.studioOptional || stopped || finished) throw error;
      }
    }
    if(vision){try{before=await capture('before');}catch{if(stopped||finished)throw new Error('Task stopped');}}
    const input=sessionInput(options);
    if(production)input[0].text+='\n'+productionBrief;
    if(connection)input[0].text+='\nStudio MCP tools verified on this thread connection: '+connection.tools.join(', ')+'. Use only actual currently exposed tool functions; look up their exact runtime names before JavaScript calls. Do not call a guessed tools.mcp__... property.';
    if(before){input[0].text+='\nAn actual Studio baseline screenshot is appended after your attachments. Inspect its atmosphere, materials, spatial relationships and current lighting before editing. The app will require a visual review of the result before final completion.';input.push({type:'localImage',path:before.path});}
    await startTurn(input);
  })();
  ready.catch(error => finish({
    code: stopped ? 130 : 1, error: error.message,
    messageKey: error.messageKey, messageArgs: error.messageArgs, diagnostic: error.diagnostic
  }));
  return {
    async steer(input) {
      if (finished || stopped) throw new Error('TURN_NOT_ACTIVE');
      pendingSteers++;
      try {
        await ready;
        if(transition)await transition;
        if (finished || stopped) throw new Error('TURN_NOT_ACTIVE');
        if (input.images?.length && isEnvironmentReferenceRequest(input.prompt)) {
          input = { ...input, environmentReferences:input.images.slice(0, 2) };
        }
        const content = sessionInput(input);
        if (turnId) {
          const expectedTurnId = turnId;
          try { await client.request('turn/steer', { threadId, expectedTurnId, input: content }); acceptedCorrection(input);return { steered: true, turnId: expectedTurnId }; }
          catch (error) {
            if (stopped || !completion || turnId || !/no active turn|not active|expected.*turn|turn.*mismatch/i.test(error.message)) throw error;
          }
        }
        if (completion?.code) throw new Error('TURN_NOT_ACTIVE');
        acceptedCorrection(input);
        return { steered: false, turnId: await startTurn(content) };
      } finally { pendingSteers--; maybeFinish(); }
    },
    stop() {
      if (finished || stopped) return; stopped = true;
      if (!turnId) return finish({ code: 130 });
      stopTimer = setTimeout(() => finish({ code: 130 }), 3000);
      client.request('turn/interrupt', { threadId, turnId }, 3000).catch(() => finish({ code: 130 }));
    },
    close() { stopped = true; finish({ code: 130 }); }
  };
}
