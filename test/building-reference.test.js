import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {buildingReference,buildingReferenceContext} from '../src/building-reference.js';
import {Workspace} from '../src/workspace.js';
async function folder(){await fs.mkdir('.data/tests',{recursive:true});return fs.mkdtemp(path.resolve('.data/tests/building-cases-'));}
test('Construction library distinguishes public references, technique notes and evidence',async()=>{
 const {report}=await buildingReference('.data/tests/unused');assert.equal(report.cases.length,6);assert.equal(report.source_groups,3);
 assert.ok(report.cases.every(c=>c.kind!=='map'));assert.ok(report.scope.includes('original geometry'));
 for(const entry of report.cases){const full=(await buildingReference('.', {case_id:entry.id})).report.case;assert.ok(full.apply.length>=3);assert.ok(full.limits.length>=2);assert.ok(full.source.evidence);assert.ok(!JSON.stringify(full).includes('rbxassetid://'));}
 const terrain=(await buildingReference('.',{case_id:'realism/landscape-holly'})).report.case;
 assert.ok(terrain.source.evidence.includes('placeholder'));assert.ok(terrain.limits.some(v=>v.includes('voxel')||v.includes('Terrain')));
 await assert.rejects(()=>buildingReference('.',{case_id:'__proto__'}));await assert.rejects(()=>buildingReference('.',{query:'x'.repeat(2001)}));
});
test('Style routing selects relevant examples without leaking SCP into terrain, medieval builds or GUI',()=>{
 const medieval=buildingReferenceContext('Сделай средневековую башню с мешами');assert.ok(medieval.includes('medieval/tower-matmir'));assert.ok(!medieval.includes('industrial/layered-interior'));assert.ok(!medieval.includes('industrial/reusable-assemblies'));
 const landscape=buildingReferenceContext('Нужен реалистичный terrain с растительностью');assert.ok(landscape.includes('realism/landscape-holly'));assert.ok(!landscape.includes('industrial/layered-interior'));
 const scp=buildingReferenceContext('SCP: свет в лаборатории');assert.ok(scp.includes('industrial/layered-interior'));assert.ok(!scp.includes('realism/lighting-ice-guy'));
 const leaves=buildingReferenceContext('Нужна листва для мультяшного леса');assert.ok(leaves.includes('foliage/textured-clusters'));assert.ok(!leaves.includes('industrial/layered-interior'));
 assert.equal(buildingReferenceContext('Сделай красивое меню со светом'),'');assert.equal(buildingReferenceContext('unrelated-xyz'), '');assert.ok(scp.length<6500);
});
test('Private reference PNG is explicit, bounded and optional; missing images are not visual evidence',async()=>{
 const data=await folder(),input={case_id:'realism/lighting-ice-guy',image:'result'};
 const missing=await buildingReference(data,input);assert.equal(missing.report.image_status,'not_installed');assert.ok(!missing.png);
 const dir=path.join(data,'references','images');await fs.mkdir(dir,{recursive:true});
 const file=path.join(dir,'lighting-bloom-review.png');await fs.writeFile(file,'not an image');await assert.rejects(()=>buildingReference(data,input),/not PNG/);
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64');
 await fs.writeFile(file,png);const result=await buildingReference(data,input);assert.deepEqual(result.png,png);assert.equal(result.report.image_status,'provided');
 await assert.rejects(()=>buildingReference(data,{...input,image:'../../settings.json'}));await assert.rejects(()=>buildingReference(data,{image:'result'}));
 await fs.truncate(file,8*1024*1024+1);await assert.rejects(()=>buildingReference(data,input),/too large/);
});
test('Private cache directory junction cannot expose a reference outside its configured location',async t=>{
 const data=await folder(),outside=await folder();await fs.mkdir(path.join(data,'references'));
 try{await fs.symlink(outside,path.join(data,'references','images'),process.platform==='win32'?'junction':'dir');}catch(e){if(['EPERM','EACCES'].includes(e.code)){t.skip('Directory link creation is unavailable');return;}throw e;}
 await assert.rejects(()=>buildingReference(data,{case_id:'realism/lighting-ice-guy',image:'result'}),/regular private directories/);
});
test('Fresh/resumed builder tasks retrieve case notes with optional prompts disabled, preserving model/settings',async()=>{
 const data=await folder(),runs=[];const app=new Workspace({data,resolveCodex:async()=>({file:'fake',prefix:[]}),resolveStudio:async()=>'fake',run:(options,_event,done)=>{runs.push(options);return{stop(){done({code:130});}};}});
 await app.init();await app.saveSettings({builderEnabled:false,uiDesignEnabled:false,model:'configured-model'});const chat=await app.createChat();
 for(const text of ['Сделай средневековую башню','Доработай эту башню']){await app.send(chat.id,text);const job=app.jobs.get(chat.id);app.stop(chat.id);await job.done;chat.threadId='resume-this-chat';}
 assert.ok(runs.every(r=>r.gameplayPrompt.includes('medieval/tower-matmir')&&r.model==='configured-model'));assert.equal(runs[1].threadId,'resume-this-chat');assert.ok(runs.every(r=>!r.gameplayPrompt.includes('industrial/layered-interior')));
});
