// ASCII-only Luau expression: survives a legacy shell encoding boundary.
export function textLiteral({ text } = {}) {
 if (typeof text !== 'string' || text.length > 8192) throw new Error('Text must be a string of at most 8192 UTF-16 units');
 const points = Array.from(text, char => char.codePointAt(0));
 if (points.some(point => point >= 0xd800 && point <= 0xdfff)) throw new Error('Text contains an unpaired surrogate');
 const chunks = [];
 for (let i=0;i<points.length;i+=80) chunks.push(`utf8.char(${points.slice(i,i+80).join(',')})`);
 const expression = chunks.length===0 ? '""' : chunks.length===1 ? chunks[0] : `table.concat({${chunks.join(',')}})`;
 return { expression, codepoints: points.length, utf8Bytes: Buffer.byteLength(text,'utf8'), status: 'expression_only', verification: 'Assign this expression through an actual Studio tool, read back Text and compare exactly. No label has been changed.' };
}
