import { readFileSync } from 'node:fs';
import { textLiteral } from './text-literal.js';

const template = readFileSync(new URL('./motion-audit.luau', import.meta.url), 'utf8');
const instancePath = value => typeof value === 'string' && value.length <= 300 &&
  /^(?:game\.)?Workspace(?:\.[\p{L}\p{N}_ -]+)*$/u.test(value);
const inRange = (value, lo, hi) => Number.isFinite(value) && value >= lo && value <= hi;

export function motionAuditCode({ actors, scene_roots = [], ignore = [], duration = 4, delay = 0, sample_hz = 30, camera = true } = {}) {
  if (!Array.isArray(actors) || actors.length < 1 || actors.length > 8 ||
      !Array.isArray(scene_roots) || scene_roots.length > 8 || !scene_roots.every(instancePath) ||
      !Array.isArray(ignore) || ignore.length > 16 || !ignore.every(instancePath) ||
      !inRange(duration, .5, 8) || !inRange(delay, 0, 5) ||
      !Number.isInteger(sample_hz) || !inRange(sample_hz, 10, 30) || typeof camera !== 'boolean') {
    throw new Error('Choose 1–8 actors with exact Workspace paths and a bounded playback interval');
  }
  const seen = new Set();
  const checked = actors.map(actor => {
    if (!instancePath(actor?.path) || /^(?:game\.)?Workspace$/.test(actor.path)) throw new Error('Actor must be a model under Workspace');
    const path = actor.path.replace(/^game\./, '');
    if (seen.has(path)) throw new Error('Duplicate actor path: ' + path);
    seen.add(path);
    const contacts = actor.contacts ?? [];
    if (!Array.isArray(contacts) || contacts.length > 12 || contacts.some(item =>
      !item || typeof item.part !== 'string' || !/^[\p{L}\p{N}_ -]{1,64}$/u.test(item.part) ||
      !inRange(item.from, 0, duration) || !inRange(item.to, item.from+.1, duration) ||
      (item.offset !== undefined && (!Array.isArray(item.offset) || item.offset.length !== 3 || !item.offset.every(value => inRange(value,-12,12)))) ||
      (item.tolerance !== undefined && !inRange(item.tolerance,.025,1)))) {
      throw new Error('Contacts need direct body part names with planted time intervals: ' + path);
    }
    const planted = contacts.map(({part,from,to,tolerance=.16,offset=[0,0,0]}) => ({part,from,to,tolerance,offset}));
    const walk = actor.walk;
    if (walk === undefined) return { path, contacts:planted };
    if (!walk || !inRange(walk.from, 0, duration) || !inRange(walk.to, walk.from + .25, duration) ||
        !inRange(walk.min_speed, .1, 80) || (walk.max_speed !== undefined && !inRange(walk.max_speed, walk.min_speed, 120))) {
      throw new Error('Walk needs a valid time window and a chosen speed range in studs/s: ' + path);
    }
    return { path, contacts:planted, walk: { from: walk.from, to: walk.to, min_speed: walk.min_speed, max_speed: walk.max_speed } };
  });
  const config = JSON.stringify({ actors: checked, scene_roots, ignore, duration, delay, sample_hz, camera });
  return template.replace('__GPT_STUDIO_CONFIG__', textLiteral({ text: config }).expression);
}
