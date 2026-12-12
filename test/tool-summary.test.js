import test from 'node:test';
import assert from 'node:assert/strict';
import {compactToolText} from '../src/tool-summary.js';
import {summarizeEvent,Workspace} from '../src/workspace.js';
test('Serialized image/audio tool results retain metadata without binary history payloads',()=>{
 const encoded='A'.repeat(300000),value=JSON.stringify({content:[{type:'text',text:'actual preview metadata'},{type:'image',mimeType:'image/png',data:encoded},{type:'audio',mimeType:'audio/wav',data:encoded}]});
 const message=summarizeEvent({type:'item.completed',item:{type:'mcp_tool_call',server:'studio_assets',tool:'asset_preview',result:{content:[{type:'text',text:value}]}}});
 assert.ok(!message.detail.includes('A'.repeat(128)));assert.ok(message.detail.includes('actual preview metadata'));assert.ok(message.detail.includes('image/png'));assert.ok(message.detail.length<500);
 assert.equal(compactToolText('normal texture path and useful diagnostics'),'normal texture path and useful diagnostics');
});
test('Old truncated inline previews are cleaned for display without mutating stored history',()=>{
 const original='{"content":[{"type":"image","data":"'+'A'.repeat(15000),message={role:'tool',detail:original};
 const app=new Workspace({data:'.data/tests/unused-summary'});app.store.chats.set('test',{id:'test',messages:[message,{role:'user',text:'keep my text'}]});
 const shown=app.chatForDisplay('test');assert.ok(shown.messages[0].detail.length<150);assert.equal(app.store.get('test').messages[0].detail,original);assert.equal(shown.messages[1].text,'keep my text');
 assert.ok(!compactToolText('data:image/png;base64,'+'A'.repeat(1000)).includes('A'.repeat(128)));
});
