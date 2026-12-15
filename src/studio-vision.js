import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { McpClient } from './mcp-client.js';
import { isUiDesignTask } from './design-system.js';
import { gameFocus } from './game-review.js';
import { discoverStudioWindows } from './studio-connection.js';

export function needsVisualReview(text = '', hasImage = false) {
 const focus=gameFocus(text);
 if(focus.full||focus.model||focus.realism)return true;
 return hasImage || isUiDesignTask(text) || /\b(map|scene|environment|lighting|light|vfx|gui|hud|menu|model|mesh|animation|foliage|build|design|stairs?|doors?|windows?|furniture|roof|terrain|texture|material)\b|карт[аыуе]|сцен|свет|освещ|атмосфер|построй|интерьер|экстерьер|дизайн|интерфейс|меню|эффект|меш|модел|дерев|растен|анимац|геометр|лестниц|ступен|двер|окон|окно|крыш|мебел|стул|стол|текстур|материал|ландшафт/i.test(text);
}
export function isEnvironmentReferenceRequest(text = '') {
 return /\b(?:map|environment|island|level design|world)\b|карт[аыуе]|остров|ландшафт|окружени|постройк/i.test(text) &&
  /\b(?:reference|style|inspired by)\b|референс|образец|вот так|стил/i.test(text) && !isUiDesignTask(text);
}

export const environmentReferenceBrief = 'Compare the attached map reference and the actual result at a comparable player height and facing. Identify the reference’s spatial hierarchy, ground transitions and silhouette, surface relief/material language, density and grouping near the player, and palette/light roles. Compare those cues in the result. A style adjective, RGB match, or new landmark by itself is insufficient. Use an original layout and assets. Find and fix the largest mismatch in one representative playable arrival or junction. Inspect the repaired player-height view before propagating its kit. Preserve the required gameplay routes and capacity.';
const textOf = result => (result.content || []).filter(item=>item.type==='text').map(item=>item.text).join('\n');
const inside = (root,file) => { const rel=path.relative(root,file);return rel!==''&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel); };
const validPose=value=>value&&['camera_position','look_at_position'].every(key=>Array.isArray(value[key])&&value[key].length===3&&value[key].every(Number.isFinite));
const samePose=(a,b)=>validPose(a)&&validPose(b)&&['camera_position','look_at_position'].every(key=>a[key].every((value,i)=>Math.abs(value-b[key][i])<.001));

export class StudioVision {
 constructor({studio,cwd,createClient=file=>new McpClient(file)}) { this.file=studio;this.cwd=cwd;this.createClient=createClient;this.sequence=0; }
 async capture(stage,preferredStudio,preferredPose) {
  if(this.closed)throw new Error('Visual capture cancelled');
  if(!this.client){this.client=this.createClient(this.file);try{await this.client.connect();}catch(error){this.client.close();this.client=null;throw error;}}
  const studios=await discoverStudioWindows(this.client,{studioId:preferredStudio});
  const selected=preferredStudio?studios.find(studio=>studio.id===preferredStudio):studios.length===1?studios[0]:null;
  if(!selected)throw new Error(studios.length>1?'Select the intended Studio through its tools before automatic capture':'The intended Studio is not connected');
  const studio_id=selected.id;
  const state=await this.client.request('tools/call',{name:'get_studio_state',arguments:{studio_id}});
  if(state.isError||!textOf(state).includes('Available DataModels: Edit'))throw new Error('Automatic capture needs the Edit DataModel; play state was not changed');
  let pose=validPose(preferredPose)?preferredPose:undefined;
  if(!pose){
   const result=await this.client.request('tools/call',{name:'execute_luau',arguments:{studio_id,datamodel_type:'Edit',code:'local c=workspace.CurrentCamera;if not c then return "null" end;local p=c.CFrame.Position;local t=p+c.CFrame.LookVector*50;return game:GetService("HttpService"):JSONEncode({camera_position={p.X,p.Y,p.Z},look_at_position={t.X,t.Y,t.Z}})'}});
   if(!result.isError){try{const value=JSON.parse(textOf(result));if(validPose(value))pose=value;}catch{}}
  }
  const result=await this.client.request('tools/call',{name:'screen_capture',arguments:{studio_id,capture_id:'GPTStudioVision_'+randomUUID(),...(pose || {})}},30000);
  if(result.isError)throw new Error(textOf(result).slice(0,1000));
  const frame=(result.content || []).find(item=>item.type==='image'&&['image/png','image/jpeg'].includes(item.mimeType));
  if(!frame||typeof frame.data!=='string'||frame.data.length>17*1024*1024)throw new Error('Studio did not return a bounded PNG/JPEG frame');
  const bytes=Buffer.from(frame.data,'base64');
  const png=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const jpg=bytes[0]===255&&bytes[1]===216;
  if(bytes.length>12*1024*1024||!((frame.mimeType==='image/png'&&png)||(frame.mimeType==='image/jpeg'&&jpg)))throw new Error('Invalid Studio screenshot');
  if(this.closed)throw new Error('Visual capture cancelled');
  if(!this.folder){
   const root=await fs.realpath(this.cwd),base=path.join(root,'visual-review');
   await fs.mkdir(base,{recursive:true});const realBase=await fs.realpath(base);
   if(!inside(root,realBase))throw new Error('Visual output is outside the chat workspace');
   this.folder=path.join(realBase,randomUUID());await fs.mkdir(this.folder);
  }
  const file=path.join(this.folder,String(++this.sequence)+'-'+(stage==='before'?'before':'after')+(png?'.png':'.jpg'));
  await fs.writeFile(file,bytes,{flag:'wx'});
  const shot={path:file,studioId:studio_id,stage,comparable:stage==='before'?!!pose:this.baseline?.studioId===studio_id&&samePose(this.baseline.pose,pose),takenAt:new Date().toISOString()};
  if(stage==='before'||!this.baseline||this.baseline.studioId!==studio_id)this.baseline={...shot,pose};
  return shot;
 }
 close(){this.closed=true;this.client?.close();}
}

export function visualReviewInput({before,after,pass,task,designReference,environmentReferences=[]}) {
 const comparison=before&&before.studioId===after.studioId&&before.path!==after.path;
 const ui=!!designReference||isUiDesignTask(task);
 const motion=!ui&&/\banimat(?:e|ion|ing|ions)?\b|\bposing\b|\brig\b|\bwalk cycle\b|анимац|позинг|походк|движени[ея].*(персонаж|риг)|поз[ауые].*(персонаж|риг)/i.test(task);
 const inspection=ui
  ? 'UI ART REVIEW: inspect the actual requested screen, not the surrounding map. If it is absent, obtain a visible GUI capture through available Studio tools in an authorized mode; otherwise report appearance as unverified. Check the screen’s actual task: trade offers, avatar editing, settings rows, inventory selection, shop or gameplay HUD need different composition. Evaluate the chosen art direction across shape, type hierarchy, surface construction, icon/art treatment, density and motion; a palette swap is insufficient. Flat minimal, pixel, cozy, toy, fantasy, editorial, anime and cyber are not one gradient card template. Identify up to three concrete visible defects, not an invented score. Check safe margins/close control, useful alignment, readable type, meaningful emphasis, intentional material/edges and actual item silhouette scale where relevant. A rejected previous output is not an approved identity. Correct the largest discrepancy. Static frames cannot prove smooth motion; inspect relevant interactions only when runtime testing is authorized, and check cancellation/cleanup separately.'
  : motion ? 'ANIMATION REVIEW: this automatic screenshot is one instant, not evidence of a good clip or even of playback. Inspect actual target-rig key poses/contact intervals from two angles, animation_review/poses.png when available, and full-speed motion through authorized tools. If unavailable report the temporal check as unverified. Check weight/support, foot/hand drift through parent motion, silhouette, weapon grip, joint flips/penetration, extremity arcs, spacing and motivated lead/follow. Match role and motion style; a creature gait, held acting pose, quick attack and rigid mechanism are different. For loops inspect pose AND velocity/root displacement across wraparound; for actions inspect entry/recovery, blending and interruption. Identify up to three specific defects with times/poses, fix the largest and re-inspect the affected interval. Numeric diagnostics, a contact sheet, successful export and a single screenshot cannot certify full-speed movement, imported rig compatibility or runtime cleanup.'
  : 'ENVIRONMENT REVIEW: a huge map/building can look coherent from above while routes and shared boundaries are broken. Read the saved environment_plan when present and distinguish finished zones from untouched or unchecked ones. Check actual player-scale floor/stair/door connections, bridge approaches and underpasses, building footprints against route clearance, foundations, terrain/vegetation support and shared elevations. Use placement_audit_code for explicit actual feet-height routes/supports, execute it and interpret its bounded candidates visually; a plan flag or bounding overlap is not proof of a collision. After a local fix inspect affected neighbors and both directions through the junction. Check material/shape identity and foreground/midground/background composition, not merely saturated colors on empty broad slabs. Correct the largest spatial defect before adding detail. Check motivated lighting, material separation, joins and repetition. Obtain representative player, route, transition and close views through Studio tools; one automatic viewport or finished central area does not cover the entire map. Never claim whole-map correctness from a sampled audit or overhead screenshot.';
 const prompt=`MANDATORY VISUAL REVIEW ${pass}/2. These are actual Studio screenshots, not property reports. Inspect the attached images before answering. ${comparison?'First image: baseline before work. Second image: current result from the same Studio. '+(after.comparable?'The recorded camera pose matches.':'Camera angles may differ; do not treat them as a matched-angle comparison.'):'Image: current Studio result; a matching baseline was unavailable.'}${designReference?' Final image: user-supplied screenshot from the source UI video, NOT the current Studio result. Compare task-specific information density, hierarchy, restrained surface gradients, thin edges, typography, participant/offer-slot structure and scene integration. Its sample content and video captions are not game data. Do not satisfy this review by redisplaying that image as the result.':''}\nOriginal task and latest correction: ${task.slice(-4000)}\nPreserve the requested atmosphere, time of day, style and visibility mechanics. Decide lighting from the actual architecture, materials and mood; do not force every scene into daylight, warm lamps or uniform brightness. First identify concrete visible strengths/defects. ${inspection} Fix the largest in-scope visual defect using actual tools, then take and inspect fresh screenshots of the changed areas before finishing. Do not run playtest unless already authorized. Preserve unrelated work. ${pass===2?'This is the last automatic review. If you make further visual changes, capture and inspect their result with Studio tools; otherwise report the specific remaining unchecked aspect.':''}\nReturn the required response/title JSON only after the visual review. Describe actual inspected views and any remaining defects; do not call a blockout finished.`;
 const referenceReview = !ui && !motion && environmentReferences.length > 0;
 const text = referenceReview ? prompt + '\nMAP REFERENCE REVIEW. The final attached image(s) are the user’s visual references. ' + environmentReferenceBrief : prompt;
 return [{type:'text',text,text_elements:[]},...(comparison?[{type:'localImage',path:before.path}]:[]),{type:'localImage',path:after.path},...(designReference?[{type:'localImage',path:designReference.path}]:[]),...(referenceReview?environmentReferences.map(path=>({type:'localImage',path})):[])];
}
