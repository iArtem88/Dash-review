// Keep the question at the same point in the phrase when the voice changes.
export function when(thread,voices,speaker){
 const ends=voices[speaker][thread.phase].ends;
 const start=ends[thread.index-1]??0;
 return start+thread.p*(ends[thread.index]-start);
}
export function clusters(entries,width){
 const groups=[];
 for(const point of [...entries].sort((a,b)=>a.ratio-b.ratio)){
  const last=groups.at(-1);
  if(last&&(point.ratio-last.ratio)*width<31){
   last.threads.push(point.thread);
  }else groups.push({ratio:point.ratio,threads:[point.thread]});
 }
 return groups;
}
export function loadThreads(key,steps,files){
 try{
  const items=JSON.parse(sessionStorage.getItem(key)??'[]');
  if(!Array.isArray(items))return [];
  const validFile=id=>files.some(f=>f.id===id);
  return items.filter(t=>t&&typeof t.id==='string'&&/^[a-z0-9]+$/.test(t.id)&&
    ['brief','result'].includes(t.phase)&&Number.isInteger(t.index)&&steps[t.phase][t.index]&&
    (validFile(t.view)||(['clip','page'].includes(t.view)&&steps[t.phase][t.index].target.screen))&&
    Number.isFinite(t.p)&&t.p>=0&&t.p<=1&&['before','after','diff'].includes(t.version)&&
    Array.isArray(t.messages)&&t.messages.length&&t.messages.every(m=>m&&['me','reply'].includes(m.by)&&
      typeof m.text==='string'));
 }catch{return []}
}
