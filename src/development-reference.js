import { readFileSync } from 'node:fs';

const handbook = JSON.parse(readFileSync(new URL('../knowledge/handbook.json', import.meta.url), 'utf8'));
const byId = new Map(handbook.lessons.map(lesson => [lesson.id, lesson]));
const topics = [...new Set(handbook.lessons.map(lesson => lesson.topic))];
const lessonAliases = Object.freeze({
 'ui/layout-and-input':'gui/responsive',
 'ui/composition':'gui/composition',
 'ui/responsive':'gui/responsive',
 'ui/unicode':'gui/unicode'
});
export const DEVELOPMENT_TOPICS = Object.freeze([...topics,'ui']);
export const DEVELOPMENT_LESSONS = Object.freeze([...byId.keys(),...Object.keys(lessonAliases)]);
if (byId.size !== handbook.lessons.length || handbook.lessons.some(lesson => lesson.sources.some(id => !Object.hasOwn(handbook.sources, id)))) throw new Error('Invalid development knowledge index');
export const KNOWLEDGE_STATS = Object.freeze({ lessons: byId.size, topics: topics.length, sources: Object.keys(handbook.sources).length, reviewed: handbook.reviewed });
const clone = value => structuredClone(value);
const normalize = text => text.normalize('NFKC').toLowerCase().replace(/ё/g, 'е');
const summary = lesson => ({ id: lesson.id, topic: lesson.topic, title: lesson.title, summary: lesson.method[0] });
function expanded(lesson) { return clone({ ...lesson, sources: lesson.sources.map(id => ({ id, ...handbook.sources[id] })) }); }
function ranked(query) {
 const text = normalize(query), words = text.match(/[\p{L}\p{N}_-]+/gu) || [];
 return handbook.lessons.map((lesson, index) => {
  const score = lesson.keywords.reduce((sum, keyword) => {
   const key = normalize(keyword);
   const match = key.includes(' ') ? text.includes(key) : words.some(word => key.length < 3 ? word === key : word.startsWith(key));
   return sum + (match ? key.length > 5 ? 2 : 1 : 0);
  }, 0);
  return { lesson, score, index };
 }).filter(item => item.score > 0).sort((a,b) => b.score-a.score || a.index-b.index);
}
export function developmentReference({ topic, lesson, query } = {}) {
 if ([topic,lesson,query].filter(value => value !== undefined).length > 1) throw new Error('Choose topic, lesson or query');
 if (topic !== undefined) {
  const requestedTopic=topic;topic=topic==='ui'?'gui':topic;
  if (typeof topic !== 'string' || !topics.includes(topic)) throw new Error('Unknown development topic. Available topics: '+topics.join(', ')+'. Call without arguments for the catalog.');
  return { ...KNOWLEDGE_STATS, topic, ...(requestedTopic!==topic?{requestedTopic}:{}), lessons: handbook.lessons.filter(item => item.topic===topic).map(summary), next: 'Read a lesson by its exact ID. These are original notes; inspect linked primary docs for current API details.' };
 }
 if (lesson !== undefined) {
  const requestedLesson=lesson;
  if(typeof lesson==='string'&&Object.hasOwn(lessonAliases,lesson))lesson=lessonAliases[lesson];
  if (typeof lesson !== 'string' || !byId.has(lesson)) {
   const group=typeof lesson==='string'?lesson.split('/')[0]:'';
   const candidates=handbook.lessons.filter(item=>item.topic===(group==='ui'?'gui':group));
   throw new Error('Unknown development lesson. Available IDs'+(candidates.length?' in this topic':'')+': '+(candidates.length?candidates:handbook.lessons).map(item=>item.id).join(', ')+'. Choose a returned ID or use query for keyword search.');
  }
  return { reviewed: handbook.reviewed, ...(requestedLesson!==lesson?{requestedLesson,resolvedLesson:lesson}:{}), lesson: expanded(byId.get(lesson)) };
 }
 if (query !== undefined) {
  if (typeof query !== 'string' || query.length > 2000) throw new Error('Query must be at most 2000 characters');
  return { reviewed: handbook.reviewed, matches: ranked(query).slice(0,4).map(({lesson}) => expanded(lesson)), note: 'Search is a local keyword lookup, not a claim that the selected notes are exhaustive. Read a topic catalog for adjacent lessons.' };
 }
 return { ...KNOWLEDGE_STATS, scope: handbook.scope, aliases:clone(lessonAliases), topics: topics.map(id => ({id, lessons: handbook.lessons.filter(lesson => lesson.topic===id).map(summary)})), usage: 'Read by topic, exact lesson ID or a short English/Russian query. Apply the method, use real tools, inspect results, then correct defects. Do not claim training or completed tests from reading notes.' };
}
export function developmentContext(query = '') {
 if (typeof query !== 'string') throw new Error('Task context must be a string');
 const selected = [byId.get('workflow/craft-loop'), ...ranked(query.slice(-12000)).filter(item => item.lesson.topic!=='workflow').slice(0,2).map(item=>item.lesson)];
 const sections = selected.map(lesson => `### ${lesson.id}: ${lesson.title}\nMethod:\n${lesson.method.map(step=>'- '+step).join('\n')}\nCheck:\n${lesson.checks.map(step=>'- '+step).join('\n')}\nAvoid:\n${lesson.traps.map(step=>'- '+step).join('\n')}\nSources: ${lesson.sources.map(id=>handbook.sources[id].url).join(', ')}`);
 return `# Task knowledge from the development handbook\nOriginal practical reference notes, reviewed ${handbook.reviewed}. These do not train the underlying model or certify work. Apply only within the user's task. Call studio_assets.development_reference for additional relevant lessons, especially after a change of topic. Verify current APIs when needed.\n${sections.join('\n\n')}`;
}
