function load(storage,key){
    try {return JSON.parse(storage.getItem(key))} catch {return null}
}

// The library page is served without the player's catalogue, so the words both
// pages share live here. web/i18n.js merges them into its dictionaries.
export const historyWords={
    en:{'phase.brief':'Task','phase.result':'Result','phase.both':'Task and result',
        'worktree':'Working copy','thread.unread':'New reply','thread.count':'Threads · {count}',
        'summary.title':'Summary','outcome.confirmed':'Confirmed by a test · {count}',
        'outcome.problems':'Needs attention · {count}','outcome.unverified':'Not verified · {count}'},
    ru:{'phase.brief':'Задача','phase.result':'Результат','phase.both':'Задача и результат',
        'worktree':'Рабочая копия','thread.unread':'Новый ответ','thread.count':'Веток · {count}',
        'summary.title':'Итог','outcome.confirmed':'Подтверждено тестом · {count}',
        'outcome.problems':'Требует внимания · {count}','outcome.unverified':'Не проверено · {count}'},
    uk:{'phase.brief':'Завдання','phase.result':'Результат','phase.both':'Завдання і результат',
        'worktree':'Робоча копія','thread.unread':'Нова відповідь','thread.count':'Гілок · {count}',
        'summary.title':'Підсумок','outcome.confirmed':'Підтверджено тестом · {count}',
        'outcome.problems':'Потребує уваги · {count}','outcome.unverified':'Не перевірено · {count}'}
};

// The outcome of a walkthrough in three numbers, as the catalogue carries it: what a test confirmed, what needs
// attention and what nobody verified. Only the numbers above zero are returned. Older files have no outcome.
export const outcomeKinds=['confirmed','problems','unverified'];
function outcomeOf(summary,words) {
    const counts=summary?.outcome;
    if(!counts||typeof counts!=='object')return [];
    return outcomeKinds.filter(kind=>Number.isInteger(counts[kind])&&counts[kind]>0)
        .map(kind=>({kind,count:counts[kind],label:words['outcome.'+kind].replace('{count}',counts[kind])}));
}

// Progress is local to a tab. Do not send discussion text to the catalog.
export function historyItem(item,storage,lang='en') {
    const code=Object.hasOwn(historyWords,lang)?lang:'en',words=historyWords[code];
    const {summary:s,name}=item;
    const date=new Date(item.updatedAt).toLocaleDateString(code);
    if(!s)return {title:name.slice(0,-5),context:date,progress:''};
    const context=[s.project,s.task!==s.project?s.task:null,s.worktree?words.worktree:null].filter(Boolean).join(' · ');
    const t=load(storage,'dash-review.position.'+s.id);
    const position=t && ['brief','result'].includes(t.phase) && Number.isInteger(t.index) &&
        t.index>=0 && t.index<s[t.phase] && Number.isFinite(t.p) && t.p>=0 && t.p<=1;
    const stage=words[t?.phase==='brief'?'phase.brief':'phase.result'];
    const progress=position ? stage+' · '+(t.index+1)+' / '+s[t.phase] :
        words[s.brief&&s.result?'phase.both':s.brief?'phase.brief':'phase.result'];
    const threads=load(storage,'dash-review.branches.'+s.id);
    const count=Array.isArray(threads)?threads.length:0;
    const unread=count && threads.some(thread=>thread?.unread);
    return {title:s.title,context,started:!!position,threads:count,outcome:outcomeOf(s,words),
        progress:progress+(count?' · '+(unread?words['thread.unread']:words['thread.count'].replace('{count}',count)):''),date};
}
