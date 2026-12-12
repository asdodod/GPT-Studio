// Validate actual Unicode round trip on an unparented TextLabel. No map edits.
import assert from 'node:assert/strict';
import { findStudioMcp } from '../src/runtime.js';
import { McpClient } from '../src/mcp-client.js';
import { textLiteral } from '../src/text-literal.js';
const client=new McpClient(await findStudioMcp());
try {
 await client.connect();
 const list=await client.request('tools/call',{name:'list_roblox_studios',arguments:{}});
 const studios=JSON.parse(list.content.find(item=>item.type==='text').text).studios;
 assert.equal(studios.length,1,'Choose one Studio explicitly when multiple are open');
 const studio_id=studios[0].id;
 const state=await client.request('tools/call',{name:'get_studio_state',arguments:{studio_id}});
 assert.match(JSON.stringify(state),/Available DataModels: Edit/,'Edit mode is required; never changes play state');
 const text='АРБОРЕТУМ / ВХОД 🌳\nКавычки: "тест"';
 const code=`local label=Instance.new("TextLabel");local ok,result=pcall(function()label.Text=${textLiteral({text}).expression};return {text=label.Text,unparented=label.Parent==nil,codepoints=utf8.len(label.Text)}end);label:Destroy();assert(ok,result);return game:GetService("HttpService"):JSONEncode(result)`;
 assert.match(code,/^[\x00-\x7f]*$/);
 const result=await client.request('tools/call',{name:'execute_luau',arguments:{studio_id,datamodel_type:'Edit',code}},30000);
 assert.ok(!result.isError,JSON.stringify(result));
 const report=JSON.parse(result.content.find(item=>item.type==='text').text);
 assert.equal(report.text,text);assert.equal(report.unparented,true);assert.equal(report.codepoints,Array.from(text).length);
 console.log('UNICODE_NATIVE_ROUNDTRIP_PASSED: Cyrillic, emoji, quotes and newline; no scene edits');
}finally{client.close();}
