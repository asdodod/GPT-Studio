import fs from 'node:fs/promises';
import path from 'node:path';
import {contained} from './runtime.js';

const idPattern=/^(?:roblox|youtube|icon|scene)-(?:\d{13}|[a-f0-9]{20})$/;
export function parseGfxCard(item,text){
  if(item.server!=='studio_assets'||!['thumbnail_edit','thumbnail_studio','thumbnail_blender'].includes(item.tool)||item.status==='failed'||item.result?.isError||item.error)return;
  // The layer report can be truncated by a provider. The small card header is first.
  const header=/"card"\s*:\s*(\{[^{}]{1,240}\})/.exec(text.slice(0,500));
  if(!header)return;
  try{
    const card=JSON.parse(header[1]);
    if(card.type!=='gfx'||typeof card.id!=='string'||!idPattern.test(card.id))return;
    const blend=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(card.sceneId)?{sceneId:card.sceneId,missing:Number(card.missing)||0,quality:card.quality==='final'?'final':'draft'}:{};
    return {type:'gfx',id:card.id,format:card.id.split('-')[0],exported:/-\d{13}$/.test(card.id),...blend,...(blend.sceneId&&card.plate===true?{plate:true}:{})};
  }catch{}
}
export async function gfxFile(ws,{chatId,id,action}){
  const chat=ws.store.get(chatId);
  if(typeof id!=='string'||!idPattern.test(id)||!chat.messages.some(m=>m.artifact?.type==='gfx'&&m.artifact.id===id))throw Error('Unknown image');
  const artifact=chat.messages.find(m=>m.artifact?.type==='gfx'&&m.artifact.id===id)?.artifact;
  const direct=artifact?.quality==='final'&&artifact.sceneId&&id===artifact.format+'-'+artifact.sceneId.replaceAll('-','').slice(0,20);
  if(action==='blend'||(direct&&['full','png'].includes(action))){
    const sceneId=artifact.sceneId;
    if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(sceneId))throw Error('No Blender scene');
    const root=await fs.realpath(path.join(ws.data,'workspaces'));
    const relative=path.join(chat.id,'thumbnail','renders',sceneId,action==='blend'?'scene.blend':'render.png');
    const file=contained(root,relative);
    if(path.relative(root,await fs.realpath(file))!==relative)throw Error('Unexpected render path');
    return action==='full'?readPng(file):{file};
  }
  if(!['preview','full','png','psd'].includes(action))throw Error('Invalid image action');
  const exported=/-\d{13}$/.test(id);
  if(!exported&&action!=='preview')throw Error('No export');
  const root=await fs.realpath(path.join(ws.data,'workspaces'));
  const relative=path.join(chat.id,'thumbnail',action==='preview'?'chat':'exports',id+(action==='psd'?'.psd':'.png'));
  const file=contained(root,relative);
  if(path.relative(root,await fs.realpath(file))!==relative)throw Error('Unexpected image path');
  if(action==='png'||action==='psd')return {file};
  return readPng(file);
}
async function readPng(file){
  if((await fs.stat(file)).size>16*1024**2)throw Error('Large image');
  const bytes=await fs.readFile(file);
  if(bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error('Invalid PNG');
  return {image:'data:image/png;base64,'+bytes.toString('base64')};
}

const resumeArt=/^(?:продолжай|продолжи|доделай|дальше|continue|finish it|resume)[.!\s]*$/iu;
const avatarEdit=/^(?:используй|возьми|замени|поставь|верни|поменяй|use|replace|swap|pose)\s+.{0,45}(?:аватар|персонаж|avatar|character)/iu;
// Older installations lost the GFX marker on generic redo requests.
const redoArt=/^(?:передел(?:ай|ывай)|пересобери|сделай заново|redo|start over)(?:(?:\s+(?:вс[её]|полностью|заново|с нуля|it|everything|from scratch))+|(?=[.!\s]*$))(?:[.!,\s]+.*)?$/iu;
function artContinuation(text){
  if(avatarEdit.test(text.trim())&&!/игр[уеы]|скрипт|анимац|модел|риггинг|\b(game|script|animation|rig|model)\b/iu.test(text))return true;
  return resumeArt.test(text.trim())||(redoArt.test(text.trim())&&!/игр[уы]|скрипт|карт[уы]|анимаци|модел|интерфейс|\b(game|script|map|animation|model|ui)\b/iu.test(text));
}
function inArtTask(history){
  for(let i=history.length-1;i>=0;i--){
    const m=history[i];
    if(m.role!=='user')continue;
    if(m.gfx)return true;
    if(m.correction)continue;
    if(!artContinuation(m.text||''))return false;
  }
  return false;
}
export function priorGfxReference(text,history){
  if(!artContinuation(text)||!inArtTask(history))return;
  for(let i=history.length-1;i>=0;i--){
    const m=history[i];
    if(m.role!=='user')continue;
    if(!m.gfx&&!m.correction&&!artContinuation(m.text||''))return;
    if(m.attachments?.some(a=>a.kind==='image'))return m.attachments;
    if(m.gfx&&m.correction){
      const previous=history.slice(0,i).findLast(entry=>entry.role==='user');
      return previous?.correction && previous.attachments?.some(a=>a.kind==='image') ? previous.attachments : undefined;
    }
    if(!m.correction&&!artContinuation(m.text||''))return;
  }
}
export function isGfxTask(text,history,projectExists){
  // The previous still must not capture a new rig, animation or standalone asset request.
  const still=/\bgfx\b|гф[еэ]?кс|обложк|превью|thumbnail|иконк|game icon|cover art/iu.test(text);
  if(/анимируй|заанимируй|оживи|сделай (?:мне )?анимацию|создай анимацию|\banimate\b|\b(?:make|create|build) (?:an? )?(?:[\w-]+ )?animation\b/iu.test(text))return false;
  if(!still&&/анимац|ходьб|цикл бега|риггинг|(?:3[дd]|тр[её]хмерн\S*)[ -]*модел|смоделируй|\b(animation|rigging|rig|keyframes?|walk cycle|run cycle|3d[ -]model)\b/iu.test(text))return false;
  if(/(?:перенес|перенос|перекин|экспорт|рендер|transfer|export|render|send).{0,80}(?:блендер|blender)|(?:блендер|blender).{0,60}(?:рендер|render)/iu.test(text)&&!/анимаци|animation|скрипт|script/iu.test(text))return true;
  if(/\bgfx\b|гф[еэ]?кс|джи[ -]?эф[ -]?икс|обложк|превьюшк|превью(?:\s+(?:для|игр|на |роблокс)|[.!?]*$)|иконк[ауи]\s+(?:для )?(?:моей )?(?:игр|плейс)|\b(thumbnails?|game icon|experience icon|cover art|roblox icon)\b/iu.test(text))return true;
  const last=history.findLast(m=>m.role==='user'&&(!m.correction||m.gfx));
  if(artContinuation(text))return inArtTask(history);
  if(last?.gfx&&/^(?:(?:в )?(?:блендер|рендер)|перерендер|отрендер|свет|освещени|ракурс|камера|не кликабель|blender|render|lighting|camera)/iu.test(text.trim()))return true;
  if(!projectExists||/создай игру|построй|скрипт|сделай игру|build a|script|make a game|добавь в игру|напиши код/iu.test(text))return false;
  if(last?.gfx&&/^(?:ещ[её]|сделай|чуть|давай|добавь|теперь|убери|замени|поменяй|больше|меньше|темнее|ярче|светлее|другой|переделай|верни|сдвинь|подними|опусти|приблизь|move|make it|more|less|try|brighter|darker|replace|add|remove|change)/iu.test(text.trim()))return true;
  return /сло[йяие]|изображени|персонаж|аватар|стрелк|хромаке|замени фон|сделай текст|увелич|уменьш|надпись|шрифт|предыдущую верси|экспорт|поз[уы]|^продолжай|отмени|\b(layer|character|arrow|font|background|pose|undo|redo|export|continue|resize|caption|avatar|image|text|revert)\b/iu.test(text);
}
