import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// Only allow fixed event names and counters. Never serialize errors or request objects.
const events = new Set(['start','studio.ready','studio.unavailable','studio.loop','http','retry','success','failed','stopped','handshake','rate.limit']);
let queue = Promise.resolve();
export function taskLog(data, provider) {
  const task = randomUUID();
  const file = path.join(data, 'logs', 'studio.jsonl');
  return (event, fields = {}) => {
    if (!events.has(event)) return;
    const row = { time:new Date().toISOString(), task, event, provider:['openrouter','codex','opencode'].includes(provider) ? provider : 'other' };
    for (const k of ['status','attempt','delayMs','ms','count']) if (Number.isSafeInteger(fields[k])) row[k]=fields[k];
    queue = queue.then(async () => {
      await fs.mkdir(path.dirname(file),{recursive:true});
      if ((await fs.stat(file).catch(()=>null))?.size >= 1024*1024) await fs.rename(file,file+'.1');
      await fs.appendFile(file,JSON.stringify(row)+'\n');
    }).catch(()=>{});
    return queue;
  };
}
