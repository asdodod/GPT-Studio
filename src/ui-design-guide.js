import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA } from './runtime.js';

export async function designGuideImage(style,data=DATA){
 if(style!=='cyber_gradient')return null;
 // Optional, user-supplied reference on this installation. Never substitute a generated mockup.
 const file=path.join(data,'design-references','cyber-exchange.png');
 const stat=await fs.stat(file).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
 if(!stat)return null;
 if(!stat.isFile()||stat.size>12*1024*1024)throw new Error('Invalid UI reference image');
 const png=await fs.readFile(file);
 if(!png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw new Error('UI reference must be a PNG');
 return png;
}
export async function materializeDesignGuide(cwd,style,data=DATA){
 const png=await designGuideImage(style,data);if(!png)return null;
 const root=await fs.realpath(cwd),base=path.join(root,'design-reference');await fs.mkdir(base,{recursive:true});
 const real=await fs.realpath(base),relative=path.relative(root,real);
 if(!relative||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw new Error('Design reference is outside the workspace');
 const folder=await fs.mkdtemp(path.join(real,'cyber-')),file=path.join(folder,'source-reference.png');
 await fs.writeFile(file,png,{flag:'wx'});
 return {path:file,style,description:'User-supplied source-video screenshot for this cyber art direction only. Distinguish actual game UI from video captions/editor chrome. Study density, technical type, restrained surfaces and scene integration. The participant/offer-slot composition applies to trade, not settings, avatar editing or every menu. It is NOT the current Studio result and is not game inventory. Do not copy logos, sample names or the whole image; implement native components and original/actual 3D content. A single frame does not verify animation.'};
}
