import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import readline from 'node:readline';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import {startCodexSession} from './codex-session.js';
import {ClaudeClient} from './claude-session.js';
import {capture,killTree} from './process.js';
import {withoutProviderKeys} from './providers.js';

export async function findOpenCode(){
  const exe=process.platform==='win32'?'opencode.exe':'opencode';
  const dirs=[path.join(os.homedir(),'.opencode','bin'),path.join(os.homedir(),'.local','bin'),
    ...(process.env.PATH||'').split(path.delimiter).filter(Boolean),
    ...['opencode-windows-x64','opencode-windows-x64-baseline'].map(n=>path.join(process.env.APPDATA||'','npm','node_modules','opencode-ai','node_modules',n,'bin'))];
  const files=[process.env.GPT_STUDIO_OPENCODE_BIN,path.join(process.env.APPDATA||'','gpt-studio','engines',exe),...dirs.map(d=>path.join(d.replaceAll('"',''),exe))];
  for(const file of files)if(file&&path.isAbsolute(file)&&(await fs.stat(file).catch(()=>null))?.isFile())return {file,prefix:[]};
  return null;
}
export function parseOpenCodeModels(stdout){
  const names=stdout.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').split(/\r?\n/).map(v=>v.trim())
    .filter(v=>/^[\w.-]+\/[\w./:-]{1,200}$/.test(v));
  return [...new Set(names)];
}

export async function listOpenCodeModels(cli,refresh=false,run=capture){
  if(!cli)return [];
  const args=[...cli.prefix,'models'];
  if(refresh)args.push('--refresh');
  const result=await run(cli.file,args,{cwd:os.homedir(),env:{...withoutProviderKeys(process.env),NO_COLOR:'1',OPENCODE_DISABLE_AUTOUPDATE:'1'},timeout:refresh?18000:12000,limit:4*1024*1024});
  if(result.code!==0)throw Error('OPENCODE_CATALOG_FAILED');
  return parseOpenCodeModels(result.stdout);
}
export function startOpenCodeSession(options,onEvent,onClose){
  return startCodexSession(options,onEvent,onClose,{discoverMcp:async()=>[],createClient:(cli,_,hooks)=>new OpenCodeClient(cli,options,hooks)});
}
const freeLimit=/\bfree usage limit reached\b/i;
// OpenCode can keep retrying a refused stream without producing a JSON event.
// Ignore failures of auxiliary title/summary requests on the same process.
export function openCodeQuotaLine(line){
  return /\blevel=ERROR\b/.test(line)&&/message="stream error"/.test(line)&&
    /\bsmall=false\b/.test(line)&&!/\bagent=(title|summary)\b/.test(line)&&
    /\bAI_APICallError:\s*Free usage limit reached\b/i.test(line);
}
export class OpenCodeClient extends ClaudeClient {
  async request(method,params){
    if(method==='thread/start'||method==='thread/resume'){
      this.threadId=params.threadId||randomUUID();
      this.session=params.threadId;
      this.instructions=path.join(this.options.cwd,'.gpt-studio-instructions.md');
      await fs.writeFile(this.instructions,params.developerInstructions,'utf8');
      return {thread:{id:this.threadId}};
    }
    if(method==='turn/start'||method==='turn/steer'){
      if(this.closed)throw Error('TASK_STOPPED');
      if(method==='turn/steer'){
        if(!this.child||params.expectedTurnId!==this.turnId)throw Error('TURN_NOT_ACTIVE');
        this.queued.push(params.input);return {};
      }
      this.turnId=randomUUID();this.run(params.input);return {turn:{id:this.turnId}};
    }
    return super.request(method,params);
  }
  run(input){
    const {cwd,env,model,studio,assets}=this.options;
    const mcp={studio_assets:{type:'local',command:[process.execPath,assets],environment:{ELECTRON_RUN_AS_NODE:'1',STUDIO_CODEX_WORKSPACE:cwd,STUDIO_CODEX_DATA:env.STUDIO_CODEX_DATA},timeout:360000}};
    if(studio)mcp.Roblox_Studio={type:'local',command:[studio],timeout:180000};
    const config={share:'disabled',instructions:[this.instructions],mcp,permission:{'*':'deny','studio_assets_*':'allow','Roblox_Studio_*':'allow',Roblox_Studio_generate_mesh:'deny',Roblox_Studio_generate_procedural_model:'deny',Roblox_Studio_subagent:'deny'}};
    const args=[...this.cli.prefix,'run','--format','json','--print-logs','--log-level','ERROR'];
    if(model)args.push('--model',model);
    if(this.session)args.push('--session',this.session);
    for(const i of input)if(i.type==='localImage')args.push('--file',i.path);
    const child=spawn(this.cli.file,args,{cwd,windowsHide:true,detached:process.platform!=='win32',
      env:{...withoutProviderKeys(env),OPENCODE_CONFIG_CONTENT:JSON.stringify(config),OPENCODE_DISABLE_AUTOUPDATE:'1',NO_COLOR:'1'},stdio:['pipe','pipe','pipe']});
    this.child=child;
    let answer='',error='',stderr='',refused=false;
    const rejectQuota=()=>{
      if(refused||this.closed||this.interrupted||this.child!==child)return;
      refused=true;
      this.child=null;
      killTree(child);
      this.emit('turn/completed',{turn:{id:this.turnId,status:'failed',error:{message:'OPENCODE_FREE_LIMIT'}}});
    };
    const lines=readline.createInterface({input:child.stdout,crlfDelay:Infinity});
    lines.on('line',line=>{
      if(refused||this.closed||this.interrupted)return;
      let msg;try{msg=JSON.parse(line)}catch{return}
      if(!this.session&&/^ses_[a-z\d_-]+$/i.test(msg.sessionID)){
        this.session=msg.sessionID;
        this.emit('thread/persisted',{session:this.session});
      }
      const part=msg.part||{};
      if(msg.type==='text')answer+=part.text+'\n';
      if(msg.type==='error'){
        error=msg.error?.data?.message||msg.error?.message||'OpenCode error';
        if(freeLimit.test(error))return rejectQuota();
      }
      if(msg.type==='tool_use'){
        const name=/^(Roblox_Studio|studio_assets)_(.+)$/i.exec(part.tool);
        if(!name)return;
        const s=part.state||{},failed=s.status==='error';
        this.emit('item/completed',{item:{id:part.callID||randomUUID(),type:'mcpToolCall',server:name[1].toLowerCase()==='studio_assets'?'studio_assets':'Roblox_Studio',tool:name[2],arguments:s.input,status:failed?'failed':'completed',result:{isError:failed,content:[{type:'text',text:String(s.output||s.error||'')}]}}});
      }
    });
    child.on('error',e=>{error=e.message});
    const diagnostics=readline.createInterface({input:child.stderr,crlfDelay:Infinity});
    diagnostics.on('line',line=>{
      if(openCodeQuotaLine(line))return rejectQuota();
      // Diagnostic logs can include session metadata. Do not put those in chat.
      if(!/\blevel=\w+\b/.test(line))stderr=(stderr+line+'\n').slice(-1000);
    });
    child.on('close',code=>{
      lines.close();diagnostics.close();
      if(refused||this.closed)return;
      this.child=null;
      const status=this.interrupted?'interrupted':code===0&&!error&&answer.trim()?'completed':'failed';
      if(status==='completed'){
        if(this.queued.length&&this.session)return this.run(this.queued.shift());
        const title=input.find(i=>i.type==='text')?.text?.split('\n')[0]?.slice(0,70)||'OpenCode';
        this.emit('item/completed',{item:{id:randomUUID(),type:'agentMessage',phase:'final_answer',text:JSON.stringify({title,response:answer.trim()})}});
      }
      const message=String(error||stderr||'OpenCode returned no response').replace(/(?:Bearer\s+|sk-)[\w.-]+/gi,'[redacted]').slice(0,1000);
      this.emit('turn/completed',{turn:{id:this.turnId,status,...(status==='failed'?{error:{message}}:{})}});
    });
    child.stdin.on('error',()=>{});
    child.stdin.end(input.filter(i=>i.type==='text').map(i=>i.text).join('\n'));
  }
}
