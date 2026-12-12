// Tool payloads occasionally wrap an MCP image inside serialized JSON text.
// Keep useful metadata in history, never its inline binary representation.
export function compactToolText(value=''){
 if(typeof value!=='string')return '';
 if(!/"type"\s*:\s*"(?:image|audio)"|data:(?:image|audio)\//i.test(value))return value;
 if(value.length<=24*1024*1024){
  try{return JSON.stringify(JSON.parse(value),(_key,item)=>{
   if(item&&typeof item==='object'&&['image','audio'].includes(item.type)&&typeof item.data==='string'){
    const {data,...metadata}=item;return {...metadata,data:`[${item.type} data omitted]`};
   }
   if(typeof item==='string'&&/^data:(?:image|audio)\/[^;,]+;base64,/i.test(item))return '[inline media omitted]';
   return item;
  });}catch{}
 }
 // Old entries may end halfway through the base64 because their detail was capped.
 return value.replace(/("data"\s*:\s*")[A-Za-z0-9+/=\r\n]{128,}/g,'$1[media data omitted]').replace(/data:(?:image|audio)\/[^;,\s]+;base64,[A-Za-z0-9+/=\r\n]+/gi,'[inline media omitted]');
}
