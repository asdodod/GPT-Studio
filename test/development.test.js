import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import fengari from 'fengari';
import { developmentReference, developmentContext, KNOWLEDGE_STATS } from '../src/development-reference.js';
import { textLiteral } from '../src/text-literal.js';
import { Workspace } from '../src/workspace.js';

test('GUI lesson aliases resolve explicitly and unknown IDs give valid recovery options',()=>{
 const result=developmentReference({lesson:'ui/layout-and-input'});
 assert.equal(result.lesson.id,'gui/responsive');assert.equal(result.requestedLesson,'ui/layout-and-input');assert.equal(result.resolvedLesson,'gui/responsive');
 assert.equal(developmentReference({topic:'ui'}).topic,'gui');
 assert.equal(developmentReference({lesson:'ui/unicode'}).lesson.id,'gui/unicode');
 assert.throws(()=>developmentReference({lesson:'ui/nonexistent'}),/gui\/responsive/);
 assert.throws(()=>developmentReference({topic:'unknown'}),/Available topics/);
});

test('Development handbook provides original scoped lessons and valid primary-source links',()=>{
 const catalog=developmentReference();assert.equal(KNOWLEDGE_STATS.lessons,24);assert.equal(catalog.topics.length,9);assert.equal(catalog.sources,19);
 const ids=[];
 for(const topic of catalog.topics){const index=developmentReference({topic:topic.id});for(const entry of index.lessons){
  ids.push(entry.id);const {lesson}=developmentReference({lesson:entry.id});
  assert.ok(lesson.method.length>=4 && lesson.checks.length>=3 && lesson.traps.length>=2);
  for(const source of lesson.sources){const url=new URL(source.url);assert.equal(url.protocol,'https:');assert.ok(['create.roblox.com','luau.org','docs.blender.org'].includes(url.hostname));}
 }}
 assert.equal(new Set(ids).size,24);
 const first=developmentReference({lesson:ids[0]});first.lesson.method[0]='mutated';assert.notEqual(developmentReference({lesson:ids[0]}).lesson.method[0],'mutated');
 for(const args of [{topic:'__proto__'},{lesson:'../../outside'},{query:'x'.repeat(2001)},{topic:'vfx',query:'particles'}])assert.throws(()=>developmentReference(args));
});

test('English and Russian queries select relevant working knowledge without dumping the whole library',()=>{
 const cases=[['парирование vfx искры','vfx'],['кракозябры на русской табличке','gui'],['деревья растения крона','meshes'],['lighting dark lamps','lighting'],['сервер урон эксплойт','gameplay']];
 for(const [query,topic]of cases){const result=developmentReference({query});assert.ok(result.matches.length>0&&result.matches.length<=4);assert.equal(result.matches[0].topic,topic,query);}
 const context=developmentContext('Нужны красивые vfx для парирования и искры');assert.ok(context.includes('workflow/craft-loop'));assert.ok(context.includes('vfx/timing-and-shape'));assert.ok(!context.includes('gameplay/persistence'));assert.ok(context.length<12000);
 assert.equal(developmentReference({query:'unrelated-xyz987'}).matches.length,0);
});

function evaluate(expression){const {lua,lauxlib,lualib,to_luastring,to_jsstring}=fengari;const state=lauxlib.luaL_newstate();lualib.luaL_openlibs(state);let status=lauxlib.luaL_loadstring(state,to_luastring('return '+expression));if(status===lua.LUA_OK)status=lua.lua_pcall(state,0,1,0);assert.equal(status,lua.LUA_OK,status?to_jsstring(lua.lua_tostring(state,-1)):'');const value=to_jsstring(lua.lua_tostring(state,-1));lua.lua_close(state);return value;}
test('ASCII Luau text expressions preserve Cyrillic, emoji, quotes, controls and long text exactly',()=>{
 for(const value of ['', 'АРБОРЕТУМ / ВХОД', 'Лист 🍃 — "тест"\\\nстрока\t2', 'Привет 🌳'.repeat(100)]){
  const result=textLiteral({text:value});assert.match(result.expression,/^[\x00-\x7f]*$/);assert.equal(evaluate(result.expression),value);assert.equal(result.status,'expression_only');
 }
 for(const text of [null,'x'.repeat(8193),'\ud800','\udfff'])assert.throws(()=>textLiteral({text}));
});

test('Selected working knowledge is injected on fresh and resumed tasks with optional art prompts disabled',async()=>{
 await fs.mkdir('.data/tests',{recursive:true});const data=await fs.mkdtemp(path.resolve('.data/tests/knowledge-'));const runs=[];
 const workspace=new Workspace({data,resolveCodex:async()=>({file:'fake',prefix:[]}),resolveStudio:async()=>'fake-studio',run:(options,_event,done)=>{runs.push(options);return{stop(){done({code:130});}};}});
 await workspace.init();await workspace.saveSettings({builderEnabled:false,uiDesignEnabled:false});const chat=await workspace.createChat();
 await workspace.send(chat.id,'Сделай vfx парирования с искрами');let job=workspace.jobs.get(chat.id);workspace.stop(chat.id);await job.done;
 assert.ok(runs[0].gameplayPrompt.includes('vfx/timing-and-shape'));assert.ok(runs[0].gameplayPrompt.includes('Task knowledge from the development handbook'));assert.equal(runs[0].visualReview,true);
 chat.threadId='existing-thread';await workspace.send(chat.id,'Доработай эффект');job=workspace.jobs.get(chat.id);workspace.stop(chat.id);await job.done;
 assert.equal(runs[1].threadId,'existing-thread');assert.ok(runs[1].gameplayPrompt.includes('vfx/timing-and-shape'));assert.equal(runs[1].builderPrompt,'');
});
