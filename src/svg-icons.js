import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { Resvg } from '@resvg/resvg-js';

const elements = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'defs', 'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask']);
const attributes = new Set(['xmlns', 'viewBox', 'width', 'height', 'id', 'fill', 'fill-rule', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity', 'opacity', 'transform', 'd', 'points', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'offset', 'stop-color', 'stop-opacity', 'gradientUnits', 'gradientTransform', 'spreadMethod', 'clip-path', 'clip-rule', 'clipPathUnits', 'mask', 'maskUnits', 'maskContentUnits', 'preserveAspectRatio']);

export function sanitizeSvg(source) {
  if (typeof source !== 'string' || source.length > 200000 || (source.match(/</g) || []).length > 2000) throw new Error('SVG exceeds the icon budget');
  if (/<!DOCTYPE|<!ENTITY|<\?/i.test(source)) throw new Error('SVG declarations and entities are not allowed');
  const document = new DOMParser({ onError: (_level, message) => { throw new Error('Invalid SVG: ' + message); } }).parseFromString(source, 'image/svg+xml');
  const root = document.documentElement;
  if (!root || root.localName !== 'svg') throw new Error('An SVG root is required');
  const bounds = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  if (bounds.length !== 4 || bounds.some(n => !Number.isFinite(n) || Math.abs(n) > 16384) || bounds[2] <= 0 || bounds[3] <= 0) throw new Error('A finite positive viewBox is required');
  if (bounds[2] !== bounds[3]) throw new Error('Icon viewBox must be square');
  const pending = [{ node: root, depth: 0 }]; let count = 0;
  while (pending.length) {
    const { node, depth } = pending.pop();
    if (++count > 1500 || depth > 32) throw new Error('SVG is too complex');
    if (node.nodeType === 3) { if (node.data.trim()) throw new Error('Icon SVG must use geometry, not embedded text'); continue; }
    if (node.nodeType === 8) { node.parentNode.removeChild(node); continue; }
    if (node.nodeType !== 1 || !elements.has(node.localName) || (node.namespaceURI && node.namespaceURI !== 'http://www.w3.org/2000/svg')) throw new Error('Unsupported SVG element');
    for (const attribute of Array.from(node.attributes)) {
      if (!attributes.has(attribute.name)) throw new Error('Unsupported SVG attribute: ' + attribute.name);
      const value = attribute.value;
      if (/url\s*\(/i.test(value) && !/^url\(#[A-Za-z][\w-]{0,63}\)$/.test(value)) throw new Error('Only local SVG references are allowed');
      if (/javascript:|data:|file:|https?:|@import|\\/i.test(value) && attribute.name !== 'xmlns') throw new Error('External SVG content is not allowed');
      if (attribute.name === 'id' && !/^[A-Za-z][\w-]{0,63}$/.test(value)) throw new Error('Invalid SVG id');
      if (attribute.name === 'xmlns' && value !== 'http://www.w3.org/2000/svg') throw new Error('Invalid SVG namespace');
    }
    for (const child of Array.from(node.childNodes)) pending.push({ node: child, depth: depth + 1 });
  }
  root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  root.setAttribute('width', String(bounds[2])); root.setAttribute('height', String(bounds[3]));
  return new XMLSerializer().serializeToString(document);
}

export async function renderSvgIcon(data, { svg, name = 'Vector icon', sizes = [128, 256, 512] }) {
  if (!Array.isArray(sizes) || !sizes.length || sizes.length > 4 || sizes.some(n => ![64, 128, 256, 512, 1024].includes(n))) throw new Error('Choose 1–4 icon sizes from 64,128,256,512,1024');
  const source = sanitizeSvg(svg), id = randomUUID(), folder = path.join(data, 'assets', id);
  await fs.mkdir(folder, { recursive: true }); await fs.writeFile(path.join(folder, 'icon.svg'), source);
  for (const size of new Set([...sizes, 512])) {
    const png = new Resvg(source, { fitTo: { mode: 'width', value: size }, font: { loadSystemFonts: false } }).render().asPng();
    await fs.writeFile(path.join(folder, `icon-${size}.png`), png);
    if (size === 512) await fs.writeFile(path.join(folder, 'preview.png'), png);
  }
  const metadata = { kind: 'svg', label: String(name).slice(0, 100), sizes: [...new Set(sizes)] };
  await fs.writeFile(path.join(folder, 'asset.json'), JSON.stringify(metadata, null, 2));
  return { job_id: id, folder, files: await fs.readdir(folder), ...metadata, import: 'SVG is editable source. Roblox ImageLabel requires an uploaded PNG asset; use native geometry or ViewportFrame when no image asset is wanted.' };
}
