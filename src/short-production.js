import { shortReleaseCheck } from './short-video.js';

const mediaBrief = /\b(shorts?|tiktok|reels?|video|storytime)\b|видео|ролик|шортс|тикток|рилс/i;
const productionAction = /\b(make|create|render|edit|produce|export|finish)\b|сделай|сними|создай|собери|смонтируй|отрендери|доделай|экспортируй/i;
export function isStoryOnlyRequest(text) {
  return /\b(script|idea|outline|storyboard) only\b|\bonly (the )?(script|idea|outline|storyboard)\b|без\s+(рендера|съёмки|съемки|монтажа)|(?:только|просто)\s+(?:напиши\s+)?(?:сценарий|сюжет|идею|лор|раскадровку|промпт)/i.test(text);
}
export const requestsNoPlay = text => /\b(no playtest|without playtesting|do not start play)\b|(?:без|не запускай)\s+(?:плейтест|playtest|play\b)/i.test(text);
export function isShortProductionRequest(text) {
  if (isStoryOnlyRequest(text) || !mediaBrief.test(text) || !productionAction.test(text)) return false;
  const instructionsOnly = /(?:промпт|инструкци[яию]|сценарий|идею|приложение|тул|инструмент)\s+(?:для|на|про|чтобы)|(?:сделай|создай)\s+(?:мне\s+)?(?:сценарий|промпт|раскадровку|идею)|\b(script|outline|prompt|tool)\s+(for|about|to)\b/i.test(text);
  return !instructionsOnly || /финальный\s+mp4|готовый\s+ролик|and render|затем\s+сними|и\s+смонтируй/i.test(text);
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const expectsNarration = text => !/\b(no narration|no voiceover|silent video)\b|без\s+(озвучки|голоса)|немой ролик/i.test(text);
const expectsStudioMotion = text =>
  /roblox|роблокс|студи[ияю]|\bR6\b/iu.test(text) &&
  !/из (?:готового|моего) видео|из (?:готовых|моих) кадров|\b(existing|supplied) footage\b/i.test(text);

export const productionBrief = 'This request asks for a finished short. In this one user request, develop and revise the hook and causal beats, make a short rehearsal, check actual motion, repair defects and deliver the final local MP4. Use the recurring identity when requested. For an unspecified daily episode, aim for 35–50 seconds, 1–2 sets and a small cast, then spend the time on acting and the payoff. Let each shot show something the narration needs. Keep edit-ready sources. Use short_render with quality=final and the matched voice_record when available. Save the final file and its SRT. The app will review the latest render and request corrections in the same task. If there is a concrete production blocker, save what is useful and state exactly which output is missing. Do not publish.';

export class ShortProductionReview {
  constructor(workspace, check = shortReleaseCheck) {
    this.workspace = workspace;
    this.check = check;
    this.passes = 0;
  }
  observe(item) {
    if (item.type !== 'mcp_tool_call' || item.error || item.result?.isError) return;
    if (item.server === 'Roblox_Studio') {
      this.observeStudio(item);
      return;
    }
    if (item.server !== 'studio_assets') return;
    if (!['short_render','short_release_check'].includes(item.tool)) return;
    let result;
    try { result = JSON.parse(item.result.content.find(part => part.type === 'text').text); }
    catch { return; }
    if (!result || !uuid.test(result.job_id || '')) return;
    if (item.tool === 'short_render' && result.status === 'short_rendered') {
      this.latest = result.job_id;
      this.report = null;
    }
    if (item.tool === 'short_release_check' && result.job_id === this.latest &&
        Array.isArray(result.blockers) && item.result.content.some(part => part.type === 'image')) {
      this.report = result;
    }
  }
  observeStudio(item) {
    if (item.tool === 'execute_luau' && item.arguments?.datamodel_type === 'Client') {
      for (const entry of item.result?.content || []) {
        if (entry.type !== 'text') continue;
        try {
          const report = JSON.parse(entry.text);
          if (report?.audit === 'gpt_studio_motion_v1' && report.samples > 1 && report.camera_samples > 0) {
            this.motion = {
              samples:report.samples, seconds:report.duration, hz:report.actual_hz, sampleGap:report.biggest_sample_gap,
              candidateIntervals:Array.isArray(report.issues) ? report.issues.slice(0,10) : [],
              rigFindings:Array.isArray(report.rig_findings) ? report.rig_findings.slice(0,12) : [],
              walks:Array.isArray(report.walks) ? report.walks : [], contacts:Array.isArray(report.contacts) ? report.contacts.slice(0,12) : [],
              incomplete: Boolean(report.coverage_incomplete || report.biggest_sample_gap > Math.max(.15, 2.5 / (report.requested_hz || 20)) ||
                report.dropped_issues || report.set_query_limit_hits || report.part_budget_exceeded?.length)
            };
            return;
          }
        } catch {}
      }
    }
    const changesScene = /^(multi_edit|insert_asset|generate_|auto_setup_avatar)/.test(item.tool || '') ||
      (item.tool === 'execute_luau' && /(?:\.CFrame|\.Position|\.Parent|\.Transform|\.Source|\.Size)\s*=(?!=)|:(PivotTo|Destroy)\s*\(/.test(item.arguments?.code || ''));
    if (changesScene) this.motion = null;
  }
  correction() {
    this.passes = 0;
    this.lastReviewed = undefined;
    this.report = null;
  }
  shouldReview() {
    return this.passes < 2 && (this.passes === 0 || this.latest !== this.lastReviewed);
  }
  async review(task, toolFailures) {
    this.passes++;
    this.lastReviewed = this.latest;
    this.motionExpected = expectsStudioMotion(task);
    let report, paths = [];
    if (this.latest) {
      try {
        ({ report, paths } = await this.check(this.workspace,{job_id:this.latest,expect_narration:expectsNarration(task)}));
      } catch (error) {
        report = { job_id:this.latest, blockers:['Could not inspect the actual export: ' + String(error.message).slice(0,500)] };
      }
      this.report = report;
    }
    const evidence = report
      ? 'Latest actual export report: ' + JSON.stringify(report) + '\nAttached images, if available, are from that actual export at the listed times.'
      : 'No MP4 produced by short_render has been observed in this task. A script, preview in Studio, subtitle file or plan does not complete the request.';
    const top = 'DAILY SHORT RELEASE REVIEW ' + this.passes + '/2. Continue autonomously within the user request.\nTask: ' + task.slice(-4200) + '\n';
    const motion = this.motion ? '\nMost recent Studio Client motion sample: ' + JSON.stringify(this.motion) :
      this.motionExpected ? '\nNo current Studio Client motion audit was recorded. For authored motion, run motion_audit_code in the actual playing Client, repair candidates and recheck the edited segment. Match body, camera, set and planted contacts to the actual shot.' : '';
    const instructions = '\nReview the actual first shot and spoken hook, visual clues and payoff, readability in portrait crop, caption position, and whether audio and animation defects were repaired. Inspect actual brief playback or intermediate frames for movement and timing. Fix concrete defects in the source and re-export when needed. Use the exact final MP4 and corresponding subtitles in the answer. After a new export on the last review pass, run short_release_check and inspect its result yourself. If production is blocked or only previz is available, give the exact limit. If no changes are needed, say what was checked.';
    return [
      {type:'text',text:top+evidence+motion+instructions+toolFailures,text_elements:[]},
      ...paths.map(file => ({type:'localImage',path:file}))
    ];
  }
  warning(language) {
    const english = language === 'en';
    if (!this.latest) return english ? 'No final MP4 was produced in this run.' : 'В этом запуске финальный MP4 ещё не получен.';
    if (!this.report) return english ? 'The newest export has not passed the release check.' : 'Последний экспорт ещё не прошёл проверку.';
    if (this.report.blockers.length) {
      return english
        ? 'The export still has release blockers: ' + this.report.blockers.join(' / ') + '.'
        : 'Экспорт пока не прошёл техническую проверку. Подробности в отчёте проверки.';
    }
    if (this.motionExpected && !this.motion) return english ? 'Runtime motion has not been verified in Studio.' : 'Проверка движения в клиенте Studio ещё не подтверждена.';
    if (this.motionExpected && this.motion.rigFindings.length) return english
      ? 'The latest Studio check found broken R6 joint links or independently anchored limbs.'
      : 'Последняя проверка Studio нашла нарушенные связи суставов R6 или независимо закреплённые части тела.';
    if (this.motionExpected && (this.motion.incomplete || this.motion.walks.some(walk => walk.status !== 'within_range') ||
        this.motion.contacts.some(contact => contact.status !== 'within_range'))) {
      return english ? 'The latest Studio sample reports incomplete motion coverage or a walk/contact outside its target.' :
        'Последняя проверка движения показала неполное покрытие, отклонение скорости или сдвиг опоры.';
    }
    return '';
  }
}
