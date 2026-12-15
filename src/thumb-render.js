import { createCanvas, GlobalFonts, loadImage, Path2D } from '@napi-rs/canvas';
import fs from 'node:fs/promises';
import path from 'node:path';
import psd from 'ag-psd';
import sharp from 'sharp';
import {digest} from './thumb-library.js';

const n=(v,d,min,max)=>Number.isFinite(v)?Math.min(max,Math.max(min,v)):d;
const color=(s,d='#ffffff')=>/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(s)?s:d;
export const size=f=>f==='icon'?[512,512]:[1920,1080];
export const media=(dir,id)=>{
  if(!/^[a-f0-9]{20}$/.test(id))throw Error('Invalid asset');
  return path.join(dir,'media',id);
};
export async function keep(dir,bytes){
  const id=digest(bytes);
  await fs.mkdir(path.join(dir,'media'),{recursive:true});
  await fs.writeFile(media(dir,id),bytes);
  return id;
}
export function chroma(p,key,tolerance=62){
  const rgb=color(key,'#00ff00').slice(1).match(/../g).map(x=>parseInt(x,16));
  const k=rgb.indexOf(Math.max(...rgb)),j=(k+1)%3,l=(k+2)%3;
  for(let i=0;i<p.length;i+=4){
    const delta=p[i+k]-Math.max(p[i+j],p[i+l]);
    let matte=delta/Math.max(10,tolerance);
    if(rgb[k]-Math.max(rgb[l],rgb[j])<60)matte=1-Math.hypot(p[i]-rgb[0],p[i+1]-rgb[1],p[i+2]-rgb[2])/tolerance;
    if(matte>.07){
      p[i+3]*=Math.max(0,1-(matte-.07)/.93);
      if(delta>0)p[i+k]-=delta;
    }
  }
}
function fill(c,l,x,y,w,h){
  if(!Array.isArray(l.gradient)||l.gradient.length<2)return color(l.color);
  const t=l.radial?c.createRadialGradient(x+w/2,y+h/2,0,x+w/2,y+h/2,w/2):c.createLinearGradient(x,y,x+(l.horizontal?w:0),y+(l.horizontal?0:h));
  const stops=l.gradient.slice(0,10);
  stops.forEach((s,i)=>t.addColorStop(i/(stops.length-1),color(s)));
  return t;
}
function effects(input,l){
  const {width:w,height:h}=input,canvas=createCanvas(w,h),c=canvas.getContext('2d');
  const stroke=Math.round(n(l.outline,0,0,48));
  if(stroke){
    const count=12+stroke;
    for(let i=0;i<count;i++){
      let angle=2*Math.PI*i/count;
      c.drawImage(input,Math.round(stroke*Math.cos(angle)),Math.round(stroke*Math.sin(angle)));
    }
    c.globalCompositeOperation='source-in';c.fillStyle=color(l.stroke,'#10121b');c.fillRect(0,0,w,h);
    c.globalCompositeOperation='source-over';
  }
  c.drawImage(input,0,0);
  if(l.inner){
    const inv=createCanvas(w,h),d=inv.getContext('2d');
    d.fillStyle=color(l.inner.color,'#000000b0');d.fillRect(0,0,w,h);
    d.globalCompositeOperation='destination-out';d.drawImage(input,0,0);
    c.save();c.globalCompositeOperation='source-atop';c.filter='blur('+n(l.inner.blur,12,0,100)+'px)';
    c.drawImage(inv,n(l.inner.x,0,-200,200),n(l.inner.y,6,-200,200));c.restore();
  }
  if(!l.shadow&&!l.glow&&!l.motion)return canvas;
  const dst=createCanvas(w,h),g=dst.getContext('2d');
  for(const [effect,defaultColor,dy] of [[l.glow,'#fff09e',0],[l.shadow,'#00000088',12]]){
    if(!effect)continue;
    g.save();g.shadowColor=color(effect.color,defaultColor);g.shadowBlur=n(effect.blur,24,0,160);
    g.shadowOffsetX=n(effect.x,0,-500,500);g.shadowOffsetY=n(effect.y,dy,-500,500);
    g.drawImage(canvas,0,0);g.restore();
  }
  if(l.motion){
    g.globalAlpha=.08;
    for(let i=1;i<=16;i++)g.drawImage(canvas,n(l.motion.x,-90,-600,600)*i/16,n(l.motion.y,0,-600,600)*i/16);
    g.globalAlpha=1;
  }
  g.drawImage(canvas,0,0);
  return dst;
}
async function layer(dir,l,W,H,warnings){
  const canvas=createCanvas(W,H),c=canvas.getContext('2d');
  const x=n(l.x,W/2,-W*3,W*3),y=n(l.y,H/2,-H*3,H*3);
  let w=n(l.width,W,1,W*5),h=n(l.height,H,1,H*5),type;
  c.save();c.translate(x,y);c.rotate(n(l.rotation,0,-3600,3600)*Math.PI/180);
  if(l.brightness!=null||l.contrast!=null||l.saturation!=null||l.blur)c.filter='brightness('+n(l.brightness,1,0,4)+') contrast('+n(l.contrast,1,0,4)+') saturate('+n(l.saturation,1,0,5)+') blur('+n(l.blur,0,0,90)+'px)';
  if(l.type==='image'){
    const img=await loadImage(await fs.readFile(media(dir,l.source)));
    const work=createCanvas(img.width,img.height),g=work.getContext('2d');
    if(l.mask)g.clip(new Path2D(String(l.mask)));
    g.drawImage(img,0,0);
    if(l.key){
      const data=g.getImageData(0,0,img.width,img.height);
      chroma(data.data,l.key,n(l.tolerance,82,5,255));g.putImageData(data,0,0);
    }
    if(l.tint&&/^#[0-9a-f]{6}$/i.test(l.tint)){
      g.globalCompositeOperation='source-in';
      g.fillStyle=l.tint;
      g.fillRect(0,0,img.width,img.height);
    }
    if(l.maskSource){
      g.globalCompositeOperation='destination-in';g.drawImage(await loadImage(await fs.readFile(media(dir,l.maskSource))),0,0,img.width,img.height);
    }
    if(l.cover)w=Math.max(W,H*img.width/img.height);
    else if(!l.width)w=Math.min(W,H*img.width/img.height);
    h=w*img.height/img.width;
    const p=n(l.perspective,0,-.85,.85);
    if(p){
      for(let i=0;i<img.height;i+=2){
        const rw=w*(1+p*(i/img.height-.5));
        c.drawImage(work,0,i,img.width,2,-rw/2,h*(i/img.height-.5),rw,2*h/img.height+.6);
      }
    }else c.drawImage(work,-w/2,-h/2,w,h);
  }else if(l.type==='text'){
    const text=String(l.text||'').slice(0,180);
    const font=l.fontSource||String(l.font||'Arial').replace(/[^\p{L}\p{N} _-]/gu,'');
    if(l.fontSource&&!GlobalFonts.has(font))GlobalFonts.register(await fs.readFile(media(dir,font)),font);
    if(!GlobalFonts.has(font))warnings.push(l.id+': missing font '+font);
    let px=n(l.size,Math.round(H*.14),6,900);
    const set=()=>{c.font=(l.bold===false?'':l.heavy?'900 ':'bold ')+px+'px "'+font+'"';};
    set();px*=Math.min(1,w/Math.max(1,c.measureText(text).width));set();
    const m=c.measureText(text);w=m.width;h=m.actualBoundingBoxAscent+m.actualBoundingBoxDescent;
    const baseline=(m.actualBoundingBoxAscent-m.actualBoundingBoxDescent)/2;
    c.fillStyle=fill(c,l,-w/2,-h/2,w,h);c.fillText(text,-w/2,baseline);
    if(!text.trim()||h<H*.06)warnings.push(l.id+': text may disappear at feed size');
    if(!l.rotation&&!l.gradient&&!l.outline&&!l.glow&&!l.shadow&&!l.blur&&!l.motion&&!l.inner&&!l.fontSource&&!l.brightness&&!l.contrast&&!l.saturation){
      const s=color(l.color);
      if(s.length===7)type={text,transform:[1,0,0,1,x-w/2,y+baseline],style:{font:{name:font==='Arial'?(l.bold===false?'ArialMT':'Arial-BoldMT'):font},fontSize:px,fillColor:{r:parseInt(s.slice(1,3),16),g:parseInt(s.slice(3,5),16),b:parseInt(s.slice(5),16)}}};
    }
  }else{
    c.fillStyle=fill(c,l,-w/2,-h/2,w,h);
    if(l.type==='ellipse'){c.beginPath();c.ellipse(0,0,w/2,h/2,0,0,Math.PI*2);c.fill()}
    else if(l.type==='arrow'){
      c.scale(w/300,h/120);c.fill(new Path2D('M-150 50 Q-44 -88 87 -12 L82 -53 L150 27 L50 48 L72 16 Q-35 -56 -150 50 Z'));
    }else if(l.type==='path')c.fill(new Path2D(String(l.path)));
    else if(l.type==='rect')c.fillRect(-w/2,-h/2,w,h);
    else throw Error('Unsupported layer type');
  }
  c.restore();
  const r=n(l.outline,0,0,48);
  if(x+w/2<0||y+h/2<0||x-w/2>W||y-h/2>H)warnings.push(l.id+': outside frame');
  if(l.type==='text'&&(x<w/2+r||x+w/2+r>W||y<h/2+r||y+h/2+r>H))warnings.push(l.id+': text clipped');
  return {canvas:l.outline||l.glow||l.shadow||l.motion||l.inner?effects(canvas,l):canvas,type,box:{x,y,width:w,height:h}};
}
export async function render(dir,doc,exportPsd=false,interactive=false){
  const planes={};
  const [width,height]=size(doc.format),canvas=createCanvas(width,height),c=canvas.getContext('2d'),children=[],warnings=[],boxes={};
  for(const l of doc.layers){
    if(l.hidden&&!exportPsd)continue;
    const part=await layer(dir,l,width,height,warnings);
    boxes[l.id]=part.box;
    if(interactive&&!l.hidden){
      const mini=createCanvas(width/2,height/2);
      mini.getContext('2d').drawImage(part.canvas,0,0,width/2,height/2);
      planes[l.id]=mini.toBuffer('image/png').toString('base64');
    }
    const blend=['multiply','screen','overlay','lighten','darken','soft-light','hard-light','difference'].includes(l.blend)?l.blend:'normal';
    const opacity=n(l.opacity,1,0,1);
    if(!l.hidden){
      c.globalCompositeOperation=blend==='normal'?'source-over':blend;
      c.globalAlpha=opacity;c.drawImage(part.canvas,0,0);
    }
    if(exportPsd)children.push({name:String(l.name||l.id),canvas:part.canvas,opacity,hidden:!!l.hidden,blendMode:blend.replace('-',' '),...(part.type?{text:part.type}:{})});
  }
  const png=canvas.toBuffer('image/png'),feed=createCanvas(704,254),g=feed.getContext('2d');
  for(const x of [0,352]){
    g.fillStyle=x?'#141414':'#fafafa';g.fillRect(x,0,352,254);
    if(width===height)g.drawImage(canvas,x+112,42,128,128);else g.drawImage(canvas,x+16,16,320,180);
    g.fillStyle=x?'white':'#161616';g.font='bold 16px Arial';g.fillText(doc.title.slice(0,36),x+16,224);
  }
  let layered;
  if(exportPsd){
    layered=psd.writePsdBuffer({width,height,canvas,children},{trimImageData:true});
    const check=psd.readPsd(layered,{skipLayerImageData:true,skipCompositeImageData:true,skipThumbnail:true});
    if(check.children.length!==children.length||check.width!==width||check.height!==height)throw Error('PSD verification failed');
  }
  return {planes,png,feed:feed.toBuffer('image/png'),preview:await sharp(png).resize({width:960,withoutEnlargement:true}).png().toBuffer(),layered,warnings,boxes,width,height};
}
