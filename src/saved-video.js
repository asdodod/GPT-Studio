import fs from 'node:fs/promises';
import path from 'node:path';
import { contained } from './runtime.js';

// Old chat cards can still open media exported before the editor was removed.
export async function savedVideoFile(workspace, jobId) {
  if (typeof jobId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(jobId)) {
    throw new Error('Invalid video id');
  }
  const folder = path.join('shorts', jobId);
  const base = await fs.realpath(workspace);
  async function resolveFile(name) {
    const candidate = contained(workspace, path.join(folder, name));
    const resolved = await fs.realpath(candidate);
    contained(base, path.relative(base, resolved));
    if (!(await fs.lstat(candidate)).isFile()) throw new Error('Expected a local video file');
    return resolved;
  }
  await resolveFile('render.json');
  return resolveFile('video.mp4');
}
