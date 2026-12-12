import { clipboard, nativeImage } from 'electron';
import { parseClipboardFiles } from './clipboard-files.js';
import { MAX_ATTACHMENTS } from './attachments.js';

export function attachmentPreview(file) {
  const image = nativeImage.createFromPath(file);
  if (image.isEmpty()) throw new Error('ATTACHMENT_INVALID_IMAGE');
  const { width, height } = image.getSize();
  const factor = Math.min(1, 280 / width, 180 / height);
  return image.resize({ width: Math.max(1, Math.round(width * factor)), height: Math.max(1, Math.round(height * factor)) }).toDataURL();
}

export async function readClipboard(workspace, capacity = MAX_ATTACHMENTS) {
  const items = await clipboard.read();
  const paths = [];
  for (const item of items) for (const type of item.types) {
    if (type !== 'text/uri-list' && !/format="(CF_HDROP|FileNameW)"/i.test(type)) continue;
    const blob = await item.getType(type);
    paths.push(...parseClipboardFiles(type, new Uint8Array(await blob.arrayBuffer())));
  }
  const unique = [...new Set(paths)];
  if (unique.length) {
    if (unique.length > capacity) throw new Error('ATTACHMENT_COUNT');
    return { attachments: await workspace.attachMany(unique) };
  }
  for (const item of items) for (const type of ['image/png', 'image/jpeg', 'image/webp']) {
    if (!item.types.includes(type)) continue;
    if (capacity < 1) throw new Error('ATTACHMENT_COUNT');
    const blob = await item.getType(type);
    if (blob.size > 12 * 1024 * 1024) throw new Error('ATTACHMENT_IMAGE_SIZE');
    const ext = type === 'image/jpeg' ? 'jpg' : type.slice(6);
    const name = (workspace.settings.language === 'en' ? 'Screenshot' : 'Скриншот') + '.' + ext;
    return { attachments: [await workspace.attachBytes(name, new Uint8Array(await blob.arrayBuffer()))] };
  }
  for (const item of items) if (item.types.includes('text/plain')) return { text: await (await item.getType('text/plain')).text() };
  return {};
}
