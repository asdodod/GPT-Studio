// Consume only the public summary channel. Raw content/textDelta is never read or forwarded.
const MAX_TEXT=16000, MAX_PARTS=64;
const cleanParts=parts=>Array.isArray(parts)?parts.slice(0,MAX_PARTS).map(p=>typeof p==='string'?p.slice(0,MAX_TEXT):''):[];
export class ReasoningSummaryStream {
 constructor(emit,{interval=180}={}){this.emit=emit;this.interval=interval;this.items=new Map();this.dirty=new Set();this.timer=null;}
 entry(id){if(typeof id!=='string'||!id)return null;if(!this.items.has(id))this.items.set(id,{id,parts:[]});return this.items.get(id);}
 snapshot(entry,status='inProgress'){return {id:entry.id,type:'reasoning',text:entry.parts.join('\n\n').slice(0,MAX_TEXT),status};}
 started(item){const entry=this.entry(item.id);if(!entry)return;entry.parts=cleanParts(item.summary);}
 delta({itemId,summaryIndex,delta}){
  if(!Number.isInteger(summaryIndex)||summaryIndex<0||summaryIndex>=MAX_PARTS||typeof delta!=='string')return;
  const entry=this.entry(itemId);if(!entry)return;
  const remaining=MAX_TEXT-entry.parts.reduce((n,p)=>n+(p?.length||0)+2,0);
  if(remaining<=0)return;
  entry.parts[summaryIndex]=(entry.parts[summaryIndex]||'')+delta.slice(0,remaining);
  this.dirty.add(itemId);
  if(!this.timer)this.timer=setTimeout(()=>this.flush(),this.interval);
 }
 flush(){clearTimeout(this.timer);this.timer=null;for(const id of this.dirty){const entry=this.items.get(id);if(entry)this.emit({type:'reasoning.updated',item:this.snapshot(entry)});}this.dirty.clear();}
 completed(item,status='completed'){
  const entry=this.entry(item.id);if(!entry)return;
  // Completed items are authoritative, including an explicitly empty summary.
  if(Array.isArray(item.summary))entry.parts=cleanParts(item.summary);
  this.dirty.delete(item.id);this.items.delete(item.id);
  this.emit({type:'item.completed',item:this.snapshot(entry,status)});
 }
 finish(status){clearTimeout(this.timer);this.timer=null;for(const entry of [...this.items.values()])this.completed({id:entry.id},status);this.dirty.clear();}
}
