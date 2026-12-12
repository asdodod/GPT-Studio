import { fileURLToPath } from 'node:url';

// DROPFILES is a fixed 20-byte Windows header, followed by a double-NUL-terminated list.
export function parseClipboardFiles(type, bytes) {
  const buffer = Buffer.from(bytes);
  if (!buffer.length || buffer.length > 1024 * 1024) return [];
  let paths = [];
  if (type === 'text/uri-list') {
    for (const uri of buffer.toString('utf8').split(/\r?\n/)) {
      if (!uri.startsWith('file:')) continue;
      try { paths.push(fileURLToPath(uri)); } catch {}
    }
  } else if (/format="CF_HDROP"/i.test(type)) {
    if (buffer.length < 20) return [];
    const offset = buffer.readUInt32LE(0);
    if (offset < 20 || offset >= buffer.length) return [];
    const wide = buffer.readUInt32LE(16) !== 0;
    paths = buffer.subarray(offset).toString(wide ? 'utf16le' : 'latin1').split('\0');
  } else if (/format="FileNameW"/i.test(type)) paths = buffer.toString('utf16le').split('\0');
  return [...new Set(paths.filter(p => p && !/[\x00-\x1f]/.test(p)))];
}
