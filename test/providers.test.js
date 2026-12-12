import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ClaudeClient } from '../src/claude-session.js';
import { claudeAuthStatus, connectClaude } from '../src/claude-connection.js';
import { buildConfigArgs } from '../src/codex.js';
import { ProviderKeys, providerSelection, validateProviderSettings, withoutProviderKeys } from '../src/providers.js';
import { mapResponsesRequest, startResponsesBridge } from '../src/responses-bridge.js';
import { Workspace } from '../src/workspace.js';

test('Claude connects by installing the missing CLI, opening its login and checking final status', async () => {
  const cli = { file: 'claude.exe', prefix: [] };
  let installed = false, loggedIn = false;
  const steps = [];
  const commands = {
    cwd: 'runtime',
    resolve: async () => installed ? cli : null,
    install: async cwd => { assert.equal(cwd, 'runtime'); installed = true; steps.push('download'); },
    login: async (actual, cwd) => {
      assert.equal(actual, cli);
      assert.equal(cwd, 'runtime');
      loggedIn = true;
      steps.push('terminal');
      return { code: 0 };
    },
    status: async actual => { assert.equal(actual, cli); return { loggedIn }; },
    progress: step => steps.push(step)
  };
  await connectClaude(commands);
  assert.deepEqual(steps, ['installing', 'download', 'login', 'terminal']);
  await connectClaude(commands);
  assert.equal(steps.length, 4, 'an existing native login needs no new terminal or download');
  loggedIn = false;
  await assert.rejects(connectClaude({ ...commands, login: async () => ({ code: 0 }) }), /CLAUDE_LOGIN_INCOMPLETE/);
});

test('Claude status uses the exit code and only returns its readiness', async () => {
  const cli = { file: 'claude.exe', prefix: [] };
  const result = await claudeAuthStatus(cli, async (file, args) => {
    assert.equal(file, cli.file);
    assert.deepEqual(args, ['auth', 'status']);
    return { code: 0, stdout: JSON.stringify({ loggedIn: true, email: 'fixture@example.com' }) };
  });
  assert.deepEqual(result, { installed: true, loggedIn: true });
  assert.deepEqual(await claudeAuthStatus(cli, async () => ({ code: 1, stdout: '{"loggedIn":true}' })), { installed: true, loggedIn: false });
});

test('a native Claude login is enough to select an engine with no Codex account', async () => {
  const workspace = new Workspace({ activeProviders: ['codex', 'claude'] });
  const saved = [];
  workspace.saveSettings = async values => { workspace.settings = { ...workspace.settings, ...values }; saved.push(values); };
  await workspace.useOnlyConnectedEngine({ auth: { loggedIn: false }, providers: { claude: { loggedIn: true } } });
  assert.deepEqual(saved, [{ model: 'claude/sonnet', claudeAuthMethod: 'cli' }]);
  assert.equal(providerSelection(workspace.settings, {}).provider, 'claude');
  assert.equal(providerSelection(workspace.settings, { threadId: 'existing-codex' }).provider, 'codex');
  await workspace.useOnlyConnectedEngine({ auth: { loggedIn: true }, providers: { claude: { loggedIn: true } } });
  assert.equal(saved.length, 1);
});

test('the chat send path launches Claude without consulting Codex', async t => {
  const data = await fs.mkdtemp(path.join(os.tmpdir(), 'gpt-studio-claude-only-'));
  t.after(() => fs.rm(data, { recursive: true, force: true }));
  let resolveFinished;
  const finished = new Promise(resolve => { resolveFinished = resolve; });
  const workspace = new Workspace({
    data,
    activeProviders: ['claude'],
    resolveCodex: () => assert.fail('Claude chat must not look up Codex'),
    resolveClaude: async () => ({ file: 'fixture-claude.exe', prefix: [] }),
    resolveStudio: async () => 'fixture-roblox-mcp.exe',
    runClaude: (options, event, end) => {
      assert.equal(options.provider, 'claude');
      assert.equal(options.cli.file, 'fixture-claude.exe');
      assert.equal(options.model, 'sonnet');
      assert.equal(options.env.ANTHROPIC_API_KEY, undefined);
      queueMicrotask(() => {
        event({ type: 'item.completed', item: { type: 'agent_message', text: 'Connected' } });
        end({ code: 0 });
      });
      return {};
    },
    emit: event => { if (event.type === 'chat.finished') resolveFinished(); }
  });
  await workspace.init();
  await workspace.saveSettings({ model: 'claude/sonnet', claudeAuthMethod: 'cli' });
  const chat = await workspace.createChat();
  await workspace.send(chat.id, 'Inspect this project.');
  await finished;
  assert.equal(chat.providerSelection.provider, 'claude');
  assert.equal(chat.messages.at(-1).text, 'Connected');
});

test('disabled providers retain existing chat routes without running their models', async () => {
  const workspace = new Workspace({
    resolveClaude: () => assert.fail('The disabled provider must not start')
  });
  workspace.store.chats.set('claude-history', { id: 'claude-history', messages: [{ role: 'user', text: 'Earlier task' }], providerSelection: { id: 'claude/sonnet' } });
  await assert.rejects(workspace.send('claude-history', 'Continue'), /PROVIDER_DISABLED/);
  assert.equal(workspace.store.get('claude-history').messages.length, 1);
  await assert.rejects(workspace.saveSettings({ model: 'deepseek/deepseek-flash' }), /PROVIDER_DISABLED/);
});

test('Responses providers receive flat Studio tool definitions and matching replayed names', () => {
  const method = { type: 'function', name: 'inspect_instance', parameters: { type: 'object' } };
  const request = {
    tools: [
      { type: 'namespace', name: 'mcp__Roblox_Studio', tools: [method] },
      { type: 'namespace', name: 'multi_agent_v1', tools: [{ ...method, name: 'spawn' }] }
    ],
    input: [{ type: 'function_call', namespace: 'mcp__Roblox_Studio', name: method.name, call_id: 'fixture' }]
  };
  const mapped = mapResponsesRequest(request, 'deepseek');
  const fullName = 'mcp__Roblox_Studio__inspect_instance';
  assert.deepEqual(mapped.body.tools, [{ ...method, name: fullName }]);
  assert.deepEqual(mapped.names.get(fullName), { namespace: 'mcp__Roblox_Studio', name: method.name });
  assert.deepEqual(mapped.body.input, [{ type: 'function_call', name: fullName, call_id: 'fixture' }]);
});

test('OpenRouter can call 64-character aliases and Codex receives the original tool name', async t => {
  const namespace = 'mcp__studio_assets';
  const name = 'inspect_' + 'x'.repeat(48);
  const functionCall = { type: 'function_call', namespace, name, call_id: 'tool-1' };
  let mode = 'stream';
  const bridge = await startResponsesBridge('openrouter', 'fixture-key', {
    fetcher: async (url, init) => {
      if (mode === 'error') return Response.json({ error: { message: 'Invalid request', metadata: { raw: 'discard' } }, user_id: 'discard' }, { status: 400 });
      const body = JSON.parse(init.body);
      const alias = body.tools[0].name;
      assert.ok(alias.length <= 64);
      assert.equal(body.input[0].name, alias);
      assert.equal(body.input[0].namespace, undefined);
      return new Response('event: response.output_item.done\ndata: ' + JSON.stringify({ item: { ...functionCall, name: alias, namespace: undefined } }) + '\n\n', {
        headers: { 'content-type': 'text/event-stream' }
      });
    }
  });
  t.after(() => bridge.close());
  const request = () => fetch(bridge.endpoint + '/responses', {
    method: 'POST', headers: { Authorization: 'Bearer ' + bridge.token },
    body: JSON.stringify({ tools: [{ type: 'namespace', name: namespace, tools: [{ type: 'function', name }] }], input: [functionCall] })
  });
  const response = await request();
  assert.equal(response.status, 200);
  const event = JSON.parse((await response.text()).split('\n')[1].slice('data: '.length));
  assert.deepEqual(event.item, functionCall);
  mode = 'error';
  const error = await request();
  assert.equal(error.status, 400);
  assert.deepEqual(await error.json(), { error: { message: 'Invalid request', code: 400 } });
});

test('provider selection isolates existing chats and keeps the selected OpenRouter route', () => {
  const settings = { model: 'openrouter', openRouterModel: 'test/model', openRouterVision: true, effort: 'ultra' };
  assert.deepEqual(providerSelection(settings), { id: 'openrouter', provider: 'openrouter', model: 'test/model', vision: true, effort: undefined });
  assert.equal(providerSelection(settings, { threadId: 'existing-codex-thread' }).provider, 'codex');
  const chat = { providerSelection: { id: 'openrouter', model: 'other/model', vision: false } };
  assert.equal(providerSelection({ ...settings, model: 'gpt-6.1-sol' }, chat).model, 'other/model');
  assert.equal(providerSelection(settings, chat).vision, false);
  assert.equal(providerSelection({ ...settings, model: 'deepseek/deepseek-v4-pro' }).effort, 'high');
  assert.throws(() => validateProviderSettings({ openRouterModel: 'https://example.com/model' }));
  assert.throws(() => validateProviderSettings({ model: 'claude/arbitrary' }));
});

test('keys are stored through the encryption boundary and scoped to the selected provider', async t => {
  const data = await fs.mkdtemp(path.join(os.tmpdir(), 'gpt-studio-provider-test-'));
  t.after(() => fs.rm(data, { recursive: true, force: true }));
  const secure = {
    isEncryptionAvailable: () => true,
    encryptString: value => Buffer.from(value).reverse(),
    decryptString: bytes => Buffer.from(bytes).reverse().toString()
  };
  const keys = new ProviderKeys(data, secure);
  const key = 'fixture-api-key';
  await keys.save('deepseek', key);
  assert.equal((await keys.status('deepseek')).saved, true);
  assert.equal(await keys.get('deepseek'), key);
  assert.ok(!(await fs.readFile(keys.file('deepseek'), 'utf8')).includes(key));
  assert.deepEqual(withoutProviderKeys({ DeepSeek_API_KEY: key, OPENROUTER_API_KEY: 'unused', PATH: 'bin' }), { PATH: 'bin' });
  const config = buildConfigArgs({ provider: 'deepseek', providerCatalog: 'catalog.json', assets: 'assets.js' }).join(' ');
  assert.match(config, /https:\/\/api\.deepseek\.com/);
  assert.match(config, /env_key="DEEPSEEK_API_KEY"/);
  assert.ok(!config.includes(key));
  await keys.save('deepseek', '');
  assert.equal((await keys.status('deepseek')).saved, false);
  assert.throws(() => keys.file('constructor'));
  await assert.rejects(new ProviderKeys(data).save('deepseek', key), /storage is unavailable/);
});

test('Claude tool results keep the arguments, errors and structured image content needed by Studio reviews', () => {
  const events = [];
  const client = new ClaudeClient({}, {}, { onNotification: (method, params) => events.push({ method, ...params }) });
  const arguments_ = { studio_id: 'fixture', camera_position: [10, 5, 0] };
  client.toolEvents({ message: { content: [{ type: 'tool_use', id: 'call-a', name: 'mcp__Roblox_Studio__screen_capture', input: arguments_ }] } });
  const image = { type: 'image', source: { type: 'base64', data: 'AQID' } };
  client.toolEvents({ message: { content: [{ type: 'tool_result', tool_use_id: 'call-a', content: [image] }] } });
  assert.deepEqual(events.map(e => e.method), ['item/started', 'item/completed']);
  assert.deepEqual(events[1].item.arguments, arguments_);
  assert.deepEqual(events[1].item.result.content, [image]);
  assert.equal(events[1].item.status, 'completed');
});

test('OpenRouter retries only upstream 429 with Retry-After, retaining the exact tool history', async t => {
  const bodies=[], delays=[];
  const bridge=await startResponsesBridge('openrouter','test',{
    wait:async ms=>delays.push(ms),
    fetcher:async (_,opts)=>{
      bodies.push(opts.body);
      return bodies.length===1?Response.json({error:{message:'busy'}},{status:429,headers:{'Retry-After':'3'}}):Response.json({output:[]});
    }
  });
  t.after(()=>bridge.close());
  const r=await fetch(bridge.endpoint+'/responses',{method:'POST',headers:{Authorization:'Bearer '+bridge.token},body:JSON.stringify({input:[{type:'function_call_output',call_id:'r',output:'ok'}]})});
  assert.equal(r.status,200);
  assert.deepEqual(delays,[3000]);
  assert.equal(bodies[0],bodies[1]);
  assert.equal(bridge.limited,false);
});

test('OpenRouter limits retries and never shortens long Retry-After or retries a billing failure',async t=>{
  for(const [status,delay,count] of [[429,null,3],[429,'180',1],[402,null,1]]) {
    let calls=0;
    const b=await startResponsesBridge('openrouter','test',{wait:async()=>{},fetcher:async()=>{
      calls++;
      return Response.json({error:{message:'busy'}},{status,headers:delay?{'retry-after':delay}:{}});
    }});
    t.after(()=>b.close());
    const r=await fetch(b.endpoint+'/responses',{method:'POST',headers:{Authorization:'Bearer '+b.token},body:'{}'});
    assert.equal(r.status,status);
    assert.equal(calls,count);
    assert.equal(b.limited,status===429);
  }
});

test('Greeting skips broken Studio discovery and a subsequent edit still requires Studio',async t=>{
 const data=await fs.mkdtemp(path.join(os.tmpdir(),'gpt-greeting-'));
 t.after(()=>fs.rm(data,{recursive:true,force:true,maxRetries:5}));
 let probes=0;
 const w=new Workspace({data,resolveCodex:async()=>({file:'test',prefix:[]}),resolveStudio:async()=>{probes++;return null},run(o,event,end){
   assert.equal(o.studio,null);assert.equal(o.visualReview,false);end({code:0});return {};
 }});
 await w.init();
 const c=await w.createChat();
 await w.send(c.id,'привет!');
 await w.jobs.get(c.id)?.done;
 assert.equal(probes,0);
 await assert.rejects(w.send(c.id,'Build a map'),/MCP/);
 assert.equal(probes,1);
});

test('Diagnostic logs drop all user payloads and credentials',async t=>{
 const {taskLog}=await import('../src/task-log.js');
 const data=await fs.mkdtemp(path.join(os.tmpdir(),'gpt-diagnostics-'));
 t.after(()=>fs.rm(data,{recursive:true,force:true,maxRetries:5}));
 const log=taskLog(data,'openrouter');
 await log('http',{status:429,text:'PRIVATE',key:'PRIVATE',attempt:'PRIVATE'});
 const line=await fs.readFile(path.join(data,'logs','studio.jsonl'),'utf8');
 assert.ok(!line.includes('PRIVATE'));
 assert.equal(JSON.parse(line).status,429);
});
