function load(storage,key){
    try {return JSON.parse(storage.getItem(key))} catch {return null}
}

// Progress is local to a tab. Do not send discussion text to the catalog.
export function historyItem(item,storage) {
    const {summary:s,name}=item;
    const date=new Date(item.updatedAt).toLocaleDateString('ru-RU');
    if(!s)return {title:name.slice(0,-5),context:date,progress:''};
    const context=[s.project,s.task!==s.project?s.task:null,s.worktree?'Рабочая копия':null].filter(Boolean).join(' · ');
    const t=load(storage,'dash-review.position.'+s.id);
    const position=t && ['brief','result'].includes(t.phase) && Number.isInteger(t.index) &&
        t.index>=0 && t.index<s[t.phase] && Number.isFinite(t.p) && t.p>=0 && t.p<=1;
    const stage=t?.phase==='brief'?'Задача':'Результат';
    const progress=position ? stage+' · '+(t.index+1)+' / '+s[t.phase] :
        s.brief&&s.result?'Задача и результат':s.brief?'Задача':'Результат';
    const threads=load(storage,'dash-review.branches.'+s.id);
    const count=Array.isArray(threads)?threads.length:0;
    const unread=count && threads.some(thread=>thread?.unread);
    return {title:s.title,context,started:!!position,threads:count,progress:progress+(count?' · '+(unread?'Новый ответ':'Веток · '+count):''),date};
}
