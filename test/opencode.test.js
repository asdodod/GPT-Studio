import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import {startOpenCodeSession,openCodeQuotaLine} from '../src/opencode-session.js';

const limit='level=ERROR message="stream error" small=false agent=build mode=primary error.error="AI_APICallError: Free usage limit reached. Details"';

test('only the primary OpenCode stream can end a task on a free quota diagnostic',()=>{
  assert.equal(openCodeQuotaLine(limit),true);
  for(const line of [limit.replace('small=false','small=true'),limit.replace('build','title'),
    limit.replace('Free usage limit reached','temporarily unavailable'),'Free usage limit reached']){
    assert.equal(openCodeQuotaLine(line),false);
  }
});

async function simulate(t,body){
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'studio-oc-'));
  const script=path.join(cwd,'cli.cjs'),responseSchema=path.join(cwd,'schema.json');
  await fs.writeFile(responseSchema,'{}');
  await fs.writeFile(script,`
    if(!process.argv.includes('--print-logs')||!process.argv.includes('ERROR'))process.exit(2);
    process.stdin.resume();
    ${body}
  `);
  const events=[],log=[];
  const {promise,resolve}=Promise.withResolvers();
  const session=startOpenCodeSession({cli:{file:process.execPath,prefix:[script]},provider:'opencode',
    cwd,env:process.env,model:'example/free',prompt:'test',responseSchema,assets:'unused',
    log:kind=>log.push(kind)},e=>events.push(e),resolve);
  t.after(async()=>{session.close();await fs.rm(cwd,{recursive:true,force:true,maxRetries:5})});
  return {result:await promise,events,log};
}

test('a split quota line completes the turn before CLI retry, without exposing diagnostic logs',{timeout:8000},async t=>{
  const {result,events,log}=await simulate(t,`
    process.stderr.write(${JSON.stringify(limit.slice(0,85))});
    setTimeout(()=>console.error(${JSON.stringify(limit.slice(85))}),15);
    setTimeout(()=>console.log('unexpected retry'),15000);
  `);
  assert.equal(result.code,1);
  assert.equal(result.messageKey,'OPENCODE_FREE_LIMIT');
  assert.deepEqual(log,['rate.limit']);
  assert.doesNotMatch(JSON.stringify({result,events}),/Details|unexpected retry/);
});

test('OpenCode JSON errors report quota even without a diagnostic line',async t=>{
  const {result}=await simulate(t,`console.log(JSON.stringify({type:'error',error:{data:{message:'Free usage limit reached.'}}}))`);
  assert.equal(result.messageKey,'OPENCODE_FREE_LIMIT');
});

test('a rejected auxiliary title leaves the main OpenCode answer intact',async t=>{
  const {result,events}=await simulate(t,`
    console.error(${JSON.stringify(limit.replace('small=false agent=build','small=true agent=title'))});
    console.log(JSON.stringify({sessionID:'ses_example',type:'text',part:{text:'OK'}}));
  `);
  assert.equal(result.code,0);
  assert.ok(events.some(e=>e.thread_id==='ses_example'));
  assert.equal(JSON.parse(events.find(e=>e.item?.type==='agent_message').item.text).response,'OK');
});
