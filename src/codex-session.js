import packageInfo from '../package.json' with { type: 'json' };
import fs from 'node:fs/promises';
import path from 'node:path';
import { AppServerClient } from './app-server.js';
import { INSTRUCTIONS, buildConfigArgs, attachmentContext, configuredMcpServers } from './codex.js';
import { StudioVision, needsVisualReview, visualReviewInput, isEnvironmentReferenceRequest, environmentReferenceBrief } from './studio-vision.js';
import { FailureReview } from './failure-review.js';
import { gameDirection, gameFocus, GameReview } from './game-review.js';
import { ensureStudioTools, discoveredEditStudio } from './studio-connection.js';
import { ReasoningSummaryStream } from './reasoning-summary.js';
import { observePlaytestOwner,stopOwnedPlaytests } from './playtest-cleanup.js';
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
  discoverMcp = configuredMcpServers,
  createResponsesBridge = startResponsesBridge
} = {}) {
  let threadId, turnId, finished = false, stopped = false, pendingSteers = 0, completion = null, stopTimer;
  let vision=options.visualReview && options.vision !== false?createVision(options):null, before, heldFinal, transition=null, reviewCount=0, sceneRevision=0, seenRevision=0, preferredStudio, preferredView, reviewUnavailable=false;
  let gfxEdited=false, gfxStaged=false, gfxTransferred=false, transferChecked=false;
  let gfxReviews=0, lastProof, editRevision=0;
  let renderProof, gfxReferences=options.images||[];
  let latestTask=options.prompt, cleanupWarning;
  let focus=options.gameFocus || gameFocus(options.prompt);
  let gameReview=new GameReview();
  const visualWarnings = [];
  const language = options.language === 'en' ? 'en' : 'ru';
  let environmentReferences=options.environmentReferences || [];
  const failures=new FailureReview();let errorsReviewed=0,errorPasses=0;
  const completedItems = new Set();
  let lastList, repeated = 0, discoveredStudio;
  const log = options.log || (()=>{});
  const ownedPlaytests=new Set();
  const summaries=new ReasoningSummaryStream(onEvent);
  function finish(result) {
    if (finished) return; finished = true; clearTimeout(stopTimer); vision?.close();
    if(result.code===1&&options.provider==='opencode'&&result.error==='OPENCODE_FREE_LIMIT'){
      result.messageKey='OPENCODE_FREE_LIMIT';
      log('rate.limit');
    }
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
      const headings = vision ? { en: 'Automatic visual review incomplete.', ru: 'Автоматическая визуальная проверка не завершена.' }
        : { en: 'Error review incomplete.', ru: 'Проверка исправления ошибок не завершена.' };
      const localNotesAfter = visualWarnings.length ? [headings, ...visualWarnings] : [];
      if (localNotesAfter.length) {
        let value;
        try { value=JSON.parse(heldFinal.text); } catch {}
        const response = [value?.response ?? heldFinal.text, ...localNotesAfter.map(note => note[language])].join('\n\n');
        heldFinal = { ...heldFinal, unannotatedText: heldFinal.text, localNotesAfter,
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
    input[0].text+=gameReview.prompt(focus,after.studioId)+failures.prompt();errorsReviewed=failures.revision;
    await startTurn(input);
  }
  async function repairReview(){
    errorPasses++;errorsReviewed=failures.revision;
    await startTurn([{type:'text',text:'MANDATORY ERROR REPAIR REVIEW. Continue the existing task; this is a bounded check before revealing its final answer.\nTask: '+latestTask.slice(-4000)+gameReview.prompt(focus,preferredStudio)+failures.prompt(),text_elements:[]}]);
  }
  function maybeFinish() {
    if(turnId||!completion||pendingSteers||transition||finished)return;
    if(completion.code)return finish(completion);
    if(options.thumbnailPrompt&&gfxStaged&&!gfxTransferred&&!transferChecked){
      transferChecked=true;
      transition=startTurn([{type:'text',text:'Check the original GFX request. If a new 3D set was staged for rendering or a scene transfer was requested, the Studio-to-Blender handoff is still unverified. Use thumbnail_studio with mode scene, stage and studio_id for the exact set. Inspect the transfer report and feed proof, revise in thumbnail_blender and export if requested. If unavailable, report the limitation. Skip this step for Studio-only captures, inspection only, or an edit to supplied artwork. Preserve all source objects.',text_elements:[]}]).catch(error=>finish({code:1,error:error.message})).finally(()=>{transition=null;maybeFinish()});return;
    }
    const currentProof=gfxEdited?'edit-'+editRevision:renderProof;
    if(options.thumbnailPrompt&&currentProof&&currentProof!==lastProof&&gfxReviews<2&&options.vision!==false){
      lastProof=currentProof;
      gfxReviews++;
      const proof=gfxEdited?['current.png','feed.png']:['render.png','feed.png'].map(name=>path.join('renders',renderProof,name));
      const files=[...gfxReferences,...proof.map(name=>path.join(options.cwd,'thumbnail',name))];
      const text='Review the whole frame. The first '+gfxReferences.length+' images are user references. The rest show the current result. '+(gfxReviews===2?'Verify the revised image. Do not repeat an unchanged render or export. ':'')+'Compare avatar identity, clothing, accessories, placement, expression, hand contact, title, bounds, negative space and light groups at feed size. Preserve intentional faceless designs. Never substitute a generic proxy for the real avatar. Fix the largest mismatch first. For staging errors revise the camera or poses in 3D before material work. Check the revised proof. Respect preview, transfer-only and undo requests. For a finished cover render final quality. For Blender-only work deliver the final Blender render and scene directly. Otherwise export via thumbnail_edit. Report any remaining limits. Task: '+latestTask.slice(-2500);
      transition=startTurn([{type:'text',text,text_elements:[]},...files.map(path=>({type:'localImage',path}))]).catch(error=>finish({code:1,error:error.message})).finally(()=>{transition=null;maybeFinish()});return;
    }
    if(vision&&!reviewUnavailable&&reviewCount<2&&(reviewCount===0||sceneRevision>seenRevision||failures.revision>errorsReviewed)){
      transition=review().catch(error=>{if(!finished)finish({code:1,error:error.message});}).finally(()=>{transition=null;maybeFinish();});return;
    }
    const failedChecks=gameReview.failures(preferredStudio);
    if((failures.revision>errorsReviewed||failedChecks)&&errorPasses<1&&(!vision||reviewUnavailable)){
      transition=repairReview().catch(error=>{if(!finished)finish({code:1,error:error.message});}).finally(()=>{transition=null;maybeFinish();});return;
    }
    if(failedChecks)visualWarnings.push({en:'Playtest checkpoints still reporting failures: '+failedChecks+'.',ru:'Остались непройденные проверки в Play Mode. Количество — '+failedChecks+'.'});
    if(vision&&sceneRevision>0)visualWarnings.push(...gameReview.missingEvidence(focus,preferredStudio));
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
    gameReview.observe(item);
    observePlaytestOwner(ownedPlaytests,item);
    failures.observe(item);
    if(item.type==='command_execution'||item.type==='file_change')sceneRevision++;
    if(item.type==='mcp_tool_call'&&item.server==='studio_assets'){
      if(options.thumbnailPrompt&&!item.error&&!item.result?.isError&&['thumbnail_studio','thumbnail_blender'].includes(item.tool)){
        const result=item.result?.content?.find(p=>p.type==='text');
        try{
          const shot=JSON.parse(result?.text);
          if(typeof shot.sceneId==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(shot.sceneId)){
            renderProof=shot.sceneId;
            gfxEdited=false;
          }
          if(shot.sceneId&&shot.review?.transfer?.imported>0)gfxTransferred=true;
        }catch{}
      }
      if(typeof item.arguments?.studio_id==='string')preferredStudio=item.arguments.studio_id;
      if(item.tool==='thumbnail_edit'&&item.status!=='failed'&&!item.error&&!item.result?.isError&&['edit','load','restore','undo','redo'].includes(item.arguments?.action||'edit')){
        gfxEdited=true; editRevision++;
      }
      if(item.tool==='vfx_player_install')sceneRevision++;
      if(item.tool==='model_views'&&!item.error&&!item.result?.isError&&item.result?.content?.some(p=>p.type==='image'&&p.data))seenRevision=sceneRevision;
      if(item.tool==='vfx_capture'&&!item.error&&!item.result?.isError&&item.result?.content?.some(p=>p.type==='image')){
        seenRevision=sceneRevision;
        preferredView={studioId:preferredStudio,pose:{camera_position:item.arguments?.camera_position,look_at_position:item.arguments?.look_at_position}};
      }
    }
    if(item.type!=='mcp_tool_call'||item.server!=='Roblox_Studio')return;
    if(options.thumbnailPrompt&&item.tool==='execute_luau'&&!item.error&&!item.result?.isError)gfxStaged=true;
    if(typeof item.arguments?.studio_id==='string')preferredStudio=item.arguments.studio_id;
    if(item.tool==='screen_capture'&&!item.error&&!item.result?.isError&&item.result?.content?.some(part=>part.type==='image')){seenRevision=sceneRevision;preferredView={studioId:preferredStudio,pose:{camera_position:item.arguments?.camera_position,look_at_position:item.arguments?.look_at_position}};}
    else if(!/^(screen_capture|list_|get_|search_|inspect_|script_read$|skill$|http_get$|wait_job_finished$)/.test(item.tool||'')){
      sceneRevision++;
      if(!options.thumbnailPrompt&&!vision&&options.vision!==false&&options.studio&&/^(insert_asset|generate_mesh|generate_procedural_model|generate_texture|generate_material)$/.test(item.tool||''))vision=createVision(options);
    }
  }
  function acceptedCorrection(input){
    repeated = 0;
    discoveredStudio=undefined;
    if(input.thumbnailPrompt){
      // Switch review targets only after the server accepted the correction.
      options.thumbnailPrompt=input.thumbnailPrompt;
      vision?.close(); vision=null;
      focus={}; gameReview=new GameReview(); errorsReviewed=failures.revision;
      gfxReferences=input.images||[]; gfxEdited=false; heldFinal=undefined;
      latestTask=input.prompt;
    }else{
      latestTask=(latestTask+'\nLATEST USER CORRECTION:\n'+input.prompt).slice(-6000);
      if(!options.thumbnailPrompt){
        const next=gameFocus(input.prompt);
        focus={full:focus.full||next.full,model:next.model||focus.model,realism:focus.realism||next.realism};
      }
    }
    if(input.environmentReferences?.length) environmentReferences=input.environmentReferences;
    if(options.thumbnailPrompt&&input.images?.length)gfxReferences=input.images;
    if(options.thumbnailPrompt){gfxReviews=0;lastProof=undefined;transferChecked=false;}
    if(!options.thumbnailPrompt&&!vision&&options.vision!==false&&options.studio&&needsVisualReview(input.prompt,input.images?.length>0))vision=createVision(options);
    reviewCount=0;errorPasses=0;reviewUnavailable=false;visualWarnings.length=0;sceneRevision++;
  }
  function notification(method, params) {
    if (finished || (threadId && params.threadId && params.threadId !== threadId)) return;
    if(method==='thread/persisted'&&options.provider==='opencode'&&params.session)onEvent({type:'thread.started',thread_id:params.session});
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
          discoveredStudio=discoveredEditStudio(item);
          const signature = JSON.stringify([item.arguments,item.result,item.error]);
          repeated = signature === lastList ? repeated + 1 : 1;
          lastList = signature;
          if (repeated >= 3) {
            log('studio.loop', {count:repeated});
            return finish({code:1, messageKey:'STUDIO_LOOP'});
          }
        } else if (['mcp_tool_call','command_execution','file_change'].includes(item.type)) {
          repeated=0;
          if(item.server==='Roblox_Studio'&&(item.error||item.result?.isError||item.status==='failed'||
              ['open_place','close_place','set_active_studio','start_stop_play'].includes(item.tool)||
              (item.arguments?.studio_id&&item.arguments.studio_id!==discoveredStudio)))discoveredStudio=undefined;
        }
      }
      if(method==='item/completed')observe(item);
      let structured=false;if(item.type==='agent_message'){try{structured=typeof JSON.parse(item.text)?.response==='string';}catch{}}
      if((gfxEdited||gfxStaged||renderProof||vision||failures.revision>0||gameReview.failures(preferredStudio)||heldFinal)&&item.type==='agent_message'&&(item.phase==='final_answer'||structured)){if(method==='item/completed')heldFinal=item;return;}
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
    discoveredStudio=undefined;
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
      providerBridge = await createResponsesBridge(options.provider, env[variable], {log,getStudio:()=>discoveredStudio});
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
    if(options.thumbnailPrompt)params.developerInstructions=options.thumbnailPrompt;
    if (options.vision === false) params.developerInstructions += '\nThis session accepts text only. Avoid calls returning images. Verify what you can through textual Studio state and report that visual verification is unavailable.';
    if(options.provider === 'openrouter') params.developerInstructions += '\nReuse Studio discovery results. Once a place is identified, inspect its state instead of repeating the plan or listing the same places. Ask for a place only if ambiguous.';
    const result = await client.request(options.threadId ? 'thread/resume' : 'thread/start', options.threadId ? { ...params, threadId: options.threadId, excludeTurns: true } : params);
    threadId = result.thread.id;
    if (!['claude','opencode'].includes(options.provider)) onEvent({ type: 'thread.started', thread_id: threadId });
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
        if (!options.thumbnailPrompt && !input.thumbnailPrompt && input.images?.length && isEnvironmentReferenceRequest(input.prompt)) {
          input = { ...input, environmentReferences:input.images.slice(0, 2) };
        }
        const content = sessionInput(input);
        if(input.thumbnailPrompt)content[0].text+='\nThe current deliverable is still artwork. Apply these GFX guidelines to this request. Preserve the user’s explicit workflow.\n'+input.thumbnailPrompt;
        else if(!options.thumbnailPrompt)content[0].text+=gameDirection(gameFocus(input.prompt));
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
