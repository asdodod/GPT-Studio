import {readFileSync} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
const book=JSON.parse(readFileSync(new URL('../knowledge/building-cases.json',import.meta.url),'utf8'));
const byId=new Map(book.cases.map(entry=>[entry.id,entry]));
if(byId.size!==book.cases.length)throw Error('Duplicate building reference case');
const clone=v=>structuredClone(v);
const normalized=s=>s.normalize('NFKC').toLowerCase().replace(/ё/g,'е');
function ranked(query){
 const q=normalized(query),industrial=/\bscp\b|скп|индустриал|industrial|лаборатор|бункер/.test(q);
 if(/\bmenu\b|\bgui\b|\bhud\b|меню|интерфейс/.test(q)&&!/\bmap\b|\bterrain\b|\broom\b|карт[ауые]|построй|ландшафт|башн|комнат/.test(q))return [];
 const gates={industrial,lighting:/lighting|освещ|свет/.test(q)&&(!industrial||/outdoor|exterior|sky|небо|улич|экстерьер/.test(q)),landscape:/terrain|landscape|природ|ландшафт|рельеф|камн|rock|foliage|растител/.test(q),medieval:/medieval|tower|средневек|башн|крепост|замок/.test(q),foliage:/foliage|leaf|листь|листв|куст|папорот|fern/.test(q)};
 return book.cases.filter(c=>gates[c.gate]).map(c=>({entry:c,score:c.keywords.reduce((s,k)=>s+(q.includes(k)?2:0),0)})).filter(v=>v.score>0).sort((a,b)=>b.score-a.score||a.entry.id.localeCompare(b.entry.id));
}
export function buildingReferenceContext(query=''){
 if(typeof query!=='string')throw Error('Reference query must be text');
 const selected=ranked(query.slice(-12000)).slice(0,2).map(({entry:c})=>({id:c.id,title:c.title,style:c.style,evidence:c.source.evidence,apply:c.apply,limits:c.limits}));
 if(!selected.length)return '';
 return '\n# Relevant construction reference cases\n'+book.scope+'\n'+JSON.stringify(selected)+'\nUse studio_assets.building_reference for the exact case and optional installed reference image. An unread/unavailable image is not visual evidence. Apply the method to an original design, not the source geometry.\n';
}
export async function buildingReference(data,{case_id,query,image}={}){
 if(case_id!==undefined&&query!==undefined)throw Error('Choose case_id or query');
 if(query!==undefined&&(typeof query!=='string'||query.length>2000))throw Error('query must contain at most 2000 characters');
 if(image!==undefined&&!case_id)throw Error('image needs an exact case_id');
 if(case_id!==undefined&&!byId.has(case_id))throw Error('Unknown case_id. Read the building_reference catalog.');
 const summary=c=>({id:c.id,title:c.title,kind:c.kind,style:c.style,evidence:c.source.evidence});
 if(!case_id)return {report:{reviewed:book.reviewed,scope:book.scope,source_groups:book.source_groups,...(query!==undefined?{matches:ranked(query).slice(0,3).map(({entry})=>summary(entry))}:{cases:book.cases.map(summary)}),next:'Read one relevant case_id; optional image must name a listed private reference view. No source assets are inserted.'}};
 const entry=clone(byId.get(case_id)),report={reviewed:book.reviewed,scope:book.scope,case:entry};
 if(image===undefined)return {report};
 const view=entry.images.find(v=>v.name===image);if(!view)throw Error('Choose one of this case\'s listed image names');
 const base=path.join(data,'references','images');
 // MSIX may redirect a regular AppData subdirectory into LocalCache. Reject
 // directory/file links rather than assuming physical realpath prefixes match.
 if(!/^[a-z0-9-]+\.png$/.test(view.file))throw Error('Invalid reference image name');
 const file=path.join(base,view.file);let stat;
 try{
  for(const dir of [path.join(data,'references'),base]){const d=await fs.lstat(dir);if(d.isSymbolicLink()||!d.isDirectory())throw Error('Reference cache must use regular private directories');}
  stat=await fs.lstat(file);
 }catch(e){if(e.code==='ENOENT')return {report:{...report,image_status:'not_installed',note:'Private reference image is unavailable in this installation; the case text is not a viewed image.'}};throw e;}
 if(stat.isSymbolicLink()||!stat.isFile()||stat.size>8*1024*1024)throw Error('Reference PNG must be a regular file and not too large');
 const png=await fs.readFile(file);if(!png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw Error('Reference image is not PNG');
 return {report:{...report,image_status:'provided',image_name:image,image_caption:view.caption},png};
}
