import {McpClient} from './mcp-client.js';
const text=r=>(r.content||[]).filter(x=>x.type==='text').map(x=>x.text).join('\n');
// Only successful "Game Started" calls observed in this session create ownership.
export function observePlaytestOwner(owners,item){
 if(item.type!=='mcp_tool_call'||item.server!=='Roblox_Studio'||item.tool!=='start_stop_play'||item.error||item.result?.isError||typeof item.arguments?.studio_id!=='string')return;
 if(item.arguments.is_start===false&&/^Game Stopped[.!]?$/i.test(text(item.result||{}).trim()))owners.delete(item.arguments.studio_id);
 else if(item.arguments.is_start===true&&/^Game Started[.!]?$/i.test(text(item.result||{}).trim()))owners.add(item.arguments.studio_id);
}
export async function stopOwnedPlaytests(studio,ids,{createClient=exe=>new McpClient(exe)}={}){
 if(!studio||!ids.length)return [];
 const client=createClient(studio),results=[];
 try{
  await client.connect();
  const listed=await client.request('tools/call',{name:'list_roblox_studios',arguments:{}},10000);
  if(listed.isError)throw new Error(text(listed));
  const connected=JSON.parse(text(listed)).studios||[];
  for(const id of ids){
   if(!connected.some(s=>s.id===id)){results.push({studioId:id,status:'unavailable',error:'The Studio that owned this test is no longer connected; no other Studio was stopped.'});continue;}
   try{
    const state=await client.request('tools/call',{name:'get_studio_state',arguments:{studio_id:id}},10000);
    if(state.isError)throw new Error(text(state));
    if(!/Current Studio Mode:\s*Play\b/.test(text(state))){results.push({studioId:id,status:'already_stopped'});continue;}
    const stopped=await client.request('tools/call',{name:'start_stop_play',arguments:{studio_id:id,is_start:false}},15000);
    if(stopped.isError)throw new Error(text(stopped));
    const after=await client.request('tools/call',{name:'get_studio_state',arguments:{studio_id:id}},10000);
    if(after.isError||!/Current Studio Mode:\s*Edit\b/.test(text(after)))throw new Error('Stop was requested, but Edit mode was not confirmed');
    results.push({studioId:id,status:'stopped'});
   }catch(error){results.push({studioId:id,status:'failed',error:error.message.slice(0,700)});}
  }
 }catch(error){for(const id of ids)results.push({studioId:id,status:'failed',error:error.message.slice(0,700)});}
 finally{client.close();}
 return results;
}
