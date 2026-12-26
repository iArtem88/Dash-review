import {t,language} from './i18n.js';

export function checksView(checks,escape) {
    return checks.map(c=>{
        const provenance=t('check.'+(c.origin==='author'?'author':c.origin==='imported'?'imported':'requested'));
        const details=[provenance];
        if(c.revision)details.push(c.revision.startsWith('worktree-')?t('check.worktree',{id:c.revision.slice(9,21)}):c.revision.slice(0,12));
        if(c.run)details.push(c.run);
        if(c.observedAt)details.push(c.observedAt);
        const summary=c.applicability==='stale'?t('check.outcome',{outcome:t('check.'+c.outcome).toLocaleLowerCase(language())}):c.note;
        return '<section class="testResult"><small>'+details.map(escape).join(' · ')+'</small>'+
            '<strong>'+escape(c.name)+'</strong>'+(c.scope?'<code>'+escape(c.scope)+'</code>':'')+
            '<span class="'+(['failed','error','invalid'].includes(c.status)?'negative':'')+'">'+escape(t('check.'+c.status))+'</span>'+
            (summary?'<small>'+escape(summary)+'</small>':'')+'</section>';
    }).join('');
}

// One line about the list of checks, for the header and for the heading of that list in the Summary. It counts
// the checks themselves, whoever reported them: the verdict of the Summary counts criteria instead.
// `short` is the same count for a narrow header, `sign` the icon that goes with it.
export function checkSummary(checks) {
    const total=checks.length;
    const problems=checks.filter(c=>['invalid','error','failed'].includes(c.status)).length;
    if(problems)return {label:t('checks.problems',{count:problems,total}),short:problems+'/'+total,sign:'cross',problem:true};
    const absent=checks.filter(c=>['stale','missing'].includes(c.status)).length;
    if(absent)return {label:t('checks.unconfirmed',{count:absent,total}),short:absent+'/'+total,sign:'ask',problem:false};
    return {label:t('checks.count',{count:total}),short:String(total),sign:'check',problem:false};
}
