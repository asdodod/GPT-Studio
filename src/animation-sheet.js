import fs from 'node:fs/promises';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';

export async function animationSheet(folder, review) {
 const frames=review?.frames;
 if(!Array.isArray(frames)||frames.length<4||frames.length>12)throw new Error('Animation review needs 4–12 pose images');
 const cells=[];
 for(const [i,f] of frames.entries()){
  if(!/^pose-\d{2}\.png$/.test(f.file)||!Number.isInteger(f.frame)||!Number.isFinite(f.seconds)||![1,2].includes(f.view))throw new Error('Invalid pose capture');
  const bytes=await fs.readFile(path.join(folder,f.file));
  if(bytes.length>2*1024*1024||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw new Error('Invalid bounded pose PNG');
  const col=Math.floor(i/2),row=i%2,x=col*256,y=row*284;
  cells.push(`<image x="${x}" y="${y}" width="256" height="256" href="data:image/png;base64,${bytes.toString('base64')}"/><text x="${x+9}" y="${y+274}" fill="#eeeeee" font-family="sans-serif" font-size="15">f${f.frame} | ${f.seconds.toFixed(3)}s | view ${f.view}</text>`);
 }
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(frames.length/2)*256}" height="568"><rect width="100%" height="100%" fill="#20252d"/>${cells.join('')}</svg>`;
 const png=new Resvg(svg).render().asPng();
 await fs.writeFile(path.join(folder,'poses.png'),png);
 return png;
}
