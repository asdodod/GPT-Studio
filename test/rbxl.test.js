import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import { analyze, floats } from '../tools/analyze-rbxl.mjs';

test('RBXL float decoding matches the documented negative-float representation',()=>{
 // 1.0 -> 7f 00 00 00; -0.15625 -> 7c 40 00 01, interleaved by byte column.
 assert.deepEqual(floats(Buffer.from([0x7f,0x7c,0,0x40,0,0,0,1]),2),[1,-.15625]);
 assert.throws(()=>floats(Buffer.alloc(7),2));
});
test('Binary analysis reads compressed INST/PROP without interpreting source',async()=>{
 function str(value){const b=Buffer.from(value),len=Buffer.alloc(4);len.writeUInt32LE(b.length);return Buffer.concat([len,b]);}
 function chunk(tag,data){const packed=zstdCompressSync(data),head=Buffer.alloc(16);head.write(tag);head.writeUInt32LE(packed.length,4);head.writeUInt32LE(data.length,8);return Buffer.concat([head,packed]);}
 const header=Buffer.alloc(32);Buffer.from('3c726f626c6f782189ff0d0a1a0a','hex').copy(header);header.writeUInt32LE(1,16);header.writeUInt32LE(2,20);
 const inst=Buffer.concat([Buffer.alloc(4),str('Part'),Buffer.from([0,2,0,0,0]),Buffer.alloc(8)]);
 const material=Buffer.concat([Buffer.alloc(4),str('Material'),Buffer.from([0x12,0,0,0,0,1,1,0,32])]);
 const source=Buffer.concat([Buffer.alloc(4),str('Source'),Buffer.from([1]),str('not code to execute'),str('no code is interpreted')]);
 await fs.mkdir('.data/tests',{recursive:true});const folder=await fs.mkdtemp(path.resolve('.data/tests/rbxl-')),file=path.join(folder,'fixture.rbxl');
 const bytes=Buffer.concat([header,chunk('INST',inst),chunk('PROP',material),chunk('PROP',source)]);await fs.writeFile(file,bytes);
 const result=await analyze(file);assert.equal(result.instances,2);assert.deepEqual(result.materialEnums,{'256':1,'288':1});assert.equal(result.scriptsSkipped,2);assert.ok(!JSON.stringify(result).includes('no code is interpreted'));
 const malformed=Buffer.from(bytes);malformed.writeUInt32LE(0x7fffffff,40);await fs.writeFile(file,malformed);await assert.rejects(()=>analyze(file),/budget/);
});
