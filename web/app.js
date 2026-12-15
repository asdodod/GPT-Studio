const api = window.studioCodex;
const $ = id => document.getElementById(id);
let state = { chats: [], settings: {}, styles: [], status: {}, current: null, attachments: [], menuId: null, busy: false, importing: 0, sending: false };
let attachmentQueue = Promise.resolve(), attachmentEpoch = 0;
let modelCatalog = [], modelCatalogLoaded = false, modelLoading = false;
let claudePhase = '';
let seenMessages = new Set(), renderedChat = null;
let actionPages = new Map();
const liveSummaries = new Map();
let providerWait, waitTimer;
const planImages=new Map();
function planImage(id){
  if(!planImages.has(id)){
    const promise=invoke('asset-image',{id}).catch(error=>{planImages.delete(id);throw error;});
    planImages.set(id,promise);if(planImages.size>12)planImages.delete(planImages.keys().next().value);
  }
  return planImages.get(id);
}
async function openPlan(artifact){
  const source=await planImage(artifact.id);$('plan-title').textContent=t('workingPlan');$('plan-image').alt=artifact.label||t('workingPlan');$('plan-image').src=source;$('plan-preview').showModal();
}
function planCard(artifact){
  const row=element('article',undefined,'plan-card');row.append(element('strong',t('workingPlan')));
  const button=element('button',undefined,'plan-thumbnail');button.title=t('openPlan');
  const img=element('img');img.alt=artifact.label||t('workingPlan');img.width=1280;img.height=940;button.append(img);button.onclick=()=>openPlan(artifact).catch(showError);
  row.append(button,element('p',t('planScope'),'muted'));
  planImage(artifact.id).then(src=>{if(img.isConnected)img.src=src;}).catch(()=>{if(row.isConnected)row.append(element('p',t('imageUnavailable'),'error-text'));});
  return row;
}
const gfxImages=new Map();
$('gfx-folder').onclick=async()=>{
  const button=$('gfx-folder'),ru=uiLanguage==='ru';
  const label=button.textContent;
  button.disabled=true;
  button.textContent=ru?'Индексация…':'Indexing…';
  try{
    const result=await invoke('designer',{op:'folder'});
    button.textContent=result?result.count+(ru?' материалов · пропущено ':' assets · skipped ')+result.skipped:label;
  }catch(error){button.textContent=label;showSettingsError(error)}
  finally{button.disabled=false}
};
function gfxCard(chatId,artifact){
  const {id,format,exported}=artifact;
  const read=action=>invoke('gfx-file',{chatId,id,action});
  const row=element('article',undefined,'gfx-card'+(format==='icon'?' square':''));
  const button=element('button',undefined,'gfx-zoom');
  const img=element('img');img.alt='Roblox GFX';
  img.width=format==='icon'?512:960;img.height=format==='icon'?512:540;
  button.append(img);
  const footer=element('footer');
  const draft=artifact.sceneId&&artifact.quality==='draft'&&!exported;
    const direct=artifact.quality==='final'&&artifact.sceneId&&id===format+'-'+artifact.sceneId.replaceAll('-','').slice(0,20);
  const title=draft?'Blender · '+(format==='icon'?'320 × 320':'768 × 432'):format==='icon'?'Roblox · 512 × 512':format==='scene'?'Roblox Studio':(format==='youtube'?'YouTube':'Roblox')+' · 1920 × 1080';
  const missing=artifact.missing?(uiLanguage==='ru'?' · Пропущено ':' · Omitted ')+artifact.missing:'';
  const plate=artifact.plate?(uiLanguage==='ru'?' · 2D-слой':' · 2D layer'):'';
  footer.append(element('span',title+(exported||artifact.quality==='final'?'':uiLanguage==='ru'?' · Черновик':' · Draft')+plate+missing));
    for(const action of [...(artifact.sceneId?['blend']:[]),...(exported?['png','psd']:direct?['png']:[])]){
    const file=element('button',action.toUpperCase());
    file.title=uiLanguage==='ru'?'Показать файл в папке':'Show file in folder';
    file.onclick=()=>read(action).catch(showError);footer.append(file);
  }
  button.onclick=async()=>{
    try{
        const source=exported||direct?await read('full'):img.src;
      $('plan-title').textContent=title;$('plan-image').alt='Roblox GFX';$('plan-image').src=source;
      $('plan-preview').showModal();
    }catch(e){showError(e)}
  };
  row.append(button,footer);
  const key=chatId+'/'+id;
  if(!gfxImages.has(key)){
    gfxImages.set(key,read('preview'));
    if(gfxImages.size>16)gfxImages.delete(gfxImages.keys().next().value);
  }
  gfxImages.get(key).then(source=>{if(img.isConnected)img.src=source}).catch(()=>{
    gfxImages.delete(key);if(row.isConnected)button.replaceWith(element('p',t('imageUnavailable'),'muted'));
  });
  return row;
}
function shortCard(chatId, artifact) {
  const row = element('article', undefined, 'plan-card');
  const play = element('button', t('playShort'), 'button');
  const folder = element('button', t('openShortFolder'), 'button');
  play.onclick = () => invoke('short-video-open', { chatId, jobId:artifact.id }).catch(showError);
  folder.onclick = () => invoke('short-video-open', { chatId, jobId:artifact.id, folder:true }).catch(showError);
  row.append(element('strong', artifact.label), play, folder);
  return row;
}
const ACTION_PAGE_SIZE = 40;
const activeNotices = new Map();
async function invoke(channel, payload) {
  const response = await api.invoke(channel, payload);
  if (!response.ok) throw Object.assign(new Error(response.error), {
    messageKey: response.messageKey, messageArgs: response.messageArgs, diagnostic: response.diagnostic
  });
  return response.value;
}
function showNotice(id, error) {
  if (error) activeNotices.set(id, error); else activeNotices.delete(id);
  $(id).textContent = error ? failureText(error) : '';
}
function showSettingsError(error) { showNotice('settings-error', error); }
function showError(error) { showNotice('error', error); $('error').hidden = false; }
function clearError() { showNotice('error', null); $('error').hidden = true; }
function element(tag, text, className) { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (className) n.className = className; return n; }
function renderGuiStyles() {
  const select=$('gui-style');select.replaceChildren();
  for(const style of [{id:'auto',label:{ru:t('autoStyle'),en:t('autoStyle')}},...(state.styles || [])]){
    const option=element('option',style.label[state.settings.language || 'en'] || style.label.en);option.value=style.id;select.append(option);
  }
  select.value=state.settings.guiStyle || 'auto';select.disabled=state.settings.uiDesignEnabled===false;
}
function applyTheme() {
  const theme = state.settings.theme || 'dark';
  document.documentElement.dataset.theme = theme === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme;
  document.documentElement.classList.toggle('no-motion', state.settings.animations === false);
}
function applyLanguage() {
  setLanguage(state.settings.language);
  renderStatus(); renderChats(); renderConversation(); renderAttachments();
  for (const [id, notice] of activeNotices) $(id).textContent = failureText(notice);
  if (!$('model-picker').hidden) renderModelPicker();
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
function markdown(text, parent) {
  for (const chunk of text.split(/(```[^\n]*\n[\s\S]*?```)/g)) {
    if (chunk.startsWith("```")) {
      const first = chunk.indexOf('\n'), lang = chunk.slice(3, first).trim(), pre = element('pre'), code = element('code');
      const value = chunk.slice(first + 1, -3);
      if (lang === 'diff') for (const line of value.split('\n')) code.append(element('span', line + '\n', line.startsWith('+') ? 'diff-add' : line.startsWith('-') ? 'diff-remove' : ''));
      else code.textContent = value;
      pre.append(code); parent.append(pre); continue;
    }
    for (const block of chunk.split(/\n\s*\n/)) {
      if (!block.trim()) continue;
      const lines = block.split('\n');
      if (lines.every(l => /^\s*[-*] /.test(l))) { const list = element('ul'); for (const l of lines) list.append(element('li', l.replace(/^\s*[-*] /, ''))); parent.append(list); }
      else if (lines.every(l => /^\s*\d+\. /.test(l))) { const list = element('ol'); for (const l of lines) list.append(element('li', l.replace(/^\s*\d+\. /, ''))); parent.append(list); }
      else if (/^#{1,3} /.test(block)) parent.append(element('h3', block.replace(/^#{1,3} /, '')));
      else {
        const p = element('p');
        for (const part of block.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)) {
          if (part.startsWith('**') && part.endsWith('**')) p.append(element('strong', part.slice(2, -2)));
          else if (part.startsWith("`") && part.endsWith("`")) p.append(element('code', part.slice(1, -1)));
          else p.append(document.createTextNode(part));
        }
        parent.append(p);
      }
    }
  }
}
function chatTitle(chat) { return !chat || (!chat.messages?.length && !chat.messageCount && chat.titleSource !== 'manual') || chat.titleSource === 'pending' ? t('newChat') : chat.title; }
function renderChats() {
  $('chat-list').replaceChildren();
  const query = $('search').value.toLowerCase();
  for (const chat of state.chats.filter(c => chatTitle(c).toLowerCase().includes(query))) {
    const row = element('div', undefined, 'chat-row' + (chat.id === state.current?.id ? ' selected' : ''));
    const select = element('button', chatTitle(chat), 'chat-select'); select.title = chatTitle(chat);
    select.onclick = () => openChat(chat.id).catch(showError); row.append(select);
    if (chat.running) row.append(element('span', undefined, 'dot connected'));
    const more = element('button', '···', 'chat-options'); more.title = t('chatActions');
    more.onclick = e => openMenu(chat.id, e.currentTarget.getBoundingClientRect()); row.append(more); $('chat-list').append(row);
  }
}
function activityLabel(message) {
  if(message.text==='Завершение плейтеста')return t('playtestCleanup');
  if(message.text==='Визуальная проверка')return t('visualReview');
  if (message.text.includes('studio_assets')) return t('models') + (message.text.includes(' · ')?' · '+message.text.split(' · ').slice(1).join(' · '):'');
  if (message.text.includes('Roblox_Studio')) return 'Roblox Studio' + (message.text.includes(' · ')?' · '+message.text.split(' · ').slice(1).join(' · '):'');
  if (message.text === 'Команда') return t('codeCommand');
  if (message.text === 'Изменены файлы') return t('filesChanged');
  return message.text;
}
function activityDetail(message) {
  if (!['Завершение плейтеста', 'Визуальная проверка'].includes(message.text)) return message.detail;
  let details;
  try { details = JSON.parse(message.detail); } catch { return message.detail; }
  return [
    details.stage && t(details.stage),
    details.status && t('statusLabel') + ' · ' + t(details.status),
    details.studioId && t('studioLabel') + ' · ' + details.studioId,
    details.pass && t('reviewPass') + ' · ' + details.pass,
    details.path && t('outputPath') + ' · ' + details.path,
    (details.message || details.error) && failureText(details.message || details.error),
    ...(message.localNotesAfter || []).map(localNotice)
  ].filter(Boolean).join('\n');
}
function actionRow(message, expanded) {
  if(message.role==='reasoning')return reasoningRow(message,expanded);
  const row=element('div',undefined,'action-item'+(message.status==='failed'?' action-failed':''));
  const detail=element('details');detail.dataset.actionId=message.id;
  detail.append(element('summary',activityLabel(message)));
  let loaded=false;
  const load=()=>{
    if(loaded||!detail.open)return;loaded=true;
    if(message.arguments)detail.append(element('pre',message.arguments));
    if(message.detail)detail.append(element('pre',activityDetail(message)));
    if(message.text.includes('studio_assets')){
      let result;try{result=JSON.parse(message.detail);}catch{}
      if(/^[0-9a-f-]{36}$/.test(result?.job_id||'')&&result.files?.some(f=>f.name==='model.glb'||f==='model.glb')){
        const preview=element('button',t('preview3d'),'button');preview.onclick=()=>openAssetViewer({id:result.job_id,name:result.label});detail.append(preview);
      }
    }
  };
  detail.addEventListener('toggle',load);detail.open=expanded.has(message.id);load();row.append(detail);return row;
}
function reasoningRow(message,expanded,live=false){
  const row=element(live?'article':'div',undefined,live?'message reasoning-live':'action-item reasoning-item');
  const detail=element('details');detail.dataset.actionId=message.id;
  const summary=element('summary',t('workSummary'));
  if(live)summary.append(element('span',t('summaryStreaming'),'summary-status'));
  detail.append(summary);
  let loaded=false;
  const load=()=>{
    if(loaded||!detail.open)return;loaded=true;
    const body=element('div',undefined,'reasoning-body');markdown(message.text,body);
    if(message.status==='interrupted'||message.status==='incomplete')body.append(element('p',t('summaryIncomplete'),'summary-status'));
    detail.append(body);
  };
  detail.open=live?!expanded.has(message.id):expanded.has(message.id);
  detail.addEventListener('toggle',load);load();row.append(detail);return row;
}
function actionGroup(messages, expandedGroups, expandedActions) {
  const key=messages[0].id,row=element('article',undefined,'message tool action-group');
  const detail=element('details');detail.dataset.groupId=key;
  const count=messages.filter(m=>m.role==='tool').length;
  const summary=element('summary',count?t('actions')+' · '+count:t('workSummary'));
  const failures=messages.filter(m=>m.status==='failed').length;
  if(failures)summary.append(element('span',t('actionErrors')+': '+failures,'action-error-count'));
  detail.append(summary);let body,drawn=0,more;
  const load=()=>{
    if(!detail.open)return;
    if(!body){body=element('div',undefined,'action-list');detail.append(body);}
    const count=Math.min(actionPages.get(key)||ACTION_PAGE_SIZE,messages.length);
    if(more){more.remove();more=null;}
    for(;drawn<count;drawn++)body.append(actionRow(messages[drawn],expandedActions));
    if(drawn<messages.length){
      more=element('button',t('showMoreActions')+' · '+(messages.length-drawn),'button action-more');
      more.onclick=()=>{actionPages.set(key,drawn+ACTION_PAGE_SIZE);load();};body.append(more);
    }
  };
  detail.addEventListener('toggle',load);detail.open=expandedGroups.has(key);load();row.append(detail);return row;
}
function renderConversation() {
  const view = $('conversation'), atBottom = view.scrollHeight - view.scrollTop - view.clientHeight < 120;
  const chat = state.current, switched = renderedChat !== chat?.id;
  const expandedGroups=new Set(),expandedActions=new Set(),collapsedLive=new Set();
  if (switched) { seenMessages.clear(); actionPages.clear(); renderedChat = chat?.id; }
  else {
    for(const d of $('messages').querySelectorAll('details[data-group-id][open]'))expandedGroups.add(d.dataset.groupId);
    for(const d of $('messages').querySelectorAll('details[data-action-id][open]'))expandedActions.add(d.dataset.actionId);
    for(const d of $('messages').querySelectorAll('.reasoning-live details:not([open])'))collapsedLive.add(d.dataset.actionId);
  }
  $('messages').replaceChildren(); $('chat-title').textContent = chatTitle(chat); $('welcome').hidden = !!chat?.messages.length;
  const messages=chat?.messages||[];
  // Keep just the latest proof of each format per request, even across progress messages.
  const visibleGfx=new Set(),formats=new Set();
  for(let i=messages.length-1;i>=0;i--){
    const entry=messages[i];
    if(entry.role==='user'&&!entry.correction){formats.clear();continue}
    if(entry.artifact?.type!=='gfx')continue;
    const format=entry.artifact.format;
    if(!formats.has(format)&&(format!=='scene'||!formats.size))visibleGfx.add(entry.id);
    formats.add(format);
  }
  for (let index=0;index<messages.length;index++) {
    const message=messages[index];
    if(message.role==='tool'||message.role==='reasoning'){
      const group=[message];
      while(['tool','reasoning'].includes(messages[index+1]?.role))group.push(messages[++index]);
      for(const item of group)seenMessages.add(item.id);
      $('messages').append(actionGroup(group,expandedGroups,expandedActions));
      for(const item of group)if(visibleGfx.has(item.id))$('messages').append(gfxCard(chat.id,item.artifact));
      const plan=group.findLast(item=>item.artifact?.type==='environment-plan');
      if(plan)$('messages').append(planCard(plan.artifact));
      for (const item of group) if (item.artifact?.type === 'short-video') $('messages').append(shortCard(chat.id, item.artifact));
      continue;
    }
    const fresh = !switched && !seenMessages.has(message.id);
    const row = element('article', undefined, 'message ' + message.role + (fresh ? ' fresh' : '')); seenMessages.add(message.id);
    {
      const body = element('div', undefined, 'message-body');
      for (const note of message.localNotesBefore || []) body.append(element('p', localNotice(note)));
      if (message.role === 'assistant') markdown(message.text, body); else body.append(element('p', systemMessageText(message)));
      for (const note of message.localNotesAfter || []) body.append(element('p', localNotice(note)));
      if (message.attachments?.length) { const a = element('div', undefined, 'message-attachments'); for (const file of message.attachments) a.append(attachmentCard(file, false)); body.append(a); }
      row.append(body);
    }
    $('messages').append(row);
  }
  for(const item of liveSummaries.get(chat?.id)?.values()||[]){
    if(item.text?.trim()&&!messages.some(m=>m.role==='reasoning'&&m.sourceId===item.id))$('messages').append(reasoningRow({...item,id:'live-'+item.id},collapsedLive,true));
  }
  updateBusy(); if (atBottom || switched) view.scrollTop = view.scrollHeight;
}
// The catalog is lazy-loaded. Keep the saved model legible before the first menu open.
function modelDisplayName(id, name) {
  if (name && name !== id) return name;
  if (!id) return 'Codex';
  if (!/^gpt-\d/i.test(id)) return id;
  return id.replace(/^gpt/i,'GPT').replace(/-(astra|terra|sol|luna)\b/gi,
    (_, family) => '-' + family[0].toUpperCase() + family.slice(1).toLowerCase());
}
function updateBusy() {
  const running = state.chats.find(c => c.id === state.current?.id)?.running;
  state.busy = state.chats.some(c => c.running);
  $('working').hidden = !running; $('send').hidden = false; $('stop').hidden = !running; $('send').disabled = (state.busy && !running) || !!state.importing || state.sending;
  $('send').title = t(running ? 'correct' : 'send'); $('send').setAttribute('aria-label', $('send').title);
  const seconds = providerWait && providerWait.chatId === state.current?.id ? Math.ceil((providerWait.until-Date.now())/1000) : 0;
  $('working-label').textContent = seconds > 0 ? t('providerWaiting',{seconds}) : t('thinking');
  const id = modelForChat();
  const selected = modelCatalog.find(m => m.model === id);
  const label = id==='opencode'? ('OpenCode · '+(currentOcModel() || t('defaultModel'))) : id === 'openrouter' ? 'OpenRouter · ' + (state.current?.providerSelection?.model || state.settings.openRouterModel)
    : modelDisplayName(id, selected?.name);
  $('model-label').textContent = label + (['opencode','openrouter'].includes(id) ? '' : ' · ' + t(effortForModel(selected)));
}
const isExternalModel = id => ['opencode','openrouter'].includes(id) || !!id?.includes('/');
function modelForChat() {
  const pinned = state.current?.providerSelection?.id;
  if (pinned) return pinned;
  const id = state.settings.model || '';
  if (state.current?.messages?.length && isExternalModel(id)) return '';
  return id;
}
function effortForModel(model) {
  const effort = state.settings.effort || 'high';
  return model?.efforts?.length && !model.efforts.includes(effort) ? model.defaultEffort : effort;
}
async function refresh() { state.chats = await invoke('chat-list'); if (state.current) state.current = await invoke('chat-get', { id: state.current.id }); renderChats(); renderConversation(); }
async function openChat(id) { clearError(); state.current = await invoke('chat-get', { id }); attachmentEpoch++; for (const a of state.attachments) invoke('attachment-discard', { id: a.id }).catch(() => {}); state.attachments = []; renderAttachments(); renderChats(); renderConversation(); $('prompt').focus(); }
async function newChat() { const chat = await invoke('chat-create'); state.chats = await invoke('chat-list'); await openChat(chat.id); }
function attachmentCard(a, removable = true) {
  const row = element('div', undefined, 'attachment'); row.title = a.name;
  if (a.preview) { const img = element('img'); img.src = a.preview; img.alt = a.name; row.append(img); }
  else row.append(element('span', a.name.includes('.') ? a.name.split('.').at(-1).toUpperCase().slice(0, 6) : t('file'), 'file-type'));
  const label = element('div', undefined, 'attachment-label'); label.append(element('span', a.name));
  if (a.size !== undefined) { const divisor = a.size >= 1048576 ? 1048576 : a.size >= 1024 ? 1024 : 1; label.append(element('small', (a.size / divisor).toLocaleString(uiLanguage, { maximumFractionDigits: 1 }) + ' ' + t(divisor === 1048576 ? 'mb' : divisor === 1024 ? 'kb' : 'bytes'))); }
  row.append(label);
  if (removable) {
    const remove = element('button', '×'); remove.type = 'button'; remove.title = t('removeAttachment'); remove.setAttribute('aria-label', remove.title);
    remove.onclick = () => { state.attachments = state.attachments.filter(x => x.id !== a.id); invoke('attachment-discard', { id: a.id }).catch(showError); renderAttachments(); }; row.append(remove);
  }
  return row;
}
function renderAttachments() { $('attachments').replaceChildren(...state.attachments.map(a => attachmentCard(a))); }
function importAttachments(load) {
  const epoch = attachmentEpoch; state.importing++; updateBusy(); clearError();
  const request = attachmentQueue.then(async () => {
    const result = await load(Math.max(0, 5 - state.attachments.length));
    const attachments = Array.isArray(result) ? result : result.attachments || [];
    if (epoch !== attachmentEpoch) { await Promise.all(attachments.map(a => invoke('attachment-discard', { id: a.id }))); return; }
    state.attachments.push(...attachments); renderAttachments();
    if (typeof result.text === 'string') {
      const input = $('prompt'); input.focus();
      if (!document.execCommand('insertText', false, result.text)) input.setRangeText(result.text, input.selectionStart, input.selectionEnd, 'end');
      input.dispatchEvent(new Event('input'));
    }
  });
  attachmentQueue = request.catch(() => {});
  return request.finally(() => { state.importing--; updateBusy(); });
}
function pasteClipboard() { return importAttachments(capacity => invoke('clipboard-read', { capacity })); }
function canPasteIntoComposer() {
  if (document.querySelector('dialog[open]')) return false;
  const active = document.activeElement;
  return active === $('prompt') || !active?.matches('input, textarea, select, [contenteditable="true"]');
}
async function send() {
  if (state.sending) return;
  if (state.busy && !state.chats.find(c => c.id === state.current?.id)?.running) return showError(t('OTHER_CHAT_RUNNING')); if (state.importing) return showError(t('importing'));
  const text = $('prompt').value.trim(); if (!text && !state.attachments.length) return; clearError();
  state.sending = true; updateBusy();
  try {
    if (!state.current) { const chat = await invoke('chat-create'); state.current = chat; }
    await invoke('chat-send', { id: state.current.id, text, attachments: state.attachments.map(a => a.id) });
    $('prompt').value = ''; $('prompt').style.height = ''; state.attachments = []; renderAttachments(); await refresh();
  } finally { state.sending = false; updateBusy(); }
}
function renderStatus() {
  const s = state.status;
  const renderStyle = state.settings.renderStyle || {};
  $('render-preset').value = renderStyle.preset || 'studio';
  $('render-lighting').value = renderStyle.lighting || 'auto';
  for (const effect of ['outline','halo','sparkles','glow','gloss']) $('render-'+effect).checked = !!renderStyle[effect];
  $('language').value = state.settings.language || 'en'; $('theme').value = state.settings.theme || 'dark';
  renderGuiStyles();
  $('animations').checked = state.settings.animations !== false;
  const router = s.providers?.openrouter;
  const connected = [s.auth?.loggedIn && 'Codex', s.providers?.claude?.loggedIn && 'Claude Code',
    (router?.saved || router?.environment) && 'OpenRouter'].filter(Boolean);
  $('account-dot').classList.toggle('connected', connected.length > 0);
  $('settings-open').title = connected.length ? connected.join(', ') : t('notConnected');
  $('auth-text').textContent = t(s.auth?.loggedIn ? 'connected' : 'notConnected'); $('login').hidden = !!s.auth?.loggedIn;
  $('blender-text').textContent = t(s.blender ? 'connected' : 'notInstalled');
  $('blender-pick').textContent = t(s.blender ? 'change' : 'select');
  $('codex-download').hidden = !!s.cli; $('studio-download').hidden = !!s.studio; $('blender-download').hidden = !!s.blender;
  $('history-open').title = s.data ? s.data + '\\chats' : '';
  $('studio-status').querySelector('span:last-child').textContent = state.studioConnected ? 'Roblox Studio' : t('connectStudio');
  $('studio-status').querySelector('.dot').classList.toggle('connected', !!state.studioConnected);
  $('studio-check').disabled = !!state.studioChecking;
  $('studio-check').textContent = t(state.studioChecking ? 'studioChecking' : 'connect');
  if (!$('studio-result').hidden && !activeNotices.has('studio-result')) {
    $('studio-result').textContent = t(state.studioChecking ? 'studioChecking' : state.studioConnected ? 'studioConnected' : 'studioWaiting');
  }
  $('oc-login').hidden=!s.providers?.opencode?.installed;
  $('oc-model').value=state.settings.openCodeModel||'';
  $('oc-list').value=$('oc-model').value;
  $('oc-status').textContent=(s.providers?.opencode?.installed?'OpenCode CLI · '+(uiLanguage==='ru'?'установлен':'installed'):t('OPENCODE_NOT_INSTALLED'))+' · opencode auth login';
  $('gfx-folder').textContent=uiLanguage==='ru'?'Добавить папку':'Add asset folder';
  $('openrouter-model').value = state.settings.openRouterModel || '';
  $('openrouter-vision').checked = !!state.settings.openRouterVision;
  renderProviderStatus();
}
function renderProviderStatus() {
  const providers = state.status.providers || {};
  const claude = providers.claude || {};
  for (const id of ['claude-connection-row', 'claude-key-settings', 'one-engine']) $(id).hidden = !claude.available;
  $('deepseek-settings').hidden = !providers.deepseek?.available;
  const progress = { checking: 'claudeChecking', installing: 'claudeInstalling', login: 'claudeTerminal' }[claudePhase];
  const usingKey = state.settings.claudeAuthMethod !== 'cli' && (claude.saved || claude.environment);
  $('claude-connection-status').textContent = t(progress || (usingKey ? 'claudeKeyMode' : claude.loggedIn ? 'connected' : claude.installed ? 'notConnected' : 'notInstalled'));
  const connectButton = $('claude-connect');
  connectButton.disabled = !!progress;
  connectButton.hidden = !progress && claude.loggedIn && !usingKey;
  connectButton.textContent = t(claude.loggedIn ? 'claudeUseLogin' : claude.installed ? 'login' : 'claudeInstallLogin');
  for (const id of ['deepseek', 'openrouter', 'claude']) {
    const { saved, environment } = providers[id] || {};
    $(id + '-status').textContent = t(saved ? 'keySaved' : environment ? 'keyEnvironment' : id === 'claude' ? 'claudeAuth' : 'keyMissing');
    document.querySelector(`[data-provider-clear="${id}"]`).hidden = !saved;
  }
}
async function checkStudio() {
  if (state.studioChecking) return;
  activeNotices.delete('studio-result');
  state.studioChecking = true;
  $('studio-result').hidden = false;
  renderStatus();
  try {
    state.studioConnected = (await invoke('studio-check')).connected;
  } catch (e) {
    state.studioConnected = false;
    showNotice('studio-result', e);
  }
  finally { state.studioChecking = false; renderStatus(); }
}
function closeModelPicker() { $('model-picker').hidden = true; $('model-label').setAttribute('aria-expanded', 'false'); }
let ocIds=[], ocLastLoad=0;
function currentOcModel(){
  return state.current?.providerSelection?.id==='opencode' ? state.current.providerSelection.model??'' : state.settings.openCodeModel||'';
}
function showOcModels(){
  const selected=currentOcModel(),configured=state.settings.openCodeModel||'';
  const ids=[...new Set(['',...ocIds,selected,configured])];
  const rows=ids.map(id=>({model:'opencode',name:id||t('defaultModel'),openCodeModel:id}));
  const others=modelCatalog.filter(m=>m.model!=='opencode');
  modelCatalog=modelForChat()==='opencode'?[...rows,...others]:[...others,...rows];
  $('oc-list').replaceChildren(...ids.map(id=>new Option(id||t('defaultModel'),id)));
  $('oc-list').value=configured;
  $('oc-suggestions').replaceChildren(...ocIds.map(id=>new Option(id,id)));
}
async function loadOcModels(refresh=false){
  if(!refresh&&ocLastLoad&&Date.now()-ocLastLoad<300000)return;
  if(state.status.providers?.opencode?.installed||refresh){
    const ids=await invoke('opencode-models',{refresh});
    ocIds=ids;ocLastLoad=ids.length?Date.now():0;
  }
  showOcModels();renderModelPicker();
}
function renderModelPicker() {
  const currentModel = modelForChat();
  $('model-list').replaceChildren();
  const term=$('model-search').value.trim().toLowerCase();
  for (const model of [{ model: '', name: t('defaultModel') }, ...modelCatalog]) {
    const oc=model.model==='opencode';
    if(term&&!(model.model+' '+model.name).toLowerCase().includes(term))continue;
    const checked=currentModel===model.model&&(!oc||currentOcModel()===model.openCodeModel);
    const button = element('button', undefined, 'model-option'); button.type = 'button'; button.dataset.model = model.model;
    button.setAttribute('role', 'menuitemradio'); button.setAttribute('aria-checked', String(checked));
    if(oc)button.dataset.openCodeModel=model.openCodeModel;
    const name = model.model === 'openrouter' && state.current?.providerSelection?.id==='openrouter' && state.current.providerSelection.model ? 'OpenRouter · ' + state.current.providerSelection.model : modelDisplayName(model.model, model.name);
    const label = element('span', name); if(oc)label.append(element('small','OpenCode')); if (model.isDefault) label.append(element('small', t('recommended')));
    button.append(label, element('span', checked ? '✓' : ''));
    button.onclick = () => selectModel(model).catch(showError); $('model-list').append(button);
  }
  const selected = modelCatalog.find(m => m.model === currentModel) || (!currentModel ? modelCatalog.find(m => m.isDefault) : undefined);
  const efforts = selected?.efforts?.length ? selected.efforts : ['low','medium','high','xhigh'];
  $('model-effort').parentElement.hidden = ['opencode','openrouter'].includes(currentModel);
  $('model-effort').replaceChildren(...efforts.map(e => { const o = element('option', t(e)); o.value = e; return o; }));
  $('model-effort').value = efforts.includes(state.settings.effort) ? state.settings.effort : selected?.defaultEffort || efforts[0];
}
async function selectModel(model) {
  const current = modelForChat();
  if(model.model==='opencode'&&(!state.current?.messages?.length||current==='opencode')){
    const openCodeModel=model.openCodeModel||'';
    if(state.current?.messages?.length){
      state.current=await invoke('chat-update',{id:state.current.id,values:{openCodeModel}});
    }else state.settings=await invoke('settings-save',{model:'opencode',openCodeModel});
    showOcModels();clearError();updateBusy();renderModelPicker();closeModelPicker();$('prompt').focus();return;
  }
  if (state.current?.messages?.length && (isExternalModel(current) || isExternalModel(model.model))) {
    closeModelPicker();
    if (current !== model.model) throw new Error('PROVIDER_NEW_CHAT');
    return;
  }
  state.settings = await invoke('settings-save', { model: model.model, effort: effortForModel(model) });
  clearError();
  updateBusy(); renderModelPicker(); closeModelPicker(); $('prompt').focus();
}
async function openModelPicker(refresh = false) {
  if($('model-picker').hidden)$('model-search').value='';
  showOcModels();
  const oc=loadOcModels(refresh).catch(()=>{});
  $('model-picker').hidden = false; $('model-label').setAttribute('aria-expanded', 'true');
  const rect = $('model-label').getBoundingClientRect();
  $('model-picker').style.left = Math.max(8, Math.min(rect.left, innerWidth - 318)) + 'px'; $('model-picker').style.bottom = (innerHeight - rect.top + 10) + 'px';
  $('model-picker').style.maxHeight = Math.min(610, rect.top - 20) + 'px';
  renderModelPicker(); if (modelLoading || (modelCatalogLoaded && !refresh)) return;
  modelLoading = true; activeNotices.delete('models-status'); $('models-status').textContent = t('loading'); $('models-refresh').disabled = true;
  try { modelCatalog = await invoke('models-list', { refresh }); showOcModels();modelCatalogLoaded = true; renderModelPicker();await oc; updateBusy(); $('models-status').textContent = modelCatalog.length ? '' : t('emptyCatalog'); }
  catch (e) { showNotice('models-status', e); }
  finally { modelLoading = false; $('models-refresh').disabled = false; }
}
function openSettings() {
  closeModelPicker(); $('auto-playtest').checked = !!state.settings.autoPlaytest; $('builder-enabled').checked = state.settings.builderEnabled !== false;
  $('design-enabled').checked = state.settings.uiDesignEnabled !== false;
  $('animations').checked = state.settings.animations !== false; $('language').value = state.settings.language || 'en'; $('theme').value = state.settings.theme || 'dark';
  showSettingsError(null); renderStatus(); $('settings').showModal();
}
const settingsTabs = [...document.querySelectorAll('#settings [role="tab"]')];
function selectSettingsTab(selected) {
  for (const tab of settingsTabs) {
    const active = tab === selected;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    $(tab.getAttribute('aria-controls')).hidden = !active;
  }
  showSettingsError(null);
}
for (const tab of settingsTabs) {
  tab.onclick = () => selectSettingsTab(tab);
  tab.onkeydown = event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? settingsTabs[0] : event.key === 'End' ? settingsTabs.at(-1) : settingsTabs.find(other => other !== tab);
    selectSettingsTab(next);
    next.focus();
  };
}
async function savePreferences(values) { state.settings = await invoke('settings-save', values); applyTheme(); applyLanguage(); }
function openMenu(id, rect) {
  if (!id) return; state.menuId = id; $('delete-chat').disabled = !!state.chats.find(c => c.id === id)?.running;
  $('menu').hidden = false; $('menu').style.top = Math.min(rect.bottom + 5, innerHeight - 110) + 'px'; $('menu').style.left = Math.min(rect.left, innerWidth - 195) + 'px';
}
async function deleteCurrentMenuChat() {
  const id = state.menuId; await invoke('chat-delete', { id }); $('delete-confirm').close();
  if (state.current?.id === id) state.current = null;
  state.chats = await invoke('chat-list');
  if (!state.current && state.chats.length) await openChat(state.chats[0].id); else { renderChats(); renderConversation(); }
}
$('new-chat').onclick = () => newChat().catch(showError); $('search').oninput = renderChats;
$('composer').onsubmit = e => { e.preventDefault(); send().catch(showError); };
$('prompt').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send().catch(showError); } };
$('prompt').oninput = () => { $('prompt').style.height = '60px'; $('prompt').style.height = Math.min(210, $('prompt').scrollHeight) + 'px'; };
$('attach').onclick = () => importAttachments(capacity => invoke('file-pick', { capacity })).catch(showError);
$('stop').onclick = () => invoke('chat-stop', { id: state.current.id }).catch(showError);
$('settings-open').onclick = openSettings;
$('claude-connect').onclick = async () => {
  claudePhase = 'checking';
  showSettingsError(null);
  renderProviderStatus();
  try { await invoke('claude-connect'); }
  catch (error) { claudePhase = ''; showSettingsError(error); renderProviderStatus(); }
};
for (const control of document.querySelectorAll('[data-provider-save], [data-provider-clear]')) {
  control.onclick = async () => {
    const provider = control.dataset.providerSave || control.dataset.providerClear;
    const input = $(provider + '-key');
    const key = control.dataset.providerClear ? '' : input.value.trim();
    if (control.dataset.providerSave && !key) { input.focus(); return; }
    const buttons = control.parentElement.querySelectorAll('button');
    for (const button of buttons) button.disabled = true;
    try {
      const result = await invoke('provider-key-save', { provider, key });
      state.status.providers = result.providers;
      state.settings = result.settings;
    input.value = ''; showSettingsError(null); renderStatus();
    } catch (error) { showSettingsError(error); }
    finally { for (const button of buttons) button.disabled = false; }
  };
}
$('settings').addEventListener('close', () => {
  for (const input of $('settings').querySelectorAll('input[type="password"]')) input.value = '';
});
$('openrouter-model').onchange = async () => {
  try {
    await savePreferences({ openRouterModel: $('openrouter-model').value.trim() });
    modelCatalogLoaded = false;
    showSettingsError(null);
  } catch (error) { showSettingsError(error); }
};
$('openrouter-vision').onchange = () => savePreferences({ openRouterVision: $('openrouter-vision').checked }).catch(showError);
$('model-search').oninput=renderModelPicker;
$('oc-list').onchange=()=>{$('oc-model').value=$('oc-list').value;return $('oc-model').onchange()};
$('model-label').onclick = () => { if ($('model-picker').hidden) openModelPicker().catch(showError); else closeModelPicker(); };
$('models-refresh').onclick = () => openModelPicker(true).catch(showError);
$('model-effort').onchange = () => savePreferences({ effort: $('model-effort').value }).catch(showError);
$('logs-open').onclick = () => invoke('logs-open').catch(showSettingsError);
$('history-open').onclick = () => invoke('chat-data-open').catch(showSettingsError);
$('studio-status').onclick = () => { openSettings(); checkStudio(); };
$('studio-check').onclick = checkStudio;
$('login').onclick = async () => { try { await invoke('auth-login'); $('auth-text').textContent = t('loginBrowser'); } catch (e) { showSettingsError(e); } };
$('blender-pick').onclick = async () => { try { const file = await invoke('blender-pick'); if (file) { await savePreferences({ blenderPath: file }); state.status = await invoke('status'); renderStatus(); } } catch (e) { showSettingsError(e); } };
$('builder-open').onclick = () => invoke('builder-open').catch(showSettingsError);
$('design-open').onclick = () => invoke('design-open').catch(showSettingsError);
for (const [id,key] of [['theme','theme'],['language','language'],['animations','animations'],['auto-playtest','autoPlaytest'],['builder-enabled','builderEnabled'],['design-enabled','uiDesignEnabled'],['gui-style','guiStyle']]) {
  $(id).onchange = () => savePreferences({ [key]: $(id).type === 'checkbox' ? $(id).checked : $(id).value }).catch(showSettingsError);
}
$('settings-save').onclick = () => $('settings').close();
for (const key of ['preset','lighting','outline','halo','sparkles','glow','gloss']) {
  const control = $('render-'+key);
  control.onchange = () => savePreferences({ renderStyle: { [key]: control.type === 'checkbox' ? control.checked : control.value } }).catch(showSettingsError);
}
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => $(b.dataset.close).close());
document.querySelectorAll('[data-link]').forEach(b => b.onclick = () => invoke('link-open', { target: b.dataset.link }).catch(showError));
document.querySelectorAll('[data-prompt-key]').forEach(b => b.onclick = () => { $('prompt').value = t(b.dataset.promptKey); $('prompt').focus(); $('prompt').dispatchEvent(new Event('input')); });
$('sidebar-toggle').onclick = () => document.body.classList.toggle('sidebar-hidden'); $('sidebar-close').onclick = $('sidebar-toggle').onclick;
$('chat-menu').onclick = e => openMenu(state.current?.id, e.currentTarget.getBoundingClientRect());
document.addEventListener('click', e => {
  if (!e.target.closest('#menu') && !e.target.closest('#chat-menu') && !e.target.closest('.chat-options')) $('menu').hidden = true;
  if (!e.target.closest('#model-picker') && !e.target.closest('#model-label')) closeModelPicker();
});
$('rename-chat').onclick = () => { $('menu').hidden = true; $('rename-input').value = state.chats.find(c => c.id === state.menuId)?.title || ''; $('rename').showModal(); $('rename-input').focus(); };
$('rename-form').onsubmit = async e => { e.preventDefault(); try { await invoke('chat-update', { id: state.menuId, values: { title: $('rename-input').value } }); $('rename').close(); await refresh(); } catch (e) { showError(e); } };
$('delete-chat').onclick = () => { $('menu').hidden = true; $('delete-confirm').showModal(); };
$('delete-confirm-button').onclick = () => deleteCurrentMenuChat().catch(showError);
$('assets-open').onclick = async () => {
  activeNotices.delete('assets-error');
  $('assets').showModal(); $('asset-list').replaceChildren(element('p', t('loading'), 'muted'));
  try {
    const assets = await invoke('assets-list'); $('asset-list').replaceChildren();
    if (!assets.length) $('asset-list').append(element('p', t('emptyAssets'), 'muted empty-assets'));
    for (const asset of assets) {
      const row = element('div', undefined, 'asset-entry'); if (asset.preview) { const img = element('img'); img.src = asset.preview; img.alt = asset.name || t('assetModel'); row.append(img); }
      const files = element('div', undefined, 'asset-files'), label = element('div');
      label.append(element('strong', asset.name || t('assetModel')), element('p', asset.files.join(' · '))); files.append(label);
      if(asset.uploads?.length){const ids=element('div',undefined,'asset-ids');for(const item of asset.uploads)ids.append(element('p',item.name+'  '+item.assetId));files.append(ids);}
      if (asset.files.includes('model.glb')) { const preview=element('button',t('preview3d'),'button'); preview.onclick=()=>openAssetViewer(asset); files.append(preview); }
      const open = element('button', t('openFolder'), 'button'); open.onclick = () => invoke('asset-open', { id: asset.id }).catch(showError); files.append(open); row.append(files); $('asset-list').append(row);
    }
  } catch (e) { const notice = element('p', undefined, 'error-text'); notice.id = 'assets-error'; $('asset-list').replaceChildren(notice); showNotice(notice.id, e); }
};
let assetViewer, viewerGeneration=0;
async function openAssetViewer(asset) {
  const generation=++viewerGeneration; assetViewer?.dispose(); assetViewer=null;
  $('viewer-title').textContent=asset.name || t('assetModel'); showNotice('viewer-error', null); $('viewer-canvas').replaceChildren(); $('viewer').showModal();
  try {
    const base64=await invoke('asset-model',{id:asset.id}); const {createViewer}=await import('./viewer-bundle.js');
    if(generation!==viewerGeneration)return;
    const created=await createViewer({container:$('viewer-canvas'),base64,select:$('viewer-clip'),play:$('viewer-play'),seek:$('viewer-seek'),clock:$('viewer-clock')});
    if(generation!==viewerGeneration){created.dispose();return;} assetViewer=created;
  } catch(e){if(generation===viewerGeneration)showNotice('viewer-error', e);}
}
$('viewer').addEventListener('close',()=>{++viewerGeneration;assetViewer?.dispose();assetViewer=null;});
document.addEventListener('keydown', e => {
  if ($('setup').open) return;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'v' && canPasteIntoComposer()) { e.preventDefault(); if (!e.repeat) pasteClipboard().catch(showError); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); newChat().catch(showError); }
  if (e.key === 'Escape') { $('menu').hidden = true; closeModelPicker(); }
});
document.addEventListener('paste', e => { if (canPasteIntoComposer()) { e.preventDefault(); pasteClipboard().catch(showError); } });
function syncWindowButton(maximized) {
  const button = document.querySelector('[data-window="toggle"]');
  button.dataset.i18nTitle = maximized ? 'restoreWindow' : 'maximizeWindow';
  button.title = t(button.dataset.i18nTitle);
  button.setAttribute('aria-label', button.title);
  button.classList.toggle('restore', maximized);
}
if (api.customFrame) {
  document.body.classList.add('custom-frame');
  $('window-controls').hidden = false;
  for (const button of $('window-controls').querySelectorAll('button')) {
    button.onclick = () => invoke('window-control', {action:button.dataset.window}).catch(showError);
  }
  invoke('window-control',{action:'state'}).then(syncWindowButton).catch(showError);
  window.addEventListener('resize', closeModelPicker);
}
let setupWaiting = false;
let setupSaving = false;
function renderSetup() {
  const router = !$('setup-form').hidden;
  const key = state.status.providers?.openrouter || {};
  for (const button of $('setup-language').children) {
    button.setAttribute('aria-pressed', String(button.value === uiLanguage));
    button.disabled = setupSaving;
  }
  $('setup-choice').hidden = router;
  $('setup-title').textContent = router ? 'OpenRouter' : t('setupWelcome');
  $('setup-intro').textContent = t(router ? 'setupRouterIntro' : 'setupIntro');
  $('setup-key').required = !(key.saved || key.environment);
  $('setup-key').placeholder = key.saved ? t('keySaved') : key.environment ? t('keyEnvironment') : 'sk-or-…';
  $('setup-codex').disabled = setupWaiting || setupSaving;
  $('setup-codex').textContent = t(setupWaiting ? 'loginBrowser' : state.status.auth.loggedIn ? 'setupExisting' : 'setupCodex');
  $('setup-opencode').hidden=!state.status.providers?.opencode?.installed;
  $('setup-router').textContent = t(key.saved || key.environment ? 'setupUseRouter' : 'setupRouter');
  $('setup-later').textContent = t(router ? 'setupBack' : 'setupLater');
  for (const id of ['setup-save','setup-router','setup-later']) $(id).disabled = setupSaving;
}
function openSetup() {
  $('setup-model').value = state.settings.openRouterModel;
  $('setup-vision').checked = state.settings.openRouterVision;
  $('setup-form').hidden = true;
  showNotice('setup-error', null);
  $('setup-bar').append($('window-controls'));
  renderSetup();
  $('setup').showModal();
  $('setup-codex').focus();
}
async function finishSetup(values, key) {
  if (setupSaving) return;
  setupSaving = true;
  renderSetup();
  try {
    if (key) {
      const result = await invoke('provider-key-save', {provider:'openrouter', key});
      state.status.providers = result.providers;
      $('setup-key').value = '';
    }
    await savePreferences({...values, language:uiLanguage, setupComplete:true});
    modelCatalogLoaded = false;
    $('setup').close();
    document.querySelector('.header-right').append($('window-controls'));
    $('prompt').focus();
  } catch (error) {
    showNotice('setup-error', error);
  } finally {
    setupSaving = false;
    renderSetup();
  }
}
$('setup-reopen').onclick = () => { $('settings').close(); openSetup(); };
$('setup-language').onclick = event => {
  if (!event.target.matches('button')) return;
  setLanguage(event.target.value);
  renderSetup();
  showNotice('setup-error', null);
};
$('oc-login').onclick=async()=>{
  $('oc-login').disabled=true;
  try{await invoke('opencode-login');await loadOcModels(true);$('oc-status').textContent=t('connected')}catch(e){showSettingsError(e)}finally{$('oc-login').disabled=false}
};
$('setup-opencode').onclick=()=>finishSetup({model:'opencode'});
$('oc-model').onchange=async()=>{try{await savePreferences({openCodeModel:$('oc-model').value.trim()});modelCatalogLoaded=false;showOcModels();updateBusy()}catch(e){showSettingsError(e)}};
$('setup-router').onclick = () => {
  setupWaiting = false;
  showNotice('setup-error', null);
  $('setup-form').hidden = false;
  renderSetup();
  $('setup-key').focus();
};
$('setup-form').onsubmit = event => {
  event.preventDefault();
  const model = $('setup-model').value.trim();
  const key = $('setup-key').value.trim();
  if (!/^[a-z\d][a-z\d._-]{0,99}\/[a-z\d][a-z\d._:-]{0,149}$/i.test(model)) {
    showNotice('setup-error', 'setupInvalidModel');
    return;
  }
  if (!key && $('setup-key').required) return showNotice('setup-error', 'keyMissing');
  finishSetup({model:'openrouter', openRouterModel:model, openRouterVision:$('setup-vision').checked}, key);
};
function continueWithCodex() {
  return finishSetup({model:isExternalModel(state.settings.model) ? '' : state.settings.model});
}
$('setup-codex').onclick = async () => {
  if (state.status.auth.loggedIn) return continueWithCodex();
  setupWaiting = true;
  showNotice('setup-error', null);
  renderSetup();
  try { await invoke('auth-login'); }
  catch (error) {
    setupWaiting = false;
    renderSetup();
    showNotice('setup-error', error);
  }
};
$('setup-later').onclick = () => {
  setupWaiting = false;
  $('setup-key').value = '';
  if ($('setup-form').hidden) return finishSetup({});
  $('setup-form').hidden = true;
  showNotice('setup-error', null);
  renderSetup();
  $('setup-router').focus();
};
$('setup').oncancel = event => {
  event.preventDefault();
  $('setup-later').click();
};
let refreshPending = false;
api.onEvent(event => {
  if (event.type === 'provider.wait') {
    clearInterval(waitTimer);
    providerWait={chatId:event.chatId,until:Date.now()+event.seconds*1000};
    updateBusy();
    waitTimer=setInterval(()=>{
      if(Date.now()>=providerWait.until){clearInterval(waitTimer);providerWait=null;}
      updateBusy();
    },1000);
    return;
  }
  if (event.type === 'chat.finished' && providerWait?.chatId === event.chatId) {clearInterval(waitTimer);providerWait=null;}
  if (event.type === 'window.state') return syncWindowButton(event.maximized);
  if (event.type === 'auth.output') return;
  if (event.type === 'auth.finished') {
    modelCatalogLoaded = false;
    modelCatalog = [];
    invoke('status').then(status => {
      state.status = status;
      renderStatus();
      updateBusy();
      if (!$('setup').open) return;
      const resume = setupWaiting;
      setupWaiting = false;
      renderSetup();
      if (resume && status.auth.loggedIn) return continueWithCodex();
      if (resume) showNotice('setup-error', 'setupAuthFailed');
    }).catch(error => {
      setupWaiting = false;
      if (!$('setup').open) return showError(error);
      renderSetup();
      showNotice('setup-error', error);
    });
    return;
  }
  if (event.type === 'claude.connection') {
    claudePhase = event.phase === 'failed' || event.phase === 'connected' ? '' : event.phase;
    if (event.status) state.status = event.status;
    if (event.settings) state.settings = event.settings;
    if (event.error) showSettingsError(event.error);
    renderStatus(); updateBusy();
    return;
  }
  if (event.type === 'app.error') return showError(event.message);
  if(event.type==='codex.event'&&event.event?.item?.type==='reasoning'){
    const item=event.event.item;
    if(event.event.type==='reasoning.updated'){
      if(!liveSummaries.has(event.chatId))liveSummaries.set(event.chatId,new Map());
      liveSummaries.get(event.chatId).set(item.id,{...item,role:'reasoning'});
      if(state.current?.id===event.chatId)renderConversation();
      return; // No history reload or disk write for streamed fragments.
    }
    if(event.event.type==='item.completed')liveSummaries.get(event.chatId)?.delete(item.id);
  }
  if(event.type==='chat.finished')liveSummaries.delete(event.chatId);
  if (!refreshPending) { refreshPending = true; setTimeout(() => { refreshPending = false; refresh().catch(showError); }, 100); }
});
setLanguage('en');
window.appReady = (async () => {
  try {
    Object.assign(state, await invoke('bootstrap'));
    $('beta-badge').hidden = !/-beta(?:[.+]|$)/i.test(state.version || '');
    $('beta-badge').title = 'GPT Studio ' + state.version;
    applyTheme(); setLanguage(state.settings.language); renderStatus(); renderChats();
    if (state.chats.length) await openChat(state.chats[0].id); else renderConversation();
    if (!state.settings.setupComplete) openSetup();
    loadOcModels().catch(()=>{});
    return { ready: true, chatCount: state.chats.length, codexDetected: !!state.status.cli };
  } catch (e) { showError(e); return { ready: false, error: e.message }; }
})();
