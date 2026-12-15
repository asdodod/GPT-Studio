import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { contained } from './runtime.js';

export const MAX_ATTACHMENTS = 5;
export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
export const MAX_FILE_BYTES = 512 * 1024 * 1024;
const imageTypes = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

export function safeAttachmentName(name) {
  let result = path.basename(String(name || 'attachment.bin')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '');
  if (!result || result === '.' || result === '..') result = 'attachment.bin';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(result)) result = '_' + result;
  const ext = path.extname(result).slice(0, 20);
  return result.length > 180 ? result.slice(0, 160) + ext : result;
}
export function publicAttachment({ id, name, mime, kind, size, preview }) { return { id, name, mime, kind, size, ...(preview ? { preview } : {}) }; }

export async function saveAttachment(data, { file, name, bytes }, previewImage) {
  name = safeAttachmentName(name || file);
  const mime = imageTypes[path.extname(name).toLowerCase()] || 'application/octet-stream';
  const kind = mime.startsWith('image/') ? 'image' : 'file';
  let size;
  if (file) { const stat = await fs.stat(file); if (!stat.isFile()) throw new Error('ATTACHMENT_FILE_REQUIRED'); size = stat.size; }
  else { if (!(bytes instanceof Uint8Array)) throw new Error('ATTACHMENT_INVALID'); size = bytes.byteLength; }
  if (size > (kind === 'image' ? MAX_IMAGE_BYTES : MAX_FILE_BYTES)) throw new Error(kind === 'image' ? 'ATTACHMENT_IMAGE_SIZE' : 'ATTACHMENT_FILE_SIZE');
  const id = randomUUID(), folder = contained(path.join(data, 'attachments'), id), destination = contained(folder, name);
  await fs.mkdir(folder, { recursive: true });
  try {
    if (file) await fs.copyFile(file, destination); else await fs.writeFile(destination, bytes);
    const preview = kind === 'image' && previewImage ? await previewImage(destination) : undefined;
    return { id, path: destination, name, mime, kind, size, preview };
  } catch (error) { await fs.unlink(destination).catch(() => {}); await fs.rmdir(folder).catch(() => {}); throw error; }
}

export async function stageAttachments(data, chatId, attachments) {
  const cwd = contained(path.join(data, 'workspaces'), chatId);
  await fs.mkdir(cwd, { recursive: true });
  const images = [], files = [];
  const realCwd = await fs.realpath(cwd);
  for (const attachment of attachments) {
    const relative = path.join('attachments', attachment.id, attachment.name);
    const destination = contained(cwd, relative);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.copyFile(attachment.path, destination);
    if (attachment.kind === 'image') {
      const resolved = await fs.realpath(destination);
      if (path.relative(realCwd, resolved) !== relative) throw Error('Unexpected attachment path');
      images.push(resolved);
    }
    files.push({ name: attachment.name, path: relative, kind: attachment.kind });
  }
  return { cwd, images, files };
}

export async function retainedImages(cwd, attachments, limit=2) {
  const root = await fs.realpath(cwd);
  const images = [];
  for (const { id, kind, name } of (attachments || [])) {
    if (kind !== 'image' || !/^[0-9a-f-]{36}$/i.test(id || '') || !imageTypes[path.extname(name || '').toLowerCase()]) continue;
    const file = contained(cwd, path.join('attachments', id, safeAttachmentName(name)));
    const resolved = await fs.realpath(file).catch(() => null);
    if (!resolved) continue;
    const relative = path.relative(root, resolved);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) continue;
    const stat = await fs.stat(resolved).catch(() => null);
    if (stat?.isFile() && stat.size <= MAX_IMAGE_BYTES) images.push(resolved);
    if (images.length === limit) break;
  }
  return images;
}
