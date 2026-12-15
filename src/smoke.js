// Isolated desktop integration checks. Never invoke a model or alter a Studio place.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { McpClient } from './mcp-client.js';
import { findCodex } from './runtime.js';
import { capture } from './process.js';
import { clipboard, ClipboardItem, nativeImage } from 'electron';
import { buildArgs, buildConfigArgs } from './codex.js';
import {environmentPlan,environmentDrawing} from './environment-plan.js';

export async function runSmoke(window, workspace, output) {
  const js = source => window.webContents.executeJavaScript(source);
  const initial = await js('window.appReady');
  assert.equal(initial?.ready, true, initial?.error);
  assert.equal(window.getTitle(), 'GPT Studio');
  assert.equal(await js("!$('beta-badge').hidden"), /-beta(?:[.+]|$)/i.test(await js('state.version')));
  await fs.mkdir(output, { recursive: true });
  if (await js("$('setup').open")) {
    assert.equal(await js("document.documentElement.lang"), 'en');
    await screenshot('setup-english');
    assert.ok(await js("Math.abs(document.querySelector('.setup-body img').getBoundingClientRect().x + document.querySelector('.setup-body img').width/2 - innerWidth/2) < 1"));
    await js("$('setup-language').lastElementChild.click(); $('setup-router').click()");
    assert.equal(await js("document.documentElement.lang"), 'ru');
    await screenshot('setup-router');
    await js("$('setup-model').value='wrong'; $('setup-key').value='fixture-key'; $('setup-form').requestSubmit()");
    assert.equal(await js("$('setup-error').textContent"), await js("t('setupInvalidModel')"));
    await js("$('setup-later').click(); $('setup-later').click()");
    await js("new Promise(resolve => $('setup').open ? $('setup').addEventListener('close',()=>resolve(true),{once:true}) : resolve(true))");
    assert.equal(await js("state.settings.setupComplete && !$('setup-key').value"), true);
    await js("openSetup(); $('setup-router').click(); $('setup-key').value='temporary-setup-fixture'; $('setup-form').requestSubmit()");
    await js("new Promise(resolve => $('setup').open ? $('setup').addEventListener('close',()=>resolve(true),{once:true}) : resolve(true))");
    assert.equal(await js("state.settings.model"), 'openrouter');
    assert.equal(await workspace.providerKeys.get('openrouter'), 'temporary-setup-fixture');
    await js("invoke('provider-key-save',{provider:'openrouter',key:''}).then(result=>{state.status.providers=result.providers})");
    if (await js('state.status.auth.loggedIn')) {
      await js("openSetup(); $('setup-codex').click()");
      await js("new Promise(resolve => $('setup').open ? $('setup').addEventListener('close',()=>resolve(true),{once:true}) : resolve(true))");
      assert.equal(await js("state.settings.model"), '');
    } else await js("savePreferences({model:''})");
  }
  await js("savePreferences({language:'ru'})");
  assert.equal(await js("activityLabel({text:'Визуальная проверка'})"),'Визуальная проверка');
  assert.equal(await js("document.getElementById('new-project')"), null);
  assert.equal(await js("window.studioCodex.invoke('project-add').then(() => false, () => true)"), true);
  assert.equal(await js("document.querySelector('#archive-filter, #archive-chat, .composer-foot, #connection-hint')"), null);
  async function screenshot(name) {
    await Promise.race([
      js('new Promise(resolve => setTimeout(() => requestAnimationFrame(() => resolve(true)), 250))'),
      new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error('Renderer frame timeout')), 10000); timer.unref(); })
    ]);
    await js("document.getAnimations().filter(a => a.effect.getTiming().iterations !== Infinity).forEach(a => a.finish())");
    await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    const image = await window.webContents.capturePage();
    await fs.writeFile(path.join(output, name + '.png'), image.toPNG());
  }
  await js("window.actionFixturePrevious=state.current;state.current={id:'actions-fixture',title:'Проверка действий',messages:[{id:'actions-user',role:'user',text:'Продолжай работу над игрой.'},...Array.from({length:1000},(_,i)=>({id:'action-'+i,role:'tool',text:'Roblox_Studio · execute_luau',detail:'result '+i+' '+'.'.repeat(2000),status:i===2?'failed':'completed'})),{id:'actions-answer',role:'assistant',text:'Изменения применены. Проверяю результат.'}]};renderConversation()");
  assert.equal(await js("document.querySelectorAll('.action-group').length"),1);
  assert.equal(await js("document.querySelectorAll('.action-item, .action-group pre').length"),0);
  assert.ok(await js("document.querySelector('.action-group > details > summary').textContent.includes('1000')"));
  assert.equal(await js("document.querySelectorAll('#messages > article').length"),3);
  await screenshot('gpt-studio-grouped-actions');
  await js("document.querySelector('.action-group > details').open=true;new Promise(r=>setTimeout(r,30))");
  assert.equal(await js("document.querySelectorAll('.action-item').length"),40);
  assert.equal(await js("document.querySelectorAll('.action-group pre').length"),0);
  await js("document.querySelector('.action-item details').open=true;new Promise(r=>setTimeout(r,30))");
  assert.equal(await js("document.querySelectorAll('.action-group pre').length"),1);
  await js('renderConversation()');
  assert.equal(await js("document.querySelectorAll('.action-group > details[open], .action-item > details[open]').length"),2);
  await js("document.querySelector('.action-more').click()");
  assert.equal(await js("document.querySelectorAll('.action-item').length"),80);
  await js("state.current.messages.push({id:'action-other',role:'tool',text:'Команда',detail:'done'});renderConversation()");
  assert.equal(await js("document.querySelectorAll('.action-group').length"),2);
  await js("state.current=window.actionFixturePrevious;delete window.actionFixturePrevious;renderConversation()");
  await js("(async () => { state.current = null; await savePreferences({theme:'dark',language:'ru',animations:true,uiDesignEnabled:true,guiStyle:'auto'}); })()");
  assert.equal(await js('document.documentElement.dataset.theme'), 'dark');
  assert.equal(await js("document.querySelector('.brand').textContent.includes('GPT Studio')"), true);
  assert.ok(await js("document.fonts.load('550 32px Onest','Что построим? Studio').then(f=>f.length>=2)"));
  await js("document.getElementById('sidebar-toggle').click()");
  await js("Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{}))).then(()=>true)");
  assert.ok(await js("document.querySelector('main').getBoundingClientRect().left < 1"));
  await js("document.getElementById('sidebar-toggle').click()");
  await js("new Promise(r=>setTimeout(r,350))");
  assert.equal(await js("document.getElementById('logs-open').textContent.length > 0"),true);
  assert.equal(await js("failureText('exceeded retry limit, last status: 429 Too Many Requests') === t('providerRateLimited')"),true);
  await screenshot('gpt-studio-dark');
  await js("savePreferences({theme:'light',animations:false})");
  assert.equal(await js("getComputedStyle(document.querySelector('#welcome img')).animationName"),"none");
  await screenshot('gpt-studio-light-home');
  await js("savePreferences({theme:'dark',animations:true})");
  assert.equal(await js("document.getElementById('welcome').hidden"), false);
  await js('openModelPicker(true)');
  assert.ok(await js("modelCatalog.some(model => !isExternalModel(model.model))"), 'Codex returned no models');
  assert.ok(await js("modelCatalog.some(model => model.model === 'openrouter') && !modelCatalog.some(model => /^(deepseek|claude)\\//.test(model.model))"));
  const fixtureKey = 'smoke-provider-key-' + process.pid;
  const keyStatus = await js(`invoke('provider-key-save', { provider: 'openrouter', key: ${JSON.stringify(fixtureKey)} })`);
  assert.equal(keyStatus.providers.openrouter.saved, true);
  assert.ok(!JSON.stringify(keyStatus).includes(fixtureKey));
  assert.equal(await workspace.providerKeys.get('openrouter'), fixtureKey);
  assert.ok(!(await fs.readFile(workspace.providerKeys.file('openrouter'), 'utf8')).includes(fixtureKey));
  assert.equal((await js("invoke('provider-key-save', { provider: 'openrouter', key: '' })")).providers.openrouter.saved, false);
  await js("openSettings(); document.getElementById('settings-providers-tab').click()");
  assert.equal(await js("document.getElementById('provider-settings').hidden"), false);
  assert.equal(await js("document.getElementById('deepseek-settings').hidden"), true);
  assert.equal(await js("document.getElementById('settings-general').hidden"), true);
  assert.equal(await js("document.querySelector('#provider-settings #claude-connect')"), null);
  await js("document.getElementById('settings-general-tab').click()");
  assert.equal(await js("document.getElementById('settings-general').hidden"), false);
  assert.equal(await js("document.getElementById('claude-connection-row').hidden"), true);
  assert.equal(await js("document.getElementById('provider-settings').hidden"), true);
  await js("document.getElementById('settings').close()");
  const historicCatalog = 'Studio MCP подключён с неполным каталогом. Недоступны: get_studio_state, execute_luau, screen_capture. Запрос к модели не отправлен.';
  const legacyMcpNotice = { role: 'error', text: historicCatalog };
  const newMcpNotice = { role: 'error', messageKey: 'STUDIO_CATALOG_INCOMPLETE', messageArgs: { tools: 'get_studio_state, execute_luau, screen_capture' } };
  for (const [language, expected] of [['en', 'No request was sent to the model.'], ['ru', 'Запрос к модели ещё не отправлен.']]) {
    await js(`setLanguage(${JSON.stringify(language)})`);
    for (const notice of [legacyMcpNotice, newMcpNotice]) {
      const text = await js(`systemMessageText(${JSON.stringify(notice)})`);
      assert.ok(text.includes(expected));
      assert.ok(text.includes('get_studio_state, execute_luau, screen_capture'));
    }
    const raw = JSON.stringify({ error: { message: 'name must be at most 64 characters, got 66', code: 400, metadata: { raw: 'private debug data' } }, user_id: 'fixture-private-id' });
    const providerNotice = await js(`systemMessageText({role:'error', text:${JSON.stringify(raw)}})`);
    assert.equal(providerNotice, await js("t('providerToolNameFailed')"));
    assert.equal(await js("document.getElementById('model-picker').getAttribute('aria-label')"), language === 'en' ? 'Model' : 'Модель');
  }
  assert.equal(await js("document.querySelectorAll('.model-option').length"), (await js('modelCatalog.length')) + 1);
  await js('openModelPicker()');
  await screenshot('gpt-studio-models');
  if(await js('ocIds.length > 0')){
    await js("$('model-search').value='opencode';renderModelPicker()");
    assert.equal(await js("document.querySelectorAll('.model-option[data-open-code-model]').length"),await js("ocIds.length+1"));
    await screenshot('opencode-models');
    await js("$('model-search').value='';renderModelPicker()");
  }
  const selectedModel = await js(`(async () => {
    const target = modelCatalog.find(m => m.model === 'gpt-6.3-astra')
      || modelCatalog.find(m => !isExternalModel(m.model));
    document.querySelectorAll('.model-option')[modelCatalog.indexOf(target)+1].click();
    for(let i=0;i<100 && state.settings.model!==target.model;i++) await new Promise(r=>setTimeout(r,20));
    return target.model;
  })()`);
  assert.equal(workspace.settings.model, selectedModel);
  const selectedEffort = await js(`(async () => {
    await openModelPicker();
    const control = document.getElementById('model-effort');
    control.value = control.querySelector('[value="persistent"]') ? 'persistent' : control.options[0].value;
    const effort = control.value;
    await control.onchange();
    closeModelPicker();
    return effort;
  })()`);
  assert.equal(workspace.settings.effort, selectedEffort);
  assert.equal(await js("document.getElementById('model-label').textContent.includes(state.settings.model) || modelCatalog.some(m => m.model === state.settings.model && document.getElementById('model-label').textContent.includes(m.name))"), true);
  const id = await js('newChat().then(() => state.current.id)');
  assert.equal(await js("document.querySelector('#gfx-open,dialog#gfx')===null"),true);
  assert.equal(await js("typeof document.getElementById('gfx-folder').onclick"),'function');
  // Exercise real OS clipboard formats, keyboard/paste handlers and the send pipeline.
  // Clipboard contents are snapshotted in memory and restored, never logged or saved.
  const savedClipboard = [];
  for (const item of await clipboard.read()) {
    const entries = []; for (const type of item.types) entries.push([type, await item.getType(type)]);
    if(entries.length)savedClipboard.push(new ClipboardItem(Object.fromEntries(entries)));
  }
  const waitFor = async condition => { for (let i = 0; i < 150; i++) { if (await js(condition)) return; await new Promise(r => setTimeout(r, 20)); } throw new Error('Clipboard/UI condition timed out: ' + condition); };
  const originalRun = workspace.run;
  let attachmentOptions, correctionOptions, inferenceStarts = 0;
  try {
    const png = nativeImage.createFromPath(path.join(workspace.root, 'assets', 'gpt-studio.png')).toPNG();
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
    await js("document.getElementById('prompt').focus()");
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'V', modifiers: ['control'] });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'V', modifiers: ['control'] });
    await waitFor('state.attachments.length === 1 && !state.importing');
    assert.equal(await js('state.attachments[0].kind'), 'image');
    assert.equal(await js("document.querySelector('#attachments img') !== null"), true);
    const fixture = path.join(workspace.data, 'скрипт двери.luau'); await fs.writeFile(fixture, 'return {name = "Door"}');
    const header = Buffer.alloc(20); header.writeUInt32LE(20, 0); header.writeUInt32LE(1, 16);
    const drop = Buffer.concat([header, Buffer.from(fixture + '\0\0', 'utf16le')]);
    await clipboard.write([new ClipboardItem({ 'electron application/osclipboard;format="CF_HDROP"': new Blob([drop]) })]);
    window.webContents.paste();
    await waitFor('state.attachments.length === 2 && !state.importing');
    assert.equal(await js('state.attachments[1].name'), 'скрипт двери.luau');
    assert.equal(await js('state.attachments[1].kind'), 'file');
    await clipboard.writeText('обычный текст');
    window.webContents.paste();
    await waitFor("document.getElementById('prompt').value === 'обычный текст' && !state.importing");
    assert.equal(await js('state.attachments.length'), 2);
    await js("document.getElementById('prompt').value = ''; document.documentElement.classList.add('no-motion')");
    await screenshot('gpt-studio-paste');
    await js("document.documentElement.classList.remove('no-motion')");
    // Substitute inference only. All IPC, staging, CLI argument preparation and history are real.
    workspace.run = (options, event, closed) => {
      inferenceStarts++;
      attachmentOptions = options;
      return { stop() { closed({ code: 130 }); }, async steer(input) {
        correctionOptions = input;
        event({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify({ title: 'Вложения — тест', response: 'Проверка вложений и правки без обращения к модели.' }) } });
        closed({ code: 0 }); return { steered: true, turnId: 'smoke-active-turn' };
      } };
    };
    await js('send()');
    assert.equal(await js("document.getElementById('send').hidden || document.getElementById('send').disabled"), false);
    assert.equal(await js("document.getElementById('stop').hidden"), false);
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
    window.webContents.paste(); await waitFor('state.attachments.length === 1 && !state.importing');
    await js("document.getElementById('prompt').value = 'Исправление: сделай дверь синей.'");
    await screenshot('gpt-studio-steering');
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    await waitFor('!state.attachments.length && !state.chats.some(c => c.running)');
    assert.equal(inferenceStarts, 1); assert.equal(correctionOptions.prompt, 'Исправление: сделай дверь синей.');
    assert.equal(correctionOptions.images.length, 1);
    assert.equal(workspace.store.get(id).messages.filter(m => m.role === 'user')[1].correction, true);
    assert.equal(await js("document.getElementById('stop').hidden"), true);
    assert.equal(attachmentOptions.model, selectedModel);
    assert.equal(attachmentOptions.effort, selectedEffort);
    assert.equal(attachmentOptions.images.length, 1); assert.equal(attachmentOptions.attachedFiles.length, 2);
    // A native process must read the exact schema argument. Electron fs alone hides ASAR bugs.
    for (const threadId of [undefined, 'packaged-schema-resume-test']) {
      const { args } = buildArgs({ ...attachmentOptions, threadId });
      for (const server of ['Roblox_Studio', 'studio_assets']) assert.ok(args.some(value => value.startsWith(`mcp_servers.${server}=`) && value.includes('default_tools_approval_mode="approve"')), `Missing scoped permissions for ${server}`);
      assert.ok(args.includes('sandbox_mode="workspace-write"'));
      const schemaPath = args[args.indexOf('--output-schema') + 1];
      assert.ok(!schemaPath.split(/[\\/]/).some(segment => segment.endsWith('.asar')), 'Schema is inside a virtual ASAR archive');
      if (process.platform === 'win32') {
        const result = await capture('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::Out.Write([IO.File]::ReadAllText($env:GPT_STUDIO_TEST_SCHEMA_PATH))'], { env: { ...process.env, GPT_STUDIO_TEST_SCHEMA_PATH: schemaPath } });
        assert.equal(result.code, 0, result.stderr);
        assert.deepEqual(JSON.parse(result.stdout).required, ['title', 'response']);
      } else {
        const result = await capture(process.execPath, ['-e', 'let fs; try { fs = require("original-fs"); } catch { fs = require("node:fs"); } process.stdout.write(fs.readFileSync(process.argv[1], "utf8"));', schemaPath], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
        assert.equal(result.code, 0, result.stderr); assert.deepEqual(JSON.parse(result.stdout).required, ['title', 'response']);
      }
    }
    for (const file of attachmentOptions.attachedFiles) assert.ok((await fs.stat(path.join(attachmentOptions.cwd, file.path))).isFile());
    assert.equal(workspace.store.get(id).messages[0].attachments.length, 2);
    assert.equal(workspace.store.get(id).messages[0].text, '');
    assert.ok(!JSON.stringify(workspace.store.get(id)).includes('"path":'));
    await clipboard.writeText('обычный текст');
    await js('pasteClipboard()'); // Plain text once more, then leave the composer empty.
    await js("document.getElementById('prompt').value = ''");
    const discard = await workspace.attach(fixture);
    await js(`state.attachments.push(${JSON.stringify(discard)}); renderAttachments(); document.querySelector('#attachments button').click()`);
    assert.equal(await js('state.attachments.length'), 0);
    await waitFor('!state.importing');
    workspace.store.get(id).messages = []; await workspace.store.save(workspace.store.get(id));
    await js('refresh()');
  } finally { workspace.run = originalRun; await clipboard.write(savedClipboard); }
  await js(`invoke('chat-update', {id:${JSON.stringify(id)},values:{title:'Проверка интерфейса'}}).then(refresh)`);
  assert.equal(await js("document.getElementById('chat-title').textContent"), 'Проверка интерфейса');
  const chat = workspace.store.get(id);
  await workspace.store.append(chat, { role: 'user', text: 'Пример переписки для проверки оформления.' });
  await workspace.store.append(chat, { role: 'assistant', text: 'Это тест интерфейса. Запрос к модели не отправлялся.\n\n**Проверено:** сохранение чата и оформление сообщения.\n\n```luau\nlocal name = "GPT Studio"\n```' });
  await js('refresh()');
  assert.equal(await js("document.querySelectorAll('.message').length"), 2);
  await screenshot('gpt-studio-chat');
  // Real renderer IPC + persistent history; summaries below are explicit test fixtures, no inference.
  workspace.emit({type:'codex.event',chatId:id,event:{type:'reasoning.updated',item:{id:'summary-smoke',type:'reasoning',text:'Проверяю размеры 3D-превью и читаемость обводки.',status:'inProgress'}}});
  await waitFor("document.querySelectorAll('.reasoning-live').length===1");
  assert.equal(await js("document.querySelector('.reasoning-live details').open"),true);
  workspace.emit({type:'codex.event',chatId:id,event:{type:'reasoning.updated',item:{id:'summary-smoke',type:'reasoning',text:'Проверяю размеры 3D-превью и читаемость обводки. Затем проверю узкий экран.',status:'inProgress'}}});
  await waitFor("document.querySelector('.reasoning-live').textContent.includes('узкий экран')");
  assert.equal(await js("document.querySelectorAll('.reasoning-live').length"),1);
  await screenshot('gpt-studio-work-summary');
  await js("document.querySelector('.reasoning-live details').open=false");
  workspace.emit({type:'codex.event',chatId:id,event:{type:'reasoning.updated',item:{id:'summary-smoke',type:'reasoning',text:'Проверка компоновки.',status:'inProgress'}}});
  await waitFor("liveSummaries.get(state.current.id)?.get('summary-smoke')?.text==='Проверка компоновки.'");
  assert.equal(await js("document.querySelector('.reasoning-live details').open"),false);
  const summaryEvent={type:'item.completed',item:{id:'summary-smoke',type:'reasoning',text:'Проверены размеры превью и читаемость обводки. Это тестовый текст интерфейса.',status:'completed'}};
  await workspace.recordEvent(chat,summaryEvent);workspace.emit({type:'codex.event',chatId:id,event:summaryEvent});
  await waitFor("!document.querySelector('.reasoning-live') && document.querySelectorAll('.action-group').length===1");
  await js("document.querySelector('.action-group > details').open=true;new Promise(r=>setTimeout(r,30))");
  assert.equal(await js("document.querySelectorAll('.reasoning-item').length"),1);
  await js("document.querySelector('.reasoning-item details').open=true;new Promise(r=>setTimeout(r,30))");
  assert.ok(await js("document.querySelector('.reasoning-body').textContent.includes('тестовый текст')"));
  const summarySaved=await fs.readFile(path.join(workspace.data,'chats',id+'.json'),'utf8');assert.ok(JSON.parse(summarySaved).messages.some(m=>m.role==='reasoning'&&m.sourceId==='summary-smoke'));
  assert.equal(await js("(() => { const node = document.createElement('div'); markdown('<img src=x onerror=alert(1)>', node); return node.querySelector('img') === null; })()"), true);
  const planFolder=path.join(workspace.data,'plan-card-smoke');
  const planFixture={brief:'Two-level working plan',style:'Timber pavilion',entry:'arrival',zones:[
    {id:'arrival',name:'Arrival',purpose:'Entry',landmark:'Canopy',center:[0,0,-20],size:[40,20,40],assets:[]},
    {id:'court',name:'Court',purpose:'Garden exit',landmark:'Court',center:[0,0,20],size:[40,20,40],assets:[]}
  ],connections:[{from:'arrival',to:'court',kind:'underpass',width:6,headroom:7,waypoints:[[0,0,-20],[0,0,20]]}],structures:[{id:'gallery',zone_id:'arrival',name:'Gallery deck',kind:'bridge',center:[0,10,0],size:[30,2,8]}]};
  const existingPlan=await environmentPlan(workspace.data,{},planFolder);
  await environmentPlan(workspace.data,{action:existingPlan.status==='no_plan'?'create':'revise',...planFixture},planFolder);
  const drawing=await environmentDrawing(workspace.data,{},planFolder);
  await workspace.recordEvent(chat,{type:'item.completed',item:{type:'mcp_tool_call',server:'studio_assets',tool:'environment_plan',result:{content:[{type:'text',text:JSON.stringify(drawing.report)}]}}});
  await workspace.recordEvent(chat,{type:'item.completed',item:{type:'mcp_tool_call',server:'studio_assets',tool:'asset_preview',result:{content:[{type:'text',text:JSON.stringify({content:[{type:'image',mimeType:'image/png',data:'A'.repeat(40000)}]})}]}}});
  assert.ok(!(await js(`invoke('chat-get',{id:${JSON.stringify(id)}})`)).messages.at(-1).detail.includes('A'.repeat(128)));
  await js('refresh()');
  assert.equal(await js("document.querySelectorAll('.plan-card').length"),1);
  await waitFor("document.querySelector('.plan-thumbnail img')?.naturalWidth===1280");
  await js("document.querySelector('.plan-thumbnail').click()");
  await waitFor("document.getElementById('plan-preview').open && document.getElementById('plan-image').naturalWidth===1280");
  assert.ok(await js("(() => {const r=document.getElementById('plan-image').getBoundingClientRect();return r.bottom<=innerHeight && r.top>=0;})()"));
  await screenshot('gpt-studio-working-plan');
  await js("document.querySelector('[data-close=\"plan-preview\"]').click()");
  // Exercise the same image handoff as a finished MCP export, including the full-size preview.
  const {project}=await import('./thumb-project.js');
  const gfxDir=path.join(workspace.data,'workspaces',id);
  for(const args of [{layers:[{id:'sky',type:'rect',gradient:['#233448','#78acd0']},{id:'label',type:'text',text:'GFX',size:300}]},{action:'export'}]){
    const result=await project(workspace.data,gfxDir,args);
    await workspace.recordEvent(chat,{type:'item.completed',item:{type:'mcp_tool_call',server:'studio_assets',tool:'thumbnail_edit',arguments:args,result}});
  }
  await js('refresh()');
  await waitFor("document.querySelector('.gfx-card img')?.naturalWidth===960");
  assert.equal(await js("document.querySelectorAll('.gfx-card').length"),1);
  assert.equal(await js("document.querySelectorAll('.gfx-card footer button').length"),2);
  await screenshot('gfx-in-chat');
  await js("document.querySelector('.gfx-zoom').click()");
  await waitFor("$('plan-preview').open && $('plan-image').naturalWidth===1920");
  await js("$('plan-preview').close()");
  await js('openSettings()');
  assert.equal(await js("document.getElementById('settings').open"), true);
  await screenshot('gpt-studio-settings');
  await js("document.getElementById('render-settings').open=true; document.getElementById('render-preset').value='vivid'; document.getElementById('render-preset').onchange()");
  assert.equal(await js("document.getElementById('render-gloss').checked"), true);
  await js("document.getElementById('render-sparkles').checked=false; document.getElementById('render-sparkles').onchange()");
  assert.equal(workspace.settings.renderStyle.sparkles, false);
  await js("document.getElementById('render-settings').scrollIntoView({block:'start'})");
  await screenshot('gpt-studio-render-settings');
  const stoppedRu='Задача остановлена. Уже применённые изменения в Studio сохранены. Если был запущен playtest, остановите его в Studio.';
  const stoppedEn='Task stopped. Changes already applied in Studio are preserved. If a playtest was started, stop it in Studio.';
  await workspace.store.append(chat,{role:'error',text:stoppedRu}); // Existing untagged history.
  await workspace.store.append(chat,{role:'error',text:stoppedEn,messageKey:'taskStoppedNotice'});
  await js('refresh()');
  await js("document.getElementById('language').value = 'en'; document.getElementById('language').onchange()");
  assert.equal(await js('document.documentElement.lang'), 'en');
  assert.equal(await js("document.getElementById('language').value"), 'en');
  assert.equal(await js("document.getElementById('settings-save').textContent"), 'Done');
  assert.equal(await js("activityLabel({text:'Визуальная проверка'})"),'Visual review');
  assert.deepEqual(await js("Array.from(document.querySelectorAll('.message.error .message-body'),n=>n.textContent)"),[stoppedEn,stoppedEn]);
  assert.equal(await js(`systemMessageText({role:'user',text:${JSON.stringify(stoppedRu)}})`),stoppedRu);
  await screenshot('gpt-studio-english');
  await new Promise(resolve => { window.webContents.once('did-finish-load', resolve); window.webContents.reload(); });
  assert.equal((await js('window.appReady')).ready, true);
  assert.equal(await js("$('setup').open"), false);
  assert.equal(await js("modelDisplayName('gpt-6.3-astra')"),'GPT-6.3-Astra');
  if (selectedModel === 'gpt-6.3-astra') assert.match(await js("document.getElementById('model-label').textContent"), /^GPT-6\.3-Astra · /);
  assert.equal(await js("document.getElementById('render-preset').value"), 'vivid');
  assert.equal(await js("document.getElementById('render-sparkles').checked"), false);
  assert.equal(await js("document.querySelector('[data-i18n=renderSettings]').textContent"), 'Blender renders');
  assert.equal(await js('document.documentElement.lang'), 'en');
  assert.equal(await js("document.getElementById('language').value"), 'en');
  assert.equal(await js("document.querySelector('#settings h2').textContent"), 'Settings');
  await waitFor("document.querySelector('.plan-thumbnail img')?.naturalWidth===1280");
  assert.equal(await js("document.querySelector('.plan-card > strong').textContent"),'Working plan');
  assert.deepEqual(await js("Array.from(document.querySelectorAll('.message.error .message-body'),n=>n.textContent)"),[stoppedEn,stoppedEn]);
  await js('openSettings()');
  await js("document.getElementById('language').value = 'ru'; document.getElementById('language').onchange()");
  assert.equal(await js('document.documentElement.lang'), 'ru');
  assert.equal(await js("document.querySelector('#settings h2').textContent"), 'Настройки');
  assert.equal(await js("document.querySelector('.plan-card > strong').textContent"),'Рабочий план');
  assert.deepEqual(await js("Array.from(document.querySelectorAll('.message.error .message-body'),n=>n.textContent)"),[stoppedRu,stoppedRu]);
  await screenshot('gpt-studio-russian');
  await js("savePreferences({theme:'light', animations:false})");
  assert.equal(await js('document.documentElement.dataset.theme'), 'light');
  assert.equal(await js("document.getElementById('theme').value"), 'light');
  assert.equal(await js("document.documentElement.classList.contains('no-motion')"), true);
  await screenshot('gpt-studio-light');
  await js("document.getElementById('settings').close(); savePreferences({theme:'dark',language:'ru',animations:true})");
  const pending = await workspace.createChat(); pending.titleSource = 'pending';
  await workspace.recordEvent(pending, { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify({ title: 'Тест названия', response: 'Проверка обработки ответа; запрос к модели не отправлялся.' }) } });
  await js(`openChat(${JSON.stringify(pending.id)}).then(refresh)`);
  assert.equal(await js("document.getElementById('chat-title').textContent"), 'Тест названия');
  assert.equal(await js("document.querySelector('.message-body').textContent"), 'Проверка обработки ответа; запрос к модели не отправлялся.');
  await js("document.getElementById('chat-menu').click(); document.getElementById('delete-chat').click()");
  assert.equal(await js("document.getElementById('delete-confirm').open"), true);
  await js("document.querySelector('[data-close=\"delete-confirm\"]').click()");
  assert.equal(workspace.store.get(pending.id).title, 'Тест названия');
  await js("document.getElementById('delete-chat').click(); deleteCurrentMenuChat()");
  assert.throws(() => workspace.store.get(pending.id));
  assert.equal(workspace.store.get(id).title, 'Проверка интерфейса');
  const persisted = JSON.parse(await fs.readFile(path.join(workspace.data, 'settings.json'), 'utf8'));
  assert.equal(persisted.model, selectedModel); assert.equal(persisted.language, 'ru');
  const cli = await findCodex();
  assert.ok(cli, 'Codex CLI missing');
  const version = await capture(cli.file, [...cli.prefix, '--version']);
  // A plugin can appear in discovery without a transport in the user config.
  // Exercise the packaged CLI parser with that same shape.
  const disabledPlugin = 'gpt_studio_smoke_plugin';
  const disabledHttp = 'gpt_studio_smoke_http';
  const config = buildConfigArgs({ assets: workspace.assets, inheritedServers: [
    { name: disabledPlugin, transport: 'stdio' },
    { name: disabledHttp, transport: 'streamable_http' }
  ] });
  const scopedMcp = await capture(cli.file, [...cli.prefix, '-c', `mcp_servers.${disabledHttp}.url="https://example.invalid/mcp"`, ...config, 'mcp', 'list', '--json']);
  assert.equal(scopedMcp.code, 0, scopedMcp.stderr);
  const entries = JSON.parse(scopedMcp.stdout);
  assert.equal(entries.find(entry => entry.name === disabledPlugin)?.enabled, false);
  assert.equal(entries.find(entry => entry.name === disabledHttp)?.enabled, false);
  assert.equal(entries.find(entry => entry.name === 'studio_assets')?.enabled, true);
  assert.equal(version.code, 0, version.stderr);
  assert.match(version.stdout, /codex-cli/);
  const client = new McpClient(process.execPath, [workspace.assets], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', STUDIO_CODEX_DATA: workspace.data } });
  let blender;
  try {
    await client.connect();
    const tools = await client.request('tools/list');
    assert.ok(tools.tools.some(t => t.name === 'blender_build'));
    assert.ok(tools.tools.some(t => t.name === 'thumbnail_blender'));
    assert.ok(tools.tools.every(tool => !tool.name.startsWith('short_')), 'Short video tools must be absent');
    for (const name of ['motion_audit_code','r6_motion_code']) assert.ok(tools.tools.some(t => t.name === name), 'Missing ' + name);
    const motionAudit = await client.request('tools/call', {name:'motion_audit_code',arguments:{actors:[{path:'Workspace.Actor'}]}});
    assert.equal(JSON.parse(motionAudit.content[0].text).status, 'recipe_only');
    const animationCraft=await client.request('tools/call',{name:'animation_reference',arguments:{role:'locomotion',style:'snappy'}});
    assert.ok(!animationCraft.isError);assert.equal(JSON.parse(animationCraft.content[0].text).role,'locomotion');
    const animationSchema=tools.tools.find(t=>t.name==='blender_animate').inputSchema.properties;
    assert.ok(animationSchema.contacts);assert.ok(animationSchema.review_frames);
    const mapPlan=await client.request('tools/call',{name:'environment_plan',arguments:{}});
    assert.ok(!mapPlan.isError);assert.ok(['no_plan','plan_records'].includes(JSON.parse(mapPlan.content[0].text).status));
    const placement=await client.request('tools/call',{name:'placement_audit_code',arguments:{root:'Workspace',routes:[{name:'Smoke route',points:[[0,0,0],[8,0,0]]}]}});
    assert.ok(!placement.isError);assert.equal(JSON.parse(placement.content[0].text).status,'recipe_only');
    assert.ok(tools.tools.some(t=>t.name==='vfx_flame_reference'));
    for (const name of ['svg_icon','blender_render_icon','blender_animate','toolbox_mesh_import_code','asset_preview','design_reference','gui_audit_code','vfx_reference','lighting_audit_code','development_reference','text_literal','texture_generate','texture_build','texture_upload','texture_preview','vfx_player_install','vfx_capture']) assert.ok(tools.tools.some(t=>t.name===name),`Missing ${name}`);
    const effects=await client.request('tools/call',{name:'vfx_reference',arguments:{effect:'parry',quality:'low'}});const effect=JSON.parse(effects.content[0].text);assert.equal(effect.effect,'parry');assert.equal(effect.budget.light,false);assert.ok(effect.code.includes('function VFX.BindTrail'));
    const styles=await client.request('tools/call',{name:'design_reference',arguments:{}});assert.equal(JSON.parse(styles.content[0].text).styles.length,13);
    const direction=await client.request('tools/call',{name:'design_reference',arguments:{style:'soft_gradient'}});const reference=JSON.parse(direction.content[0].text);assert.equal(reference.profile.id,'soft_gradient');assert.ok(reference.components.includes('UIGradient'));assert.ok(reference.screenRecipes.shop);
    const spatialResult=await client.request('tools/call',{name:'design_reference',arguments:{style:'editorial',spatial:true}});const spatialDesign=JSON.parse(spatialResult.content[0].text);assert.equal(spatialDesign.profile.id,'editorial');assert.ok(spatialDesign.spatial.viewportModule.includes('function UI3D.Mount'));assert.ok(spatialDesign.spatial.tradeState.invalidation);assert.ok(!reference.spatial);
    // A small explicit fixture checks reference transport, not the look of a generated menu.
    const uiReferenceFolder=path.join(workspace.data,'design-references');await fs.mkdir(uiReferenceFolder,{recursive:true});
    const uiReferenceFixture=await fs.readFile(path.join(workspace.root,'assets','gpt-studio.png'));await fs.writeFile(path.join(uiReferenceFolder,'cyber-exchange.png'),uiReferenceFixture);
    const cyberResult=await client.request('tools/call',{name:'design_reference',arguments:{style:'cyber_gradient',spatial:true}});const cyber=JSON.parse(cyberResult.content[0].text);assert.equal(cyber.profile.id,'cyber_gradient');assert.ok(cyber.components.includes('function scope:TransferSlots'));assert.equal(cyberResult.content[1].type,'image');assert.equal(cyberResult.content[1].data,uiReferenceFixture.toString('base64'));
    const audit=await client.request('tools/call',{name:'gui_audit_code',arguments:{root:'StarterGui'}});assert.equal(JSON.parse(audit.content[0].text).status,'recipe_only');
    const lightAudit=await client.request('tools/call',{name:'lighting_audit_code',arguments:{radius:80,max_sources:12}});const lightRecipe=JSON.parse(lightAudit.content[0].text);assert.equal(lightRecipe.status,'recipe_only');assert.ok(lightRecipe.code.includes('illuminationMeasured=false'));
    assert.ok((await fs.readFile(workspace.lightingPromptFile,'utf8')).includes('# Lighting direction and verification'));
    const handbook=await client.request('tools/call',{name:'development_reference',arguments:{}});assert.equal(JSON.parse(handbook.content[0].text).lessons,24);
    const buildingCases=await client.request('tools/call',{name:'building_reference',arguments:{}});assert.ok(!buildingCases.isError);assert.equal(JSON.parse(buildingCases.content[0].text).cases.length,6);
    const towerCase=await client.request('tools/call',{name:'building_reference',arguments:{query:'Средневековая башня с мешами'}});const towerMatches=JSON.parse(towerCase.content[0].text).matches;assert.equal(towerMatches[0].id,'medieval/tower-matmir');assert.ok(towerMatches.every(c=>!c.id.startsWith('industrial/')));
    const privateReferenceMissing=await client.request('tools/call',{name:'building_reference',arguments:{case_id:'realism/lighting-ice-guy',image:'result'}});
    assert.equal(JSON.parse(privateReferenceMissing.content[0].text).image_status,'not_installed');
    // Use the app icon to verify optional image transport.
    const buildingPreviewDir=path.join(workspace.data,'references','images');await fs.mkdir(buildingPreviewDir,{recursive:true});
    const buildingPreviewFixture=await fs.readFile(path.join(workspace.root,'assets','gpt-studio.png'));await fs.writeFile(path.join(buildingPreviewDir,'lighting-bloom-review.png'),buildingPreviewFixture);
    const privateReference=await client.request('tools/call',{name:'building_reference',arguments:{case_id:'realism/lighting-ice-guy',image:'result'}});assert.equal(JSON.parse(privateReference.content[0].text).image_status,'provided');assert.equal(privateReference.content[1].data,buildingPreviewFixture.toString('base64'));
    const vfxKnowledge=await client.request('tools/call',{name:'development_reference',arguments:{query:'парирование vfx искры'}});assert.equal(JSON.parse(vfxKnowledge.content[0].text).matches[0].topic,'vfx');
    const layoutKnowledge=await client.request('tools/call',{name:'development_reference',arguments:{lesson:'ui/layout-and-input'}});assert.ok(!layoutKnowledge.isError);assert.equal(JSON.parse(layoutKnowledge.content[0].text).lesson.id,'gui/responsive');
    assert.ok(tools.tools.find(t=>t.name==='development_reference').inputSchema.properties.lesson.enum.includes('gui/responsive'));
    const unicode=await client.request('tools/call',{name:'text_literal',arguments:{text:'ВХОД 🌳'}});const literal=JSON.parse(unicode.content[0].text);assert.equal(literal.status,'expression_only');assert.match(literal.expression,/^[\x00-\x7f]*$/);
    const vector=await client.request('tools/call',{name:'svg_icon',arguments:{name:'Smoke vector',svg:'<svg viewBox="0 0 32 32"><path d="M4 16 16 4 28 16 16 28Z" fill="#5ac8fa"/></svg>',sizes:[64,128]}});
    assert.ok(!vector.isError,JSON.stringify(vector));const vectorAsset=JSON.parse(vector.content[0].text);
    const preview=await client.request('tools/call',{name:'asset_preview',arguments:{job_id:vectorAsset.job_id}});assert.equal(preview.content[0].type,'image');assert.ok(Buffer.from(preview.content[0].data,'base64').length>100);
    const meshRecipe=await client.request('tools/call',{name:'toolbox_mesh_import_code',arguments:{asset_id:'1234'}});assert.equal(JSON.parse(meshRecipe.content[0].text).status,'recipe_only');
    const info = await client.request('tools/call', { name: 'blender_info', arguments: {} });
    assert.ok(!info.isError, JSON.stringify(info));
    blender = JSON.parse(info.content[0].text).installed;
    if(blender){
      const generated=await client.request('tools/call',{name:'texture_generate',arguments:{kind:'flame',name:'SmokeFlame',size:64}},60000);
      assert.ok(!generated.isError,JSON.stringify(generated));const texture=JSON.parse(generated.content[0].text);
      assert.equal(texture.files[0].edgeAlphaMax,0);
      const image=await client.request('tools/call',{name:'asset_preview',arguments:{job_id:texture.job_id}});assert.equal(image.content[0].type,'image');
      const animation=await client.request('tools/call',{name:'texture_build',arguments:{name:'SmokeFlipbook',size:64,python:"def frame(size,t):\n x,y=gpt_texture.tex_coords(size)\n return np.clip((.15+t*.35)-np.hypot(x,y),0,1)*3\ngpt_texture.draw_flipbook('SmokeLoop',frame,grid=4,loop=True,padding=4)"}},60000);
      assert.ok(!animation.isError,JSON.stringify(animation));const flipbook=JSON.parse(animation.content[0].text).files[0];assert.equal(flipbook.width,1024);assert.equal(flipbook.flipbook.frames.length,16);assert.equal(flipbook.edgeAlphaMax,0);
    }
  } finally { client.close(); }
  assert.equal(await fs.readFile(workspace.designFile,'utf8').then(x=>x.includes('WASD')),true);
  await js('openSettings()');
  assert.equal(await js("document.getElementById('design-enabled').checked"),true);
  assert.equal(await js("document.querySelector('[data-i18n=uiDesign]').textContent"),'Дизайн GUI');
  assert.equal(await js("document.getElementById('gui-style').options.length"),await js('state.styles.length + 1'));
  await js("document.getElementById('gui-style').value='playful_sim';document.getElementById('gui-style').onchange()");assert.equal(workspace.settings.guiStyle,'playful_sim');
  assert.equal(await js("document.getElementById('gui-style').selectedOptions[0].textContent"),'Поп / симулятор');
  await js("savePreferences({language:'en'})");assert.equal(await js("document.getElementById('gui-style').selectedOptions[0].textContent"),'Playful simulator');
  await js("savePreferences({language:'ru'})");
  await js("document.getElementById('gui-style').scrollIntoView({block:'center'})");
  await screenshot('gpt-studio-design-styles');
  await js("document.getElementById('design-enabled').checked=false;document.getElementById('design-enabled').onchange()");
  assert.equal(workspace.settings.uiDesignEnabled,false);
  assert.equal(await js("document.getElementById('gui-style').disabled"),true);
  await js("savePreferences({uiDesignEnabled:true,guiStyle:'auto'})");await js("document.getElementById('settings').close()");
  // Exercise a real animated GLB in the packaged renderer, with no Studio or model calls.
  const assetId='00000000-0000-4000-8000-000000000001',assetFolder=path.join(workspace.data,'assets',assetId);await fs.mkdir(assetFolder,{recursive:true});
  const numbers=new Float32Array([-1,0,0,1,0,0,0,2,0,0,1,0,0,0,1,0,0]);
  const bytes=Buffer.from(numbers.buffer);
  const manifest={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0},material:0}]}],materials:[{doubleSided:true,pbrMetallicRoughness:{baseColorFactor:[.12,.64,1,1],metallicFactor:0,roughnessFactor:.6}}],buffers:[{byteLength:bytes.length}],bufferViews:[{buffer:0,byteOffset:0,byteLength:36},{buffer:0,byteOffset:36,byteLength:8},{buffer:0,byteOffset:44,byteLength:24}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[-1,0,0],max:[1,2,0]},{bufferView:1,componentType:5126,count:2,type:'SCALAR',min:[0],max:[1]},{bufferView:2,componentType:5126,count:2,type:'VEC3'}],animations:[{name:'Motion check',samplers:[{input:1,output:2,interpolation:'LINEAR'}],channels:[{sampler:0,target:{node:0,path:'translation'}}]}]};
  let json=JSON.stringify(manifest);json+=' '.repeat((4-Buffer.byteLength(json)%4)%4);const jsonBytes=Buffer.from(json);
  const header=Buffer.alloc(20);header.writeUInt32LE(0x46546c67);header.writeUInt32LE(2,4);header.writeUInt32LE(28+jsonBytes.length+bytes.length,8);header.writeUInt32LE(jsonBytes.length,12);header.writeUInt32LE(0x4e4f534a,16);
  const binHeader=Buffer.alloc(8);binHeader.writeUInt32LE(bytes.length);binHeader.writeUInt32LE(0x004e4942,4);
  const fixture=process.env.GPT_STUDIO_ART_FIXTURE ? await fs.readFile(process.env.GPT_STUDIO_ART_FIXTURE) : Buffer.concat([header,jsonBytes,binHeader,bytes]);
  await fs.writeFile(path.join(assetFolder,'model.glb'),fixture);await fs.writeFile(path.join(assetFolder,'asset.json'),JSON.stringify({kind:'animation',label:'Проверка анимации'}));
  window.showInactive(); // Animation frames require a visible compositor surface.
  await js(`openAssetViewer({id:${JSON.stringify(assetId)},name:'Проверка анимации'})`);
  assert.ok(await js('assetViewer?.clips.length')>0,await js("document.getElementById('viewer-error').textContent"));
  assert.equal(await js("document.querySelector('#viewer-canvas canvas')!==null"),true);
  const before=await js("document.getElementById('viewer-clock').textContent");
  await js("document.getElementById('viewer-play').click()");
  for(let i=0;i<150 && await js("document.getElementById('viewer-clock').textContent")===before;i++)await new Promise(r=>setTimeout(r,20));
  await js("document.getElementById('viewer-play').click()");
  assert.notEqual(await js("document.getElementById('viewer-clock').textContent"),before);
  await js("document.getElementById('viewer-seek').value='0.5';document.getElementById('viewer-seek').oninput()");
  assert.equal(await js("Number(document.getElementById('viewer-seek').value)"),.5);
  await screenshot('gpt-studio-animation');
  assert.equal(await js("new Promise(resolve=>{document.getElementById('viewer').addEventListener('close',()=>resolve(assetViewer===null),{once:true});document.getElementById('viewer').close();})"),true);
  await assert.rejects(()=>workspace.assetModel('../settings'));
  if (process.platform === 'win32') {
    const clickCaption = action => js(`document.querySelector('[data-window="${action}"]').click()`);
    const waitWindow = async predicate => {
      for (let i=0; i<100 && !predicate(); i++) await new Promise(resolve=>setTimeout(resolve,30));
      assert.ok(predicate(), String(predicate));
    };
    assert.equal(await js("document.getElementById('window-controls').hidden"), false);
    window.setOpacity(0);
    window.showInactive();
    await clickCaption('toggle');
    await waitWindow(()=>window.isMaximized());
    await waitFor("document.querySelector('[data-window=toggle]').classList.contains('restore')");
    await clickCaption('toggle');
    await waitWindow(()=>!window.isMaximized());
    await clickCaption('minimize');
    await waitWindow(()=>window.isMinimized());
    window.restore();
    await waitWindow(()=>!window.isMinimized());
    await js("setTimeout(()=>document.querySelector('[data-window=close]').click(),50); true");
    await waitWindow(()=>window.isDestroyed());
    console.log('Window controls passed');
  }
  return { renderer: true, darkTheme: true, themeSwitching: true, languages: true, languageAfterReload: true, clipboardImage: true, clipboardFile: true, clipboardText: true, attachmentSend: true, liveCorrection: true, scopedMcpPermissions: true, nativeSchemaRead: true, animationsPreference: true, chats: true, rename: true, delete: true, titleParsing: true, modelSelection: selectedModel, safeMarkdown: true, assetsMcp: true, svgRender: true, toolboxRecipe: true, lightingAudit: true, developmentKnowledge: true, buildingReference: true, unicodeTextLiteral: true, guiDesignPreference: true, animationPlayer: true, animationScrub: true, viewerDisposal: true, blenderInstalled: blender, codex: version.stdout.trim() };
}
