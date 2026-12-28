// The Summary section: what was agreed, what was done, what deviates and what is not verified, and next to every
// criterion the developer's own decision.
// The statuses are computed by the engine (src/summary.mjs). This file only words and draws them. The decisions
// and the texts that hand them on come from decisions.js, the page state from player.js.
import {t,language} from './i18n.js';
import {checksView,checkSummary} from './checks.js';
import {statuses,verdict,noteLimit,emptyDecisions,decisionRows,decisionLine,agreementNote,previousNote} from './decisions.js';

export {statuses};
// Every status has its own sign, so that it is never told by colour alone.
const marks={confirmed:'check',failed:'cross',differs:'differ',partial:'half',missing:'dash',unverified:'ask'};
// A decision has its sign as well. The circled tick stays the sign of a criterion confirmed by a test.
const decisionMarks={accepted:'tick',rework:'return'};
const listed=20;

// The one-line verdict, built from the counters alone.
export const verdictLine=counts=>verdict(counts,t);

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
    // The developer's decision on one row: two switches, a note, and the computed problem an acceptance overrides.
    // `noting` opens the note of an accepted row. A row sent back for more work always has it.
    function control(row,noting) {
        const choice=(value,label)=>'<button type="button" data-decide="'+value+'" aria-pressed="'+(row.state===value)+'">'+
            icon(decisionMarks[value])+'<span>'+label+'</span></button>';
        const note=row.state==='rework'||(row.state&&(row.note||noting));
        return '<div class="sumDecide'+(row.state?' is-'+row.state:'')+'" role="group" aria-label="'+escape(t('accept.group',{title:row.title}))+
            '" data-kind="'+row.kind+'" data-index="'+row.index+'"><div class="sumChoice">'+
            choice('accepted',t('accept.accept'))+choice('rework',t('accept.rework'))+'</div>'+
            (row.despite?'<p class="sumDespite">'+icon('warn')+'<span>'+t('accept.state.despite')+'</span></p>':'')+
            (note?'<textarea class="sumNote" rows="2" maxlength="'+noteLimit+'" autocomplete="off" placeholder="'+
                escape(t(row.state==='rework'?'accept.note.rework':'accept.note.accepted'))+
                '" aria-label="'+escape(t('accept.note.for',{title:row.title}))+'">'+escape(row.note)+'</textarea>':
                row.state?'<button type="button" class="sumNoteAdd" data-note>'+icon('plus')+t('accept.note.add')+'</button>':'')+'</div>';
    }
    // A link to a result chapter. `fallback` is the status shown when the chapter has nothing to say for itself.
    // `decision` is the control of a chapter outside the criteria.
    function chapter(index,fallback,decision='') {
        const step=steps.result[index];
        const own=state(step)??(fallback&&{state:fallback,label:t('summary.status.'+fallback)});
        return '<li><button data-go="'+escape(index)+'" title="'+escape(t('criteria.chapter',{n:index+1}))+'">'+icon(step.check?'checklist':'code')+
            '<span>'+escape(index+1)+' · '+escape(step.label)+'</span></button>'+(own?sign(own.state,own.label):'')+
            (own?.detail?'<p>'+escape(own.detail)+'</p>':'')+decision+'</li>';
    }
    // Whether the criteria are the ones shown before development, and what changed since the previous build.
    // The engine supplies both. A file without them shows neither.
    function notices() {
        const agreement=agreementNote(outcome,t,{lang:language()}),previous=previousNote(outcome,t,{lang:language()});
        const signs={same:'check',changed:'warn',none:'ask'};
        const more=agreement?agreement.changes.length-listed:0;
        return (agreement?'<div class="sumAgreement is-'+agreement.state+'"'+(agreement.state==='changed'?' role="note"':'')+'>'+icon(signs[agreement.state])+
            '<div><p>'+escape(agreement.text)+(agreement.revised?' '+escape(agreement.revised):'')+'</p>'+(agreement.changes.length?'<ul>'+agreement.changes.slice(0,listed).map(change=>
                '<li><b>'+escape(change.label)+':</b> '+escape(change.title)+(change.was?' <small>'+escape(t('agreement.was',{text:change.was}))+'</small>':'')+'</li>').join('')+
                (more>0?'<li>'+t('summary.unexplained.more',{count:more})+'</li>':'')+'</ul>':'')+'</div></div>':'')+
            (previous?'<p class="sumPrevious">'+icon('history')+'<span>'+escape(previous)+'</span></p>':'');
    }
    return {
        // The mark of a chapter in the chapter list: only what needs attention. Of the decisions that is the one
        // that sends the chapter's criterion, or the chapter itself, back for more work.
        flag(step,decisions) {
            const own=state(step);
            const index=steps.result.indexOf(step);
            const decided=Number.isInteger(step.criterion)?decisions?.criteria[step.criterion]:decisions?.outside[index];
            let html='';
            if(own&&['failed','partial','differs'].includes(own.state)){
                const label=escape(t('summary.status.'+own.state));
                html+='<i class="flag is-'+own.state+'" role="img" aria-label="'+label+'" title="'+label+'">'+icon(marks[own.state])+'</i>';
            }
            if(decided?.state==='rework'){
                const label=escape(t('accept.rework'));
                html+='<i class="decided" role="img" aria-label="'+label+'" title="'+label+'">'+icon(decisionMarks.rework)+'</i>';
            }
            return html;
        },
        // The control of one row, drawn again in place after a decision.
        control(decisions,kind,index,noting) {
            const row=decisionRows(data,decisions)[kind].find(item=>item.index===index);
            return row?control(row,noting):'';
        },
        // "Accepted 2 of 3 · 1 needs work". Empty while no decision is made.
        line:decisions=>decisionLine(data,decisions,t),
        // `agent` tells whether an agent session is connected, `noting` which accepted rows have their note open.
        page({decisions=emptyDecisions(),agent=false,noting=new Set()}={}) {
            const {counts,criteria,outside,unexplained}=outcome;
            const status=Object.fromEntries(data.changes.map(change=>[change.path,change.status]));
            const chip=(count,label,sign,state='')=>'<li class="'+state+'">'+icon(sign)+'<b>'+escape(count)+'</b><span>'+label+'</span></li>';
            const chips=statuses.filter(key=>counts[key]).map(key=>chip(counts[key],t('summary.status.'+key),marks[key],'sumState is-'+key));
            if(counts.outside)chips.push(chip(counts.outside,t('summary.outside.title'),'external'));
            if(counts.unexplained)chips.push(chip(counts.unexplained,t('summary.unexplained.title'),'file'));
            const decided=decisionRows(data,decisions),open=row=>control(row,noting.has(row.kind+':'+row.index));
            const line='<p id="sumLine" class="sumLine" role="status">'+escape(decisionLine(data,decisions,t))+'</p>';
            // Background chapters of the task are not criteria: they have no row here and are not numbered.
            const rows=decided.criteria.map(row=>{
                const i=row.index,item=criteria[i];
                return '<tr><td class="sumNumber">'+row.number+'</td>'+
                '<th scope="row"><button data-criterion="'+i+'" title="'+escape(steps.brief[i].caption)+'">'+escape(steps.brief[i].label)+'</button></th>'+
                '<td>'+(row.was?'<small class="sumWas">'+escape(t('previous.was',{status:t('summary.status.'+row.was)}))+' →</small>':'')+
                    sign(item.status,t('summary.status.'+item.status))+'</td>'+
                '<td>'+(item.chapters.length?'<ul class="sumChapters">'+item.chapters.map(index=>chapter(index)).join('')+'</ul>':'<span class="dim">'+t('criteria.none')+'</span>')+'</td>'+
                '<td class="sumOwn">'+open(row)+'</td></tr>';
            }).join('');
            const hidden=unexplained.total-unexplained.paths.length;
            return '<div class="sumBody"><p class="eyebrow">'+t('summary.title')+' · '+escape(data.project)+'</p>'+
                '<h1 id="sumVerdict" tabindex="-1">'+escape(verdictLine(counts))+'</h1>'+
                (outcome.automatic&&criteria.length?'<p class="sumNotice">'+t('summary.automatic')+'</p>':'')+notices()+
                '<ul class="sumChips">'+chips.join('')+'</ul>'+
                '<div class="sumActions"><button type="button" id="sumCopy">'+icon('copy')+t('accept.copy')+'</button>'+
                    '<button type="button" id="sumSend"'+(agent?'':' hidden')+'>'+icon('chat')+t('agent.send')+'</button>'+
                    '<button type="button" id="sumClear" hidden>'+icon('close')+t('accept.clear')+'</button></div>'+
                '<div id="sumInfo" class="sumInfo" role="status"></div>'+
                (criteria.length?'<section><div class="sumHead"><h2>'+t('summary.agreed')+'</h2>'+line+'</div><table class="sumTable"><thead><tr><th scope="col">'+t('summary.col.number')+'</th><th scope="col">'+t('summary.col.criterion')+
                    '</th><th scope="col">'+t('summary.col.status')+'</th><th scope="col">'+t('summary.col.result')+'</th><th scope="col">'+t('accept.col')+'</th></tr></thead><tbody>'+rows+'</tbody></table></section>':'')+
                (outside.length?'<section><h2>'+t('summary.outside.title')+' · '+outside.length+'</h2><p>'+t(criteria.length?'summary.outside.hint':'summary.noTask')+'</p>'+(criteria.length?'':'<div class="sumHead">'+line+'</div>')+'<ul class="sumChapters sumOutside">'+
                    decided.outside.map(row=>chapter(row.index,row.status,open(row))).join('')+'</ul></section>':'')+
                (unexplained.total?'<section><h2>'+t('summary.unexplained.title')+' · '+escape(unexplained.total)+'</h2><p>'+t(data.worktree?'summary.unexplained.worktree':'summary.unexplained.hint')+'</p><ul class="sumFiles">'+
                    unexplained.paths.map(path=>'<li><button data-file="'+escape(path)+'">'+icon('file')+'<span>'+escape(path)+'</span><em>'+escape(status[path]??'')+'</em></button></li>').join('')+'</ul>'+
                    (hidden?'<p>'+t('summary.unexplained.more',{count:hidden})+'</p>':'')+'</section>':'')+
                (checks.length||counts.unboundFailed?'<section id="sumChecks">'+(checks.length?'<h2>'+escape(checkSummary(checks).label)+'</h2><p>'+t('checks.help')+'</p>':'')+
                    // The report had more failing tests than the walkthrough shows: their number is known, their names are not kept.
                    (counts.unboundFailed?'<p class="sumUnbound">'+icon('cross')+'<b>'+escape(t('summary.unbound',{count:counts.unboundFailed}))+'.</b> '+t('summary.unbound.help')+'</p>':'')+
                    (checks.length?checksView(checks,escape):'')+'</section>':'')+'</div>';
        }
    };
}
