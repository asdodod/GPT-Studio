import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const providers = { deepseek: 'https://api.deepseek.com', openrouter: 'https://openrouter.ai/api/v1' };
const maxBody = 128 * 1024 * 1024;
const wireName = name => name.length <= 64 ? name
  : name.slice(0, 43) + '_' + createHash('sha256').update(name).digest('hex').slice(0, 20);

export function mapResponsesRequest(body, provider, studioId) {
  const names = new Map();
  const tools = [];
  for (const tool of body.tools || []) {
    if (tool.type === 'namespace') {
      if (!tool.name.startsWith('mcp__')) continue;
      for (const method of tool.tools || []) {
        if (method.type !== 'function') continue;
        const name = wireName(tool.name + '__' + method.name);
        names.set(name, { name: method.name, namespace: tool.name });
        tools.push({ ...method, name });
      }
    } else if (tool.type === 'function' || (provider === 'deepseek' && tool.type === 'custom' && tool.name === 'apply_patch')) {
      const name = wireName(tool.name);
      if (name !== tool.name) names.set(name, { name: tool.name });
      tools.push(name === tool.name ? tool : { ...tool, name });
    }
  }
  const input = Array.isArray(body.input) ? body.input.map(item => {
    if (item.type !== 'function_call' || typeof item.name !== 'string') return item;
    const { namespace, ...rest } = item;
    return { ...rest, name: wireName(namespace ? namespace + '__' + item.name : item.name) };
  }) : body.input;
  const mapped={...body,tools,input};
  // Keep replayed calls paired with their original output. Only the list
  // operation in the next live catalog is redundant, never the history.
  const discovery='mcp__Roblox_Studio__list_roblox_studios';
  if(provider==='openrouter'&&typeof studioId==='string'&&/^[a-z\d_-]{1,100}$/i.test(studioId)&&
      (!body.tool_choice||body.tool_choice==='auto'||body.tool_choice==='required')&&
      tools.some(t=>t.name===discovery)&&tools.some(t=>t.name.startsWith('mcp__Roblox_Studio__')&&t.name!==discovery)){
    mapped.tools=tools.filter(t=>t.name!==discovery);
    mapped.instructions=[body.instructions,
      'Studio discovery already succeeded in this turn. The only open place was in Edit mode with studio_id="'+studioId+'". If this is the intended place, reuse that ID for the next relevant Studio operation. Follow the latest correction, use existing inspection results and avoid repeating the plan. If the requested place is different, ask before acting.'].filter(Boolean).join('\n');
  }
  return {body:mapped,names};
}

function restoreEvent(event, names) {
  function restore(item) {
    const found = item?.type === 'function_call' && names.get(item.name);
    return found ? { ...item, ...found } : item;
  }
  if (event.item) event.item = restore(event.item);
  if (event.response?.output) event.response.output = event.response.output.map(restore);
  if (event.output) event.output = event.output.map(restore);
  return event;
}

async function forwardEvents(stream, response, names) {
  const decoder = new TextDecoder();
  let pending = '';
  for await (const chunk of stream) {
    pending += decoder.decode(chunk, { stream: true });
    let boundary;
    while ((boundary = /\r?\n\r?\n/.exec(pending))) {
      const block = pending.slice(0, boundary.index);
      pending = pending.slice(boundary.index + boundary[0].length);
      const lines = block.split(/\r?\n/);
      const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
      if (!data || data === '[DONE]') response.write(block + '\n\n');
      else {
        const event = restoreEvent(JSON.parse(data), names);
        const header = lines.filter(line => !line.startsWith('data:')).join('\n');
        response.write((header ? header + '\n' : '') + 'data: ' + JSON.stringify(event) + '\n\n');
      }
    }
    if (pending.length > maxBody) throw new Error('Provider event exceeds the size limit.');
  }
  if (pending) response.write(pending + decoder.decode());
  response.end();
}

export async function startResponsesBridge(provider, key, { fetcher = fetch, wait = sleep, log = () => {}, getStudio = () => undefined } = {}) {
  const upstream = providers[provider];
  let limited = false;
  const token = randomBytes(32).toString('hex');
  const server = createServer(async (request, response) => {
    const abort = new AbortController();
    response.on('close', () => abort.abort());
    try {
      const bearer = request.headers.authorization;
      if (bearer !== 'Bearer ' + token) { response.writeHead(401).end(); return; }
      const relative = new URL(request.url, 'http://127.0.0.1');
      const inference = request.method === 'POST' && relative.pathname === '/responses';
      const catalog = request.method === 'GET' && relative.pathname === '/models';
      if (!inference && !catalog) { response.writeHead(404).end(); return; }
      let mapped;
      if (inference) {
        const chunks = [];
        let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > maxBody) throw new Error('Request exceeds the size limit.');
          chunks.push(chunk);
        }
        mapped = mapResponsesRequest(JSON.parse(Buffer.concat(chunks)), provider, getStudio());
      }
      const send = () => fetcher(upstream + relative.pathname + relative.search, {
        method: request.method,
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: request.headers.accept || 'application/json' },
        body: mapped ? JSON.stringify(mapped.body) : undefined,
        signal: abort.signal,
        redirect: 'error'
      });
      let remote;
      for (let attempt=1; ; attempt++) {
        const started = Date.now();
        remote = await send();
        log('http', {status:remote.status, attempt, ms:Date.now()-started});
        if (!inference || provider !== 'openrouter') break;
        limited = remote.status === 429;
        if (!limited || attempt >= 3) break;
        const header = remote.headers.get('retry-after');
        const requested = header == null ? NaN : /^\d+(\.\d+)?$/.test(header)
          ? Number(header)*1000 : Date.parse(header)-Date.now();
        const delayMs = Math.max(1000, Number.isFinite(requested) ? Math.ceil(requested) : 5000*attempt);
        if (delayMs > 30000) break;
        await remote.body?.cancel();
        log('retry',{attempt,delayMs});
        await wait(delayMs, undefined, {signal:abort.signal});
      }
      const type = remote.headers.get('content-type') || 'application/json';
      const headers = { 'content-type': type };
      const retryAfter = remote.headers.get('retry-after');
      if (retryAfter) headers['retry-after'] = retryAfter;
      if (!remote.ok) {
        const payload = await remote.json().catch(() => null);
        const detail = typeof payload?.error?.message === 'string' ? payload.error.message.slice(0, 700) : 'The selected provider rejected the request.';
        response.writeHead(remote.status, { ...headers, 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: detail, code: remote.status } }));
        return;
      }
      response.writeHead(remote.status, headers);
      if (mapped && type.includes('text/event-stream') && remote.body) await forwardEvents(remote.body, response, mapped.names);
      else if (mapped && remote.ok) response.end(JSON.stringify(restoreEvent(await remote.json(), mapped.names)));
      else response.end(await remote.text());
    } catch {
      if (!response.headersSent) response.writeHead(502, { 'content-type': 'application/json' });
      else { response.destroy(); return; }
      response.end(JSON.stringify({ error: { message: 'The connection to the selected provider failed.' } }));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    endpoint: 'http://127.0.0.1:' + server.address().port,
    token,
    get limited() { return limited; },
    close() { server.close(); server.closeAllConnections(); }
  };
}
