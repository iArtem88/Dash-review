// The Summary section: what was agreed, what was done, what deviates and what is not verified.
// The statuses are computed by the engine (src/summary.mjs). This file only words and draws them.
import {t} from './i18n.js';
import {checksView,checkSummary} from './checks.js';

// The order of the verdict sentence and of the counters: what holds first, then from the most severe.
export const statuses=['confirmed','failed','differs','partial','missing','unverified'];
// Every status has its own sign, so that it is never told by colour alone.
const marks={confirmed:'check',failed:'cross',differs:'differ',partial:'half',missing:'dash',unverified:'ask'};

// The one-line verdict, built from the counters alone.
export function verdictLine(counts) {
    const parts=statuses.filter(status=>counts[status]).map(status=>t('summary.part.'+status,{count:counts[status]}));
    const line=[counts.criteria?t('summary.criteria',{count:counts.criteria})+': '+parts.join(', '):t('summary.noCriteria')];
    if(counts.outside)line.push(t('summary.outside',{count:counts.outside}));
    if(counts.outsideFailed)line.push(t('summary.outsideFailed',{count:counts.outsideFailed}));
    if(counts.unexplained)line.push(t('summary.unexplained',{count:counts.unexplained}));
    return line.join(' · ');
}

// What a result chapter says for itself: the outcome of its check or the verdict of its author.
// `note` is the hint of the chapter's file. The engine fills an absent `detail` with that hint or with the
// text of the chapter, and neither is a caveat of the author: then the verdict stands alone.
function chapterState(step,checks,note) {
    if(step.check){
        const check=checks.find(c=>c.ref===step.check);
        const state=['failed','error'].includes(check?.status)?'failed':check?.status==='passed'?'confirmed':'unverified';
        return {state,label:t('check.'+(check?.status??'missing'))};
    }
    if(!['partial','differs'].includes(step.verdict))return null;
    const own=step.detail&&step.detail!==step.caption&&step.detail!==note;
    return {state:step.verdict,label:t('summary.status.'+step.verdict),detail:own?step.detail:undefined};
}

export function summaryTools(data,icon,escape) {
    const {outcome,steps,checks}=data;
    const state=step=>chapterState(step,checks,data.files.find(file=>file.id===step.target.id)?.note);
    // A status the viewer does not know is drawn as not verified, never as a class name of its own.
    const sign=(status,label)=>{
        const state=Object.hasOwn(marks,status)?status:'unverified';
        return '<span class="sumState is-'+state+'">'+icon(marks[state])+'<span>'+escape(label)+'</span></span>';
    };
    // A link to a result chapter. `fallback` is the status shown when the chapter has nothing to say for itself.
    function chapter(index,fallback) {
        const step=steps.result[index];
        const own=state(step)??(fallback&&{state:fallback,label:t('summary.status.'+fallback)});
        return '<li><button data-go="'+escape(index)+'" title="'+escape(t('criteria.chapter',{n:index+1}))+'">'+icon(step.check?'checklist':'code')+
            '<span>'+escape(index+1)+' · '+escape(step.label)+'</span></button>'+(own?sign(own.state,own.label):'')+
            (own?.detail?'<p>'+escape(own.detail)+'</p>':'')+'</li>';
    }
    return {
        // The mark of a chapter in the chapter list: only what needs attention.
        flag(step) {
            const own=state(step);
            if(!own||!['failed','partial','differs'].includes(own.state))return '';
            const label=escape(t('summary.status.'+own.state));
            return '<i class="flag is-'+own.state+'" role="img" aria-label="'+label+'" title="'+label+'">'+icon(marks[own.state])+'</i>';
        },
        page() {
            const {counts,criteria,outside,unexplained}=outcome;
            const status=Object.fromEntries(data.changes.map(change=>[change.path,change.status]));
            const chip=(count,label,sign,state='')=>'<li class="'+state+'">'+icon(sign)+'<b>'+escape(count)+'</b><span>'+label+'</span></li>';
            const chips=statuses.filter(key=>counts[key]).map(key=>chip(counts[key],t('summary.status.'+key),marks[key],'sumState is-'+key));
            if(counts.outside)chips.push(chip(counts.outside,t('summary.outside.title'),'external'));
            if(counts.unexplained)chips.push(chip(counts.unexplained,t('summary.unexplained.title'),'file'));
            // Background chapters of the task are not criteria: they have no row here and keep their number.
            const rows=criteria.map((item,i)=>item.status==='context'?'':'<tr><td class="sumNumber">'+(i+1)+'</td>'+
                '<th scope="row"><button data-criterion="'+i+'" title="'+escape(steps.brief[i].caption)+'">'+escape(steps.brief[i].label)+'</button></th>'+
                '<td>'+sign(item.status,t('summary.status.'+item.status))+'</td>'+
                '<td>'+(item.chapters.length?'<ul class="sumChapters">'+item.chapters.map(index=>chapter(index)).join('')+'</ul>':'<span class="dim">'+t('criteria.none')+'</span>')+'</td></tr>').join('');
            const hidden=unexplained.total-unexplained.paths.length;
            return '<div class="sumBody"><p class="eyebrow">'+t('summary.title')+' · '+escape(data.project)+'</p>'+
                '<h1 id="sumVerdict" tabindex="-1">'+escape(verdictLine(counts))+'</h1>'+
                (outcome.automatic&&criteria.length?'<p class="sumNotice">'+t('summary.automatic')+'</p>':'')+
                '<ul class="sumChips">'+chips.join('')+'</ul>'+
                (criteria.length?'<section><h2>'+t('summary.agreed')+'</h2><table class="sumTable"><thead><tr><th scope="col">'+t('summary.col.number')+'</th><th scope="col">'+t('summary.col.criterion')+
                    '</th><th scope="col">'+t('summary.col.status')+'</th><th scope="col">'+t('summary.col.result')+'</th></tr></thead><tbody>'+rows+'</tbody></table></section>':'')+
                (outside.length?'<section><h2>'+t('summary.outside.title')+' · '+outside.length+'</h2><p>'+t(criteria.length?'summary.outside.hint':'summary.noTask')+'</p><ul class="sumChapters">'+
                    outside.map(item=>chapter(item.chapter,item.status)).join('')+'</ul></section>':'')+
                (unexplained.total?'<section><h2>'+t('summary.unexplained.title')+' · '+escape(unexplained.total)+'</h2><p>'+t(data.worktree?'summary.unexplained.worktree':'summary.unexplained.hint')+'</p><ul class="sumFiles">'+
                    unexplained.paths.map(path=>'<li><button data-file="'+escape(path)+'">'+icon('file')+'<span>'+escape(path)+'</span><em>'+escape(status[path]??'')+'</em></button></li>').join('')+'</ul>'+
                    (hidden?'<p>'+t('summary.unexplained.more',{count:hidden})+'</p>':'')+'</section>':'')+
                (checks.length?'<section id="sumChecks"><h2>'+escape(checkSummary(checks).label)+'</h2><p>'+t('checks.help')+'</p>'+checksView(checks,escape)+'</section>':'')+'</div>';
        }
    };
}
