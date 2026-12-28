import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {rmSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {parseStory,compileStory} from '../src/story.mjs';
import {parseEvidence} from '../src/evidence.mjs';
import {summarize,summaryText,verdictLine,statuses} from '../src/summary.mjs';
import {autoReview} from '../src/auto.mjs';
import {languages} from '../src/messages.mjs';
import {sampleRepo,input} from '../examples/dashboard/demo.mjs';
import {verdictLine as viewerLine,summaryTools} from '../web/summary.js';
import {setLanguage} from '../web/i18n.js';

const base='a'.repeat(40),head='b'.repeat(40);
const names=['a.js','b.js','c.js','d.js'];
const source={previous:'one\ntwo\n',current:'one\nthree\n',edits:[[1,1,1,1]]};
const git={base,head,paths:names,changes:names.map(path=>({path,status:'M'})),
    sources:Object.fromEntries(names.map(path=>[path,source]))};
const bytes=value=>Buffer.from(JSON.stringify(value));
const criterion=n=>({title:'Критерий '+n,text:'Что требуется',path:'a.js',line:1});
const chapter=(n,fields={})=>({criterion:n,title:'Глава',text:'Что сделано',path:'a.js',line:2,...fields});
const checked=(n,ref)=>({criterion:n,title:'Проверка '+ref,check:ref,path:'a.js',line:2});
const refs=['passed','failed','error','skipped','absent','renamed'];
const checks=refs.map(ref=>({name:'Тест '+ref,ref,scope:'Suite::'+ref}));
const report=(revision=head)=>({version:1,revision,observedAt:'2026-12-24T12:00:00Z',tests:[
    ...['passed','failed','error','skipped'].map(id=>({id,scope:'Suite::'+id,status:id})),
    {id:'renamed',scope:'Suite::other',status:'passed'}]});
function compile(fields,evidence,snapshot=git) {
    const story=parseStory(bytes({version:1,lang:'en',project:'P',title:'T',base,head,files:['a.js'],...fields}));
    return compileStory(story,snapshot,undefined,undefined,evidence?parseEvidence(bytes(evidence)):undefined);
}
const status=data=>data.outcome.criteria.map(item=>item.status);

test('a criterion takes the most severe status that applies',()=>{
    assert.deepEqual(statuses,['failed','differs','partial','missing','unverified','confirmed']);
    const brief=[1,2,3,4,5,6,7].map(criterion);
    const data=compile({brief,checks,result:[
        chapter(1),checked(1,'passed'),
        // A failing check outweighs what the author says and another check that passed.
        chapter(2,{verdict:'differs'}),checked(2,'failed'),checked(2,'passed'),
        chapter(3,{verdict:'differs'}),chapter(3,{verdict:'partial'}),checked(3,'passed'),
        chapter(4,{verdict:'partial'}),checked(4,'passed'),
        // Criterion 5 has no chapter. Criterion 6 has a chapter and nothing that confirms it.
        chapter(6,{verdict:'done'}),
        checked(7,'error')
    ]},report());
    assert.deepEqual(status(data),['confirmed','failed','differs','partial','missing','unverified','failed']);
    assert.deepEqual(data.outcome.criteria[1].chapters,[2,3,4]);
    assert.deepEqual(data.outcome.criteria[4].chapters,[]);
    assert.deepEqual(data.outcome.counts,{criteria:7,failed:2,differs:1,partial:1,missing:1,unverified:1,confirmed:1,
        outside:0,outsideFailed:0,unexplained:3,unboundFailed:0});
    // "done" is the default and is not carried into the walkthrough.
    assert.equal(data.steps.result[10].verdict,undefined);
    assert.equal(data.steps.result[2].verdict,'differs');
});

test('only a passing result imported for the head revision confirms a criterion',()=>{
    const brief=[criterion(1)];
    for(const ref of ['skipped','absent','renamed'])
        assert.deepEqual(status(compile({brief,checks,result:[chapter(1),checked(1,ref)]},report())),['unverified'],ref);
    // The report belongs to another revision, or there is no report at all.
    const result=[chapter(1),checked(1,'passed')];
    assert.deepEqual(status(compile({brief,checks,result},report(base))),['unverified']);
    assert.deepEqual(status(compile({brief,checks,result})),['unverified']);
    assert.deepEqual(status(compile({brief,checks,result},report())),['confirmed']);
    // A stale failure is not a failure of this revision either.
    assert.deepEqual(status(compile({brief,checks,result:[checked(1,'failed')]},report(base))),['unverified']);
    // What the author states cannot be linked to a chapter and confirms nothing.
    const stated=compile({brief,result:[chapter(1)],checks:[{name:'Ручная проверка',revision:head,status:'passed'}]});
    assert.equal(stated.checks[0].status,'passed');
    assert.deepEqual(status(stated),['unverified']);
});

test('chapters outside the criteria and changed files nobody explains are listed',()=>{
    const data=compile({brief:[criterion(1)],checks,files:['a.js','b.js','c.js'],result:[
        chapter(1,{tabs:[{path:'b.js',line:1}]}),
        chapter(null,{verdict:'partial'}),checked(null,'failed'),checked(null,'passed'),chapter(null)
    ]},report());
    assert.deepEqual(data.outcome.outside,[{chapter:1,status:'partial'},{chapter:2,status:'failed'},
        {chapter:3,status:'confirmed'},{chapter:4,status:'unverified'}]);
    // b.js is shown in a tab. c.js is selected but no chapter shows it, d.js is not selected at all.
    assert.deepEqual(data.outcome.unexplained,{total:2,paths:['c.js','d.js']});
    assert.deepEqual([data.outcome.counts.outside,data.outcome.counts.outsideFailed,data.outcome.counts.unexplained],[4,1,2]);
    // A long list is cut, the total is kept.
    const many=Array.from({length:70},(_,i)=>({path:'gen/'+String(i).padStart(2,'0')+'.js',status:'A'}));
    const long=compile({result:[chapter(undefined)]},undefined,{...git,changes:[...git.changes,...many]});
    assert.equal(long.outcome.unexplained.total,73);
    assert.equal(long.outcome.unexplained.paths.length,50);
    assert.equal(long.outcome.counts.unexplained,73);
});

test('a result without a task has no criteria, a task without a result has no summary',()=>{
    const alone=compile({checks,result:[chapter(undefined),checked(undefined,'failed')]},report());
    assert.deepEqual(alone.outcome.criteria,[]);
    assert.deepEqual(alone.outcome.outside,[{chapter:0,status:'unverified'},{chapter:1,status:'failed'}]);
    assert.equal(alone.outcome.counts.criteria,0);
    const before=compile({brief:[criterion(1)]});
    assert.equal(before.outcome,undefined);
    assert(!Object.hasOwn(JSON.parse(JSON.stringify(before)),'outcome'));
    assert.equal(summaryText(before),undefined);
    assert.equal(summarize({steps:{brief:[{}],result:[]},files:[],changes:[],checks:[]}),undefined);
});

test('verdict is refused outside result chapters, on check chapters and with unknown values',()=>{
    const brief=[criterion(1)];
    assert.throws(()=>compile({brief:[{...criterion(1),verdict:'partial'}],result:[chapter(1)]}),/brief\[1\] · verdict/);
    assert.throws(()=>compile({brief,checks,result:[{...checked(1,'passed'),verdict:'partial'}]},report()),/result\[1\] · .*verdict/);
    assert.throws(()=>compile({brief,result:[chapter(1,{verdict:'almost'})]}),/Invalid v1 story|Некорректный сценарий/);
    for(const verdict of ['done','partial','differs'])assert.doesNotThrow(()=>compile({brief,result:[chapter(1,{verdict})]}));
});

test('the identifier depends on the story as before, not on the summary',()=>{
    const fields={version:1,lang:'en',project:'P',title:'T',base,head,files:['a.js'],brief:[criterion(1)],result:[chapter(1)]};
    const story=parseStory(bytes(fields));
    const expected=createHash('sha256').update(JSON.stringify({base,head,story,checks:undefined,media:[],narrator:undefined})).digest('hex');
    const data=compileStory(story,git);
    assert.equal(data.id,expected);
    // The same story with other files changed around it keeps its identifier: the summary is not part of it.
    const wider=compileStory(story,{...git,changes:[...git.changes,{path:'e.js',status:'A'}]});
    assert.equal(wider.id,expected);
    assert.notDeepEqual(wider.outcome,data.outcome);
    assert.notEqual(compile({brief:[criterion(1)],result:[chapter(1,{verdict:'partial'})]}).id,expected);
});

test('the verdict sentence is the same in the engine and in the viewer, in every language',()=>{
    const samples=[
        {criteria:3,confirmed:1,failed:1,differs:0,partial:1,missing:0,unverified:0,outside:0,outsideFailed:0,unexplained:2},
        {criteria:1,confirmed:0,failed:0,differs:1,partial:0,missing:0,unverified:0,outside:1,outsideFailed:1,unexplained:1},
        {criteria:5,confirmed:0,failed:0,differs:2,partial:0,missing:2,unverified:1,outside:5,outsideFailed:2,unexplained:5},
        {criteria:22,confirmed:21,failed:0,differs:0,partial:0,missing:0,unverified:1,outside:2,outsideFailed:0,unexplained:21},
        {criteria:0,confirmed:0,failed:0,differs:0,partial:0,missing:0,unverified:0,outside:3,outsideFailed:0,unexplained:0},
        {criteria:2,confirmed:1,failed:0,differs:0,partial:0,missing:0,unverified:1,outside:0,outsideFailed:0,unexplained:0,unboundFailed:1},
        {criteria:2,confirmed:2,failed:0,differs:0,partial:0,missing:0,unverified:0,outside:0,outsideFailed:0,unexplained:1,unboundFailed:5}
    ];
    try {
        for(const lang of languages) for(const counts of samples) {
            setLanguage(lang);
            assert.equal(verdictLine(counts,lang),viewerLine(counts),lang);
        }
    } finally { setLanguage('en'); }
    assert.equal(verdictLine(samples[0],'en'),'3 criteria: 1 confirmed by a test, 1 with a failing check, 1 partly done · 2 changed files are not explained');
    assert.equal(verdictLine(samples[1],'en'),'1 criterion: 1 differs from the task · 1 chapter outside the agreed criteria · 1 failing check outside the criteria · 1 changed file is not explained');
    assert.equal(verdictLine(samples[0],'ru'),'3 критерия: 1 подтверждено тестом, 1 с непрошедшей проверкой, 1 сделано частично · 2 изменённых файла не объяснены');
    assert.equal(verdictLine(samples[2],'ru'),'5 критериев: 2 расходятся с задачей, 2 не показано в результате, 1 не проверено · 5 глав вне согласованных критериев · 2 непрошедшие проверки вне критериев · 5 изменённых файлов не объяснены');
    assert.equal(verdictLine(samples[0],'uk'),'3 критерії: 1 підтверджено тестом, 1 з непройденою перевіркою, 1 зроблено частково · 2 змінені файли не пояснено');
    assert.equal(verdictLine(samples[4],'uk'),'Узгоджених критеріїв немає · 3 розділи поза узгодженими критеріями');
});

test('the text for the agent names every criterion that is not confirmed and stays short',()=>{
    const data=compile({lang:'ru',brief:[criterion(1),criterion(2),criterion(3)],checks,result:[
        chapter(1),checked(1,'passed'),chapter(2,{verdict:'partial'}),checked(3,'failed')]},report());
    assert.equal(summaryText(data),[
        '3 критерия: 1 подтверждено тестом, 1 с непрошедшей проверкой, 1 сделано частично · 3 изменённых файла не объяснены',
        '2. Критерий 2 — Сделано частично','3. Критерий 3 — Проверка не прошла'].join('\n'));
    const brief=Array.from({length:14},(_,i)=>criterion(i+1));
    const long=summaryText(compile({brief,result:[chapter(14)]})).split('\n');
    assert.equal(long.length,10);
    assert.equal(long[0],'14 criteria: 13 not shown in the result, 1 not verified · 3 changed files are not explained');
    assert.equal(long[1],'1. Критерий 1 — Not shown in the result');
    assert.equal(long.at(-1),'… and 6 more');
});

test('a walkthrough built without an author says so and claims nothing',t=>{
    const repo=sampleRepo();
    t.after(()=>rmSync(repo,{recursive:true,force:true}));
    const paths=['src/orders.js','test/orders.test.js'];
    const markdown='# Cancel\n- [x] Restrict the rule in src/orders.js\n- [ ] Tell the courier\n';
    const {data}=autoReview({repo,paths,markdown,lang:'en'});
    assert.equal(data.outcome.automatic,true);
    // A ticked box is not evidence: the linked criterion stays unverified, the other one has no chapter.
    assert.deepEqual(status(data),['unverified','missing']);
    assert.deepEqual(data.outcome.outside,[{chapter:1,status:'unverified'}]);
    assert.equal(data.outcome.unexplained.total,0);
    assert.match(summaryText(data),/^2 criteria: 1 not shown in the result, 1 not verified · 1 chapter outside the agreed criteria\n1\. .* — Not verified\n2\. Tell the courier — Not shown in the result\nBuilt without an author/);
    const plain=autoReview({repo,paths:['src/orders.js'],lang:'uk'}).data;
    assert.deepEqual(plain.outcome.criteria,[]);
    assert.deepEqual(plain.outcome.unexplained,{total:1,paths:['test/orders.test.js']});
    // Without a task there are no links to explain: one line is enough.
    assert.equal(summaryText(plain),'Узгоджених критеріїв немає · 1 розділ поза узгодженими критеріями · 1 змінений файл не пояснено');
    assert.equal(autoReview({repo,paths,markdown,phase:'brief',lang:'en'}).data.outcome,undefined);
});

test('validate prints the counters of the summary',t=>{
    const repo=sampleRepo();
    t.after(()=>rmSync(repo,{recursive:true,force:true}));
    const done=spawnSync(process.execPath,[fileURLToPath(new URL('../src/cli.mjs',import.meta.url)),'validate',input,'--repo',repo],{encoding:'utf8'});
    assert.equal(done.status,0,done.stderr);
    assert.deepEqual(JSON.parse(done.stdout).outcome,{criteria:2,failed:0,differs:0,partial:0,missing:0,unverified:2,confirmed:0,
        outside:0,outsideFailed:0,unexplained:0,unboundFailed:0});
});

test('the viewer marks chapters that need attention and escapes what it draws',()=>{
    const data=compile({brief:[criterion(1)],checks,result:[
        chapter(1,{title:'<img src=x>',verdict:'differs',detail:'<b>why</b>'}),checked(1,'failed'),checked(1,'passed'),chapter(null)]},report());
    const escape=text=>String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
    const tools=summaryTools(data,name=>'['+name+']',escape);
    try {
        setLanguage('en');
        const flags=data.steps.result.map(step=>tools.flag(step));
        assert.match(flags[0],/is-differs.*aria-label="Differs from the task"/);
        assert.match(flags[1],/is-failed.*aria-label="Check failed"/);
        assert.deepEqual(flags.slice(2),['','']);
        const page=tools.page();
        assert.doesNotMatch(page,/<img|<b>why/);
        assert.match(page,/1 criterion: 1 with a failing check · 1 chapter outside the agreed criteria · 3 changed files are not explained/);
        assert.match(page,/data-go="0"[^]*Differs from the task[^]*&lt;b&gt;why&lt;\/b&gt;[^]*data-go="1"[^]*Failed[^]*data-go="2"[^]*Passed/);
        assert.match(page,/Outside the agreed criteria · 1[^]*data-go="3"[^]*Not verified/);
        assert.match(page,/Changed but not explained · 3[^]*data-file="b.js"/);
        setLanguage('uk');
        assert.match(tools.page(),/Поза узгодженими критеріями · 1[^]*Змінено, але не пояснено · 3/);
    } finally { setLanguage('en'); }
});

test('a task chapter marked as context is background: not judged, not counted, and criteria are numbered without it',()=>{
    const brief=[{...criterion(1),context:true},criterion(2),criterion(3)];
    // `criterion: 1` is the first real criterion of the task, whatever stands before it as background.
    const data=compile({brief,result:[chapter(1),chapter(null)]});
    assert.deepEqual(status(data),['context','unverified','missing']);
    assert.deepEqual(data.outcome.criteria[1].chapters,[0]);
    assert.equal(data.outcome.counts.criteria,2);
    assert.equal(data.steps.brief[0].context,true);
    assert.equal(Object.hasOwn(data.steps.brief[1],'context')&&data.steps.brief[1].context!==undefined,false);
    // The text for the agent and the viewer's table use the numbers of the task: 1 and 2.
    assert.match(summaryText(data),/^2 criteria: /);
    assert.match(summaryText(data),/^1\. Критерий 2 — /m);
    assert.match(summaryText(data),/^2\. Критерий 3 — /m);
    assert.doesNotMatch(summaryText(data),/^3\. /m);
    const html=summaryTools(data,()=>'',String).page();
    assert.deepEqual([...html.matchAll(/class="sumNumber">(\d+)</g)].map(match=>match[1]),['1','2']);
    // By position the first result chapter answers the first real criterion.
    const positional=compile({brief,result:[{...chapter(1),criterion:undefined}]});
    assert.deepEqual([positional.outcome.criteria[1].chapters,positional.outcome.outside],[[0],[]]);
    // There are two criteria, so there is no third one; and background is a matter of the task alone.
    assert.throws(()=>compile({brief,result:[chapter(3)]}),/от 1 до 2/);
    assert.throws(()=>compile({brief:[criterion(1)],result:[{...chapter(1),context:true}]}),/context/);
});

test('the text for the agent keeps what the author wrote next to a verdict, also under a failed check',()=>{
    const data=compile({brief:[criterion(1),criterion(2)],checks,result:[
        chapter(1,{verdict:'partial',detail:'Строка доставки\nпри нулевой цене не пишется.'}),checked(1,'failed'),
        chapter(2,{verdict:'differs',detail:'Сделано через очередь.'})]},report());
    const lines=summaryText(data).split('\n');
    assert.equal(lines[1],'1. Критерий 1 — Check failed · Partly done: Строка доставки при нулевой цене не пишется.');
    assert.equal(lines[2],'2. Критерий 2 — Differs from the task: Сделано через очередь.');
    // A verdict without words of its own adds nothing: the chapter text is not a caveat.
    const plain=compile({brief:[criterion(1)],result:[chapter(1,{verdict:'partial'})]});
    assert.equal(summaryText(plain).split('\n')[1],'1. Критерий 1 — Partly done');
});

test('failing tests of the report that the story binds to nothing are counted, and their names stay out of the walkthrough',()=>{
    // The report holds four tests that did not pass cleanly: failed and error count, skipped does not.
    const bound=compile({brief:[criterion(1)],checks:[checks[0]],result:[chapter(1),checked(1,'passed')]},report());
    assert.equal(bound.outcome.counts.unboundFailed,2);
    assert.match(summaryText(bound),/^1 criterion: 1 confirmed by a test · .* · 2 failing tests of the report are not shown$/m);
    assert.doesNotMatch(JSON.stringify(bound),/Suite::failed|Suite::error/);
    // Binding them, anywhere, makes them shown. A report for another revision says nothing about this one.
    const all=compile({brief:[criterion(1)],checks:checks.slice(0,3),result:[chapter(1),checked(1,'passed'),checked(null,'failed'),checked(null,'error')]},report());
    assert.equal(all.outcome.counts.unboundFailed,0);
    assert.equal(compile({brief:[criterion(1)],checks:[checks[0]],result:[chapter(1),checked(1,'passed')]},report(base)).outcome.counts.unboundFailed,0);
    // A story without checks still learns the number.
    assert.equal(compile({brief:[criterion(1)],result:[chapter(1)]},report()).outcome.counts.unboundFailed,2);
});

test('a story that breaks the format is refused in words, with chapters counted from one, and the tool wrapper is accepted',()=>{
    const story={version:1,lang:'en',project:'P',title:'T',base,head,files:['a.js'],result:[chapter(null)]};
    const refusal=change=>{try{parseStory(bytes(change(structuredClone(story))));return 'accepted'}catch(error){return error.message}};
    assert.equal(refusal(s=>({story:s})),'accepted');
    assert.match(refusal(s=>{delete s.project;return s}),/ · \/ · нет обязательного поля «project»$/);
    assert.match(refusal(s=>({...s,extra:1})),/ · \/ · поле «extra» здесь неизвестно$/);
    assert.match(refusal(s=>{s.result[0].verdict='almost';return s}),/ · result\[1\]\.verdict · ожидается одно из значений: done, partial, differs$/);
    assert.match(refusal(s=>{s.result[0].line='3';return s}),/ · result\[1\]\.line · ожидается значение типа integer$/);
    assert.match(refusal(s=>{s.result[0].tabs=[{path:'a.js',line:1,color:'red'}];return s}),/ · result\[1\]\.tabs\[1\] · поле «color» здесь неизвестно$/);
});
