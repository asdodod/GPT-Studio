// Real native screenshots only. No model invocation, edits, or play-state changes.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { findStudioMcp } from '../src/runtime.js';
import { StudioVision, visualReviewInput } from '../src/studio-vision.js';
const cwd=path.resolve('.data/vision-verification');await fs.mkdir(cwd,{recursive:true});
const vision=new StudioVision({studio:await findStudioMcp(),cwd});
try{
 const before=await vision.capture('before'),after=await vision.capture('after',before.studioId);
 const input=visualReviewInput({before,after,pass:1,task:'Read-only capture validation. Do not modify the scene.'});
 assert.equal(input.filter(item=>item.type==='localImage').length,2);
 for(const frame of [before,after])assert.ok((await fs.stat(frame.path)).size>1000);
 await fs.writeFile(path.join(cwd,'frames.json'),JSON.stringify({before,after,inputTypes:input.map(item=>item.type)},null,2));
 console.log(JSON.stringify({nativeScreenshots:true,baseline:before.path,result:after.path,sameStudio:before.studioId===after.studioId,comparableCamera:before.comparable&&after.comparable,sceneEdited:false,modelInvoked:false}));
}finally{vision.close();}
