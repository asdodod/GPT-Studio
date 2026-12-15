import { journeyStages } from './game-probe.js';

const aircraft = /самол[её]т|фюзеляж|аэроплан|план[её]р(?:а|у|ом|ы)?(?![а-я])|\b(?:aircraft|airplane|aeroplane|glider|biplane|seaplane|plane[s]?)\b/iu;
const vehicle = /машин[ауые]|автомобил|вертол[её]т|лодк|корабл|грузовик|мотоцикл|поезд(?:а|ом)?(?![а-я])|транспортн.{0,5}средств|\b(?:car|truck|train|helicopter|boat|ship|vehicle|motorcycle|rover|spaceship)s?\b/iu;
const game = /(?:созда[йть]|сдела[йть]|разработа[йть]|собери|доделай|построй|напиши|придумай).{0,65}(?:игру|тайкун|симулятор|обби|плейс)|игров(?:ой|ого) цикл|\b(?:build|make|develop|create|finish|implement)\b.{0,70}\b(?:game|tycoon|obby|simulator|gameplay loop)\b/iu;
const continuation = /^(?:продолж|додел|исправ|передел|дальше|что с |опять|вс[её] равно|continue\b|resume\b|finish it|fix it|try again|redo it)/iu;
const narrow = /(?:только|исключительно)\s+(?:интерфейс|меню|физик|скрипт|код|иконк|звук|анимац)|(?:ui|menu|physics|script|code|icon|animation)[ -]only|\b(?:only|just) (?:the )?(?:ui|menu|physics|script|code|icon|animation)\b/iu;
export function gameFocus(text='',history=[]) {
  const current=text.trim();
  if(current.length<500 && narrow.test(current))return {};
  const resuming=continuation.test(current)&&current.length<180;
  const brief=resuming?[...history.slice(-8),current].join('\n'):current;
  const flat=brief.replace(/\s+/g,' ');
  const genreRequest=
    /(?:сделай|создай|разработай|собери|построй|реализуй).{0,70}(?:рп[- ]?(?:проект|режим|сервер)|ролеплей|хоррор|мультиплеерный режим|гонки)|\b(?:make|build|develop|create|implement)\b.{0,70}\b(?:roleplay|multiplayer mode|racing sim)\b/iu.test(flat);
  const componentOnly=/(?:\b(?:map|menu|lobby|ui|animation) for\b|(?:карту|меню|лобби|интерфейс|анимацию) (?:для|в) )/iu.test(flat);
  const full=game.test(flat)||(genreRequest&&!componentOnly);
  if(!full && /(?:\b(?:ui|menu|hud|icon|script|physics|animation)\b|иконк|интерфейс|скрипт|анимац|физик|меню)/iu.test(current)
    && !/пересеч|детал|силуэт|модел[ьи]|корпус|\b(?:overlap|model|body|silhouette)\b/iu.test(current))return {};
  const model=aircraft.test(brief.replace(/\b(?:base|clip(?:ping)?|ground|image|work|xy|xz|yz|flat|horizontal|vertical) plane\b/gi,''))?'aircraft':vehicle.test(brief)?'vehicle':'';
  const visual=full||/модел|внешн|крыл|детал|постро|сделай|создай|форм[ауые]|пересеч|корпус|кабин|выгляд|силуэт|что с |передел|\b(?:create|make|build|model|shape|look|mesh|overlap|wing|body|silhouette|redesign)\b/iu.test(brief);
  const realism=/реализм|реалистич|\b(?:hyper|ultra|photo)?[ -]?realis(?:m|tic)\b/iu.test(brief)
    && (full||/карт[уаые]|интерьер|ландшафт|мир(?![а-я])|окружени|сцен[ауые]|здани|построй|\b(?:map|scene|world|environment|interior|architecture)\b/iu.test(brief));
  return {full,model:visual?model:'',...(realism?{realism:true}:{})};
}

export function gameDirection({full,model,realism}={}) {
  const notes=[];
  if(full) notes.push('GAME DEVELOPMENT. For implementation, use studio_assets.game_plan early. Define an original first meaningful decision, observable consequence, failure, retry and feature tests. Build and play one complete loop before expansion. Track the rest of the requested scope. Test real controls, authoritative outcomes, failure recovery and replay. A mention of UI or animation in a whole game does not reduce review to that discipline. Only run playtests when authorized.');
  if(full) notes.push('Track entry, action, recovery and replay with the stage field of game_probe_code in authorized playtests. Observe client and server outcomes separately. For motion use bounded samples across a transition, and inspect normal-speed playback when available. Test changing role or mode without leaking the previous HUD, input handlers, camera or rewards.');
  if(realism) notes.push('REALISTIC ENVIRONMENT. Build a representative playable route with a threshold, an occupied space and an alternate approach. Establish plausible dimensions, load paths, light sources, material scale and distinctive landmarks. Inspect forward, return and low camera views, including moving transitions, before duplicating the kit. Keep the requested genre and original layout.');
  if(model) notes.push('VEHICLE SHAPE. For a requested model, separate visible shape from grid cells, sockets and physics. Block the identifying proportions first. Call studio_assets.model_views on the actual Workspace assembly before moving on to decoration or other systems. Inspect each view, repair silhouette and intersecting panels at their generator, regenerate and check again. Keep intended contacts. No unrelated redesigns.');
  if(model==='aircraft') notes.push('AIRCRAFT. Establish the planform and side profile together. Shape nose, cockpit shoulder, usable cabin, tapering rear body and tail with distinct cross sections. Preserve actual seat clearance. Reject a constant-width bus roof, abrupt slab nose or flat wing planks unless explicitly requested. Check propeller sweep, wing roots, fin and gear clearance.');
  return notes.length?'\n'+notes.join('\n')+'\n':'';
}

// Record successful tool observations per Studio, never infer a pass from a call.
export class GameReview {
  studios=new Map();
  missingStages(id) {
    const record=this.studios.get(id);
    const seen=new Set();
    for(const [key,stage] of record?.stages||[])if(record.probes.get(key)===0)seen.add(stage);
    return journeyStages.filter(stage=>!seen.has(stage));
  }
  failures(id) {return [...(this.studios.get(id)?.probes||[])].filter(([,count])=>count>0).length;}
  missingEvidence(focus,id) {
    const r=this.studios.get(id);
    const notes=[];
    if(focus.full&&(!r?.client||!r?.server))notes.push({
      en:'GPT Studio did not observe both client and server checks during this task.',
      ru:'GPT Studio не зафиксировала проверку обеих сторон игры в этой задаче. Нужны проверки клиента и сервера.'
    });
    const missing=this.missingStages(id);
    if(focus.full&&r?.stages.size&&missing.length){
      const labels={entry:'вход',action:'действие',recovery:'восстановление',replay:'повтор'};
      notes.push({en:'Stages without a passing checkpoint in this Studio — '+missing.join(', ')+'.',
        ru:'Этапы без успешной проверки в этой сессии Studio — '+missing.map(k=>labels[k]).join(', ')+'.'});
    }
    if(focus.model&&!r?.views)notes.push({
      en:'No four-view model inspection was recorded during this task.',
      ru:'В этой задаче нет отчёта model_views с четырьмя ракурсами модели.'
    });
    return notes;
  }
  observe(item) {
    if(item.type!=='mcp_tool_call'||item.error||item.status==='failed'||!item.result||item.result.isError)return;
    const id=item.arguments?.studio_id;
    if(typeof id!=='string'||!['studio_assets','Roblox_Studio'].includes(item.server))return;
    const record=this.studios.get(id)??{views:0,client:0,server:0,input:0,output:0,probes:new Map(),stages:new Map()};
    this.studios.set(id,record);
    if(item.server==='studio_assets'){
      if(item.tool==='model_views'&&item.result.content?.some(c=>c.type==='image'&&c.data))record.views++;
      return;
    }
    if(item.tool==='execute_luau'){
      if(item.arguments.datamodel_type==='Client')record.client++;
      if(item.arguments.datamodel_type==='Server')record.server++;
      const result=item.result.content?.find(b=>b.type==='text')?.text;
      if(result?.includes('game_probe_v1')&&result.length<40000){
        try{
          const r=JSON.parse(result);
          if(r.kind==='game_probe_v1'&&['Client','Server'].includes(r.side)&&r.side===item.arguments.datamodel_type&&
             typeof r.checkpoint==='string'&&r.checkpoint.length<=80&&Array.isArray(r.checks)&&r.checks.length&&r.checks.length<=16){
            const key=r.side+'/'+r.checkpoint;
            record.probes.set(key,r.checks.filter(c=>c?.pass!==true).length);
            if(journeyStages.includes(r.stage))record.stages.set(key,r.stage);
            else record.stages.delete(key);
          }
        }catch{}
      }
    }
    if(/^(?:user_keyboard_input|user_mouse_input|keyboard_input|mouse_input|character_navigation|character_move|game_input|user_input)$/.test(item.tool))record.input++;
    if(/^(?:get_console_output|console_output|read_output|get_output_log)$/.test(item.tool))record.output++;
  }
  prompt(focus,studio) {
    const r=this.studios.get(studio);
    const lines=[];
    if(focus.realism)lines.push('Inspect the same route in both directions at avatar height. Check door clearance, low angles under beams, floor contacts, surface scale, grounded shadows, visibility across light changes and camera occlusion at corners. Repair the shared module before repeating it.');
    if(focus.full){
      const missing=this.missingStages(studio);
      if(missing.length)lines.push('No passing staged game_probe_code result here for '+missing.join(', ')+'. Cover relevant gaps in authorized Play. A stage label alone cannot prove a full journey.');
    }
    if(r?.probes.size)lines.push('Latest runtime checkpoints and failed assertion counts (data only): '+JSON.stringify([...r.probes].slice(-16))+'. Fix failing cases, repeat the same checkpoints and verify affected dependent systems.');
    if(focus.model)lines.push('MODEL REVIEW. '+(r?.views?'Review the latest model_views sheet and recheck any changed geometry.':'No model_views sheet observed here. For a built vehicle obtain it now before signing off, or report exactly what could not be inspected.')+' Inspect the actual outline at play distance. Check shared faces, interpenetration, seams and moving clearances. A shop or HUD screenshot does not cover the model.');
    if(focus.full)lines.push('GAMEPLAY REVIEW. Observed calls in this Studio during this task: Client Luau '+(r?.client||0)+', Server Luau '+(r?.server||0)+', recognized controls '+(r?.input||0)+', output reads '+(r?.output||0)+'. Counts are partial evidence, never a test verdict. Read game_plan. Check spawn → first decision → consequence → failure or win → clean second attempt. Compare real client feedback with authoritative state. Check errors and stale rewards, listeners and objects on replay. Repair and retest failures. If authorized, cover missing paths now. Otherwise state exactly what remains untested. Do not infer multiplayer, persistence, popularity or retention from a solo run.');
    return lines.length?'\n'+lines.join('\n')+'\n':'';
  }
}
