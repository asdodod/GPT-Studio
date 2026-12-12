// Read-only aggregate analysis. Never deserialize scripts, asset URLs or scene coordinates.
// Binary layout reference: https://github.com/rojo-rbx/rbx-dom/blob/master/docs/binary.md
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zstdDecompressSync } from 'node:zlib';

const budget=64*1024*1024;
function text(buffer,offset){const n=buffer.readUInt32LE(offset);if(n>buffer.length-offset-4)throw new Error('Invalid string');return [buffer.toString('utf8',offset+4,offset+4+n),offset+4+n];}
function columns(buffer,count,offset=0){if(offset+4*count>buffer.length)throw new Error('Invalid numeric column');return Array.from({length:count},(_,i)=>((buffer[offset+i]*0x1000000)+(buffer[offset+count+i]<<16)+(buffer[offset+2*count+i]<<8)+buffer[offset+3*count+i])>>>0);}
export function floats(buffer,count,offset=0){return columns(buffer,count,offset).map(n=>{const b=Buffer.alloc(4);b.writeUInt32LE(((n>>>1)|(n<<31))>>>0);return b.readFloatLE();});}
function lz4(source,length){const out=Buffer.alloc(length);let i=0,p=0;while(i<source.length){const token=source[i++];let size=token>>>4;if(size===15){let b;do{if(i>=source.length)throw new Error('Bad LZ4');b=source[i++];size+=b;}while(b===255);}if(i+size>source.length||p+size>length)throw new Error('LZ4 literal budget');source.copy(out,p,i,i+size);i+=size;p+=size;if(i===source.length)break;if(i+2>source.length)throw new Error('Bad LZ4 offset');const distance=source.readUInt16LE(i);i+=2;if(!distance||distance>p)throw new Error('Bad LZ4 distance');let match=(token&15)+4;if((token&15)===15){let b;do{if(i>=source.length)throw new Error('Bad LZ4 match');b=source[i++];match+=b;}while(b===255);}if(p+match>length)throw new Error('LZ4 match budget');for(let k=0;k<match;k++)out[p+k]=out[p+k-distance];p+=match;}if(p!==length)throw new Error('LZ4 length mismatch');return out;}
const increment=(counter,key,n=1)=>{counter[key]=(counter[key]||0)+n;};
const sorted=counter=>Object.fromEntries(Object.entries(counter).sort((a,b)=>b[1]-a[1]));
const median=values=>{const s=values.filter(Number.isFinite).sort((a,b)=>a-b);return s.length?s[Math.floor(s.length/2)]:null;};
export async function analyze(file){
 const input=await fs.readFile(file);if(input.length>budget||input.length<32||input.subarray(0,14).toString('hex')!=='3c726f626c6f782189ff0d0a1a0a'||input.readUInt16LE(14)!==0)throw new Error('Expected bounded binary RBXL v0');
 const classes=new Map(),chunks=[],classCounts={};let offset=32,expanded=0;
 while(offset+16<=input.length){const tag=input.toString('ascii',offset,offset+4),compressed=input.readUInt32LE(offset+4),length=input.readUInt32LE(offset+8);offset+=16;expanded+=length;if(length>budget||expanded>budget||offset+(compressed||length)>input.length)throw new Error('Chunk budget exceeded');const data=input.subarray(offset,offset+(compressed||length));offset+=data.length;if(tag==='END\0')break;
  // Shared strings may contain source or embedded mesh data. Do not inspect them.
  if(!['INST','PROP'].includes(tag))continue;
  const body=compressed?(data.subarray(0,4).equals(Buffer.from([0x28,0xb5,0x2f,0xfd]))?zstdDecompressSync(data,{maxOutputLength:length}):lz4(data,length)):data;
  if(body.length!==length)throw new Error('Chunk length mismatch');
  if(tag==='INST'){const id=body.readUInt32LE(0),[name,end]=text(body,4),count=body.readUInt32LE(end+1);classes.set(id,{name,count});increment(classCounts,name,count);}else chunks.push(body);
 }
 if([...classes.values()].reduce((sum,c)=>sum+c.count,0)!==input.readUInt32LE(20))throw new Error('Instance count mismatch');
 const materials={},palette={},thin=[],middle=[],long=[],lighting={},tiling={},booleanCounts={},names={},shapes={};let textures=0,scripts=0;
 const geometry=new Set(['Part','MeshPart','WedgePart','CornerWedgePart','UnionOperation','TrussPart','NegateOperation']);
 for(const body of chunks){const cls=classes.get(body.readUInt32LE(0));if(!cls)throw new Error('Unknown class ID');const [property,p]=text(body,4),type=body[p],bytes=body.subarray(p+1),n=cls.count;
  if(property==='Source'){scripts+=n;continue;}
  if(geometry.has(cls.name)&&property==='Material'&&type===0x12)for(const v of columns(bytes,n))increment(materials,v);
  if(geometry.has(cls.name)&&['Size','size'].includes(property)&&type===0x0e){const xyz=[0,1,2].map(i=>floats(bytes,n,i*4*n));for(let i=0;i<n;i++){const s=xyz.map(a=>a[i]).sort((a,b)=>a-b);if(s.every(v=>Number.isFinite(v)&&v>0)){thin.push(s[0]);middle.push(s[1]);long.push(s[2]);}}}
  if(geometry.has(cls.name)&&property==='Color3uint8'&&type===0x1a){if(bytes.length<3*n)throw new Error('Invalid colors');for(let i=0;i<n;i++){const rgb=[bytes[i],bytes[n+i],bytes[2*n+i]].map(v=>Math.min(255,Math.round(v/32)*32));increment(palette,'#'+rgb.map(v=>v.toString(16).padStart(2,'0')).join(''));}}
  if(geometry.has(cls.name)&&['Anchored','CanCollide','CastShadow'].includes(property)&&type===2){const previous=booleanCounts[property]||{true:0,total:0};booleanCounts[property]={true:previous.true+[...bytes.subarray(0,n)].filter(Boolean).length,total:previous.total+n};}
  if(['Shape','shape','MeshType'].includes(property)&&type===0x12)for(const value of columns(bytes,n))increment(shapes,cls.name+'.'+property+':'+value);
  if(geometry.has(cls.name)&&property==='Name'&&type===1){let cursor=0;for(let i=0;i<n;i++){const [name,end]=text(bytes,cursor);cursor=end;if(/^[A-Za-z _-]{1,40}$/.test(name))increment(names,name);}}
  if(cls.name==='Texture'&&['StudsPerTileU','StudsPerTileV'].includes(property)&&type===4)tiling[property]={median:median(floats(bytes,n)),count:n};
  if(['Texture','Decal','SurfaceAppearance'].includes(cls.name)&&['Texture','ColorMap'].includes(property))textures+=n; // Counts only; never read IDs.
  if(['Lighting','Atmosphere','BloomEffect','ColorCorrectionEffect','PointLight','SurfaceLight','SpotLight'].includes(cls.name)&&['Brightness','Range','Angle','ExposureCompensation','ClockTime','FogStart','FogEnd','Density','Haze','Glare','Intensity','Threshold','Contrast','Saturation'].includes(property)&&[4,5].includes(type)){const values=type===4?floats(bytes,n):Array.from({length:n},(_,i)=>bytes.readDoubleLE(i*8));lighting[cls.name+'.'+property]={median:median(values),count:n};}
 }
 return {source:path.basename(file),format:'binary RBXL v0',scope:'Whole file, not an isolated tunnel selection. Geometry/material statistics plus supplied screenshot; no script execution, asset extraction or scene reconstruction.',instances:input.readUInt32LE(20),classes:sorted(classCounts),geometryInstances:[...geometry].reduce((s,k)=>s+(classCounts[k]||0),0),materialEnums:sorted(materials),shapes:sorted(shapes),coarsePalette:sorted(palette),sizeStatistics:{count:thin.length,medianSortedDimensions:[median(thin),median(middle),median(long)],atMostQuarterStud:thin.filter(v=>v<=.25).length,atMostHalfStud:thin.filter(v=>v<=.5).length},partFlags:booleanCounts,commonGeometryNames:sorted(names),texturePropertyCount:textures,textureTiling:tiling,lighting,scriptsSkipped:scripts};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){const report=await analyze(process.argv[2]);if(process.argv[3])await fs.writeFile(process.argv[3],JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));}
