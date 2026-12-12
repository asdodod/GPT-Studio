// Read-only native inspection; never changes Lighting, camera, play state or scene.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { findStudioMcp } from '../src/runtime.js';
import { McpClient } from '../src/mcp-client.js';
import { lightingAuditCode } from '../src/lighting-audit.js';
const client = new McpClient(await findStudioMcp());
try {
 await client.connect();
 const list = await client.request('tools/call', { name: 'list_roblox_studios', arguments: {} });
 const studios = JSON.parse(list.content.find(c => c.type === 'text').text).studios;
 assert.equal(studios.length, 1, 'Choose one Studio explicitly when multiple are open');
 const studio_id = studios[0].id;
 const state = await client.request('tools/call', { name: 'get_studio_state', arguments: { studio_id } });
 assert.match(JSON.stringify(state), /Available DataModels: Edit/, 'An Edit DataModel is required; this check never changes play state');
 const result = await client.request('tools/call', { name: 'execute_luau', arguments: { studio_id, datamodel_type: 'Edit', code: lightingAuditCode({max_sources:12}) } }, 30000);
 assert.ok(!result.isError, JSON.stringify(result));
 const report = JSON.parse(result.content.find(c => c.type === 'text').text);
 assert.equal(report.illuminationMeasured, false);
 assert.equal(report.requiresVisualReview, true);
 assert.ok(Number.isInteger(report.totals.all));
 assert.ok(report.nearbySources.length <= 12);
 await fs.mkdir('.data/lighting-verification', {recursive:true});
 await fs.writeFile('.data/lighting-verification/report.json', JSON.stringify(report,null,2));
 console.log(JSON.stringify({nativeAudit:true,sceneEdited:false,totals:report.totals,effectCount:report.effects.length,cameraAvailable:report.cameraAvailable,visualQualityTested:false}));
 console.log('LIGHTING_NATIVE_CHECK_PASSED');
} finally {client.close();}
