const labels={
    passed:'Пройден',failed:'Не пройден',error:'Ошибка выполнения',skipped:'Пропущен',
    stale:'Другая версия кода',missing:'Нет отчёта по тесту',invalid:'Не совпадает тест'
};

export function checksView(checks,escape) {
    return checks.map(c=>{
        const imported=c.origin==='imported';
        const provenance=c.origin==='author'?'Со слов автора':imported?'Импорт из отчёта':'Запрошенная проверка';
        const details=[provenance];
        if(c.revision)details.push(c.revision.startsWith('worktree-')?'Рабочая копия '+c.revision.slice(9,21):c.revision.slice(0,12));
        if(c.run)details.push(c.run);
        if(c.observedAt)details.push(c.observedAt);
        const summary=c.applicability==='stale'?'Для той версии — '+labels[c.outcome].toLowerCase():c.note;
        return '<section class="testResult"><small>'+details.map(escape).join(' · ')+'</small>'+
            '<strong>'+escape(c.name)+'</strong>'+(c.scope?'<code>'+escape(c.scope)+'</code>':'')+
            '<span class="'+(['failed','error','invalid'].includes(c.status)?'negative':'')+'">'+labels[c.status]+'</span>'+
            (summary?'<small>'+escape(summary)+'</small>':'')+'</section>';
    }).join('');
}

export function checkSummary(checks) {
    const problems=checks.filter(c=>['invalid','error','failed'].includes(c.status)).length;
    if(problems)return {label:'Ошибки · '+problems,problem:true};
    const absent=checks.filter(c=>['stale','missing'].includes(c.status)).length;
    if(absent)return {label:'Без подтверждения · '+absent,problem:false};
    return {label:'Проверки · '+checks.length,problem:false};
}
