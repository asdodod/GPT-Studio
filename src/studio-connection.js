import { setTimeout as delay } from 'node:timers/promises';

function studioList(result) {
  if (!result?.isError) {
    if (Array.isArray(result?.structuredContent?.studios)) return result.structuredContent.studios;
    for (const block of result?.content || []) {
      if (block.type !== 'text') continue;
      try {
        const studios = JSON.parse(block.text)?.studios;
        if (Array.isArray(studios)) return studios;
      } catch {}
    }
  }
  throw new Error('STUDIO_DISCOVERY_FAILED');
}

// Only an unambiguous, successful discovery can replace another lookup.
// Do not inject place names or tool output into provider instructions.
export function discoveredEditStudio(item) {
  if(item?.server!=='Roblox_Studio'||item.tool!=='list_roblox_studios'||
      item.error||item.status==='failed'||!item.result)return;
  let studios;
  try { studios=studioList(item.result); } catch { return; }
  if(studios.length!==1)return;
  const studio=studios[0];
  if(studio?.mode==='Edit'&&typeof studio.id==='string'&&/^[a-z\d_-]{1,100}$/i.test(studio.id))return studio.id;
}

export async function discoverStudioWindows(client, { wait = delay, studioId } = {}) {
  // A fresh MCP process can accept requests before it discovers open Studio windows.
  const pauses = [0, 400, 800, 1200, 1500, 1800];
  for (const pause of pauses) {
    if (pause) await wait(pause);
    const result = await client.request('tools/call', { name: 'list_roblox_studios', arguments: {} });
    const windows = studioList(result);
    if (studioId ? windows.some(s => s.id === studioId) : windows.length) return windows;
  }
  return [];
}

// Verify the catalog of the connection the model will actually use, not a
// separate successful probe. No inference or Studio scene commands here.
const REQUIRED=['get_studio_state','execute_luau','screen_capture'];
export async function ensureStudioTools(client,threadId,{cancelled=()=>false,wait=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 const check=()=>{if(cancelled())throw new Error('TASK_STOPPED');};
 const snapshot=async()=>{
  check();const r=await client.request('mcpServerStatus/list',{...(threadId?{threadId}:{}),serverName:'Roblox_Studio',detail:'toolsAndAuthOnly'});check();
  const server=r.data?.find(s=>s.name==='Roblox_Studio');
  const tools=Object.keys(server?.tools||{});
  return {tools,missing:REQUIRED.filter(name=>!tools.includes(name)),error:server?.toolsError};
 };
 let state=await snapshot();
 if(!state.missing.length)return {...state,reloaded:false};
 // Studio can appear after MCP's initial two-tool discovery. Refresh once,
 // then bound waiting; never start a model turn against a known partial catalog.
 check();await client.request('config/mcpServer/reload',null);check();
 for(let attempt=0;attempt<3;attempt++){
  state=await snapshot();if(!state.missing.length)return {...state,reloaded:true};
  if(attempt<2){await wait(350);check();}
 }
 throw Object.assign(new Error('STUDIO_CATALOG_INCOMPLETE'), {
  messageKey: 'STUDIO_CATALOG_INCOMPLETE',
  messageArgs: { tools: state.missing.join(', ') },
  diagnostic: typeof state.error === 'string' ? state.error : undefined
 });
}
