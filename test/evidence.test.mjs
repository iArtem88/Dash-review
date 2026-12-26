import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,copyFileSync,linkSync,mkdtempSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseStory,compileStory} from '../src/story.mjs';
import {bindChecks,parseEvidence,readEvidence,summarizeChecks} from '../src/evidence.mjs';
import {checksView,checkSummary} from '../web/checks.js';
import {setLanguage} from '../web/i18n.js';
import {sampleRepo} from '../examples/dashboard/demo.mjs';

const file='Order.php',base='a'.repeat(40),head='b'.repeat(40);
const previous='<?php\nnamespace Core;\nclass Order {\nfunction prior() {}\nfunction cancel() {}\n}';
const current='<?php\nnamespace Core;\nclass Order {\nfunction cancel() {}\n}';
const git={base,head,paths:[file],changes:[{path:file,status:'M'}],
    sources:{[file]:{previous,current,edits:[[3,1,3,0]]}}};
const chapter={title:'Отмена',path:file,symbol:'Core\\Order::cancel',check:'cancel'};
const selected={name:'Проверка отмены',ref:'cancel',scope:'OrderTest::testCancel'};
const story={version:1,title:'Заказ',project:'Test',base,head,files:[file],result:[chapter],checks:[selected]};
const entry={id:'cancel',scope:selected.scope,status:'passed'};
const report={version:1,revision:head,run:'ci-7',observedAt:'2026-12-24T12:00:00Z',tests:[entry]};
const bytes=v=>Buffer.from(JSON.stringify(v));
const compile=(data,overrides={})=>compileStory(parseStory(bytes({...story,...overrides})),git,undefined,undefined,
    data?parseEvidence(bytes(data)):undefined);
function workspace(t){
    const dir=mkdtempSync(join(tmpdir(),'dash-review-evidence-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    return dir;
}

test('symbol lookup uses the requested side on both chapters and tabs',()=>{
    const old={path:file,symbol:'Core\\Order::prior',view:'before'};
    const data=compile(report,{result:[{...chapter,tabs:[old]}]});
    assert.equal(data.files[0].start,4);
    assert.equal(data.files[0].oldStart,5);
    assert.equal(data.files[1].oldStart,4);
    assert.equal(data.files[1].view,'before');
    assert.throws(()=>compile(report,{result:[{...chapter,line:1}]}),/сценарий/);
    assert.throws(()=>compile(report,{result:[{...chapter,...old,view:'diff'}]}),/result\[1\].*после/);
    assert.throws(()=>compile(report,{result:[{...chapter,tabs:[{...old,view:'after'}]}]}),/tabs\[1\]/);
    assert.equal(compile(report,{brief:[{...chapter,check:undefined,text:'До'}]}).files[0].oldStart,5);
});

test('project only requested evidence and never transfer a successful status to a different test or version',()=>{
    const other={id:'other',scope:'UnrelatedInternalTest',status:'passed'};
    const good=compile({...report,tests:[entry,other]});
    assert.equal(good.checks[0].origin,'imported');
    assert.equal(good.checks[0].applicability,'current');
    assert.match(good.steps.result[0].caption,/тест «[^»]+» прошёл/);
    assert.equal(good.id,compile(report).id);
    assert(!JSON.stringify(good).includes('UnrelatedInternalTest'));
    const cases=[
        [undefined,'missing'],[{...report,tests:[other]},'missing'],
        [{...report,revision:base},'stale'],[{...report,tests:[{...entry,scope:other.scope}]},'invalid'],
        ...['skipped','failed','error'].map(status=>[{...report,tests:[{...entry,status}]},status])
    ];
    for(const [data,status] of cases){
        const plan=compile(data);
        assert.equal(plan.checks[0].status,status);
        assert.notEqual(plan.id,good.id);
        assert(!plan.steps.result[0].caption.includes('тест прошёл'));
        assert(!JSON.stringify(plan).includes('UnrelatedInternalTest'));
    }
    assert.equal(compile({...report,revision:base}).checks[0].outcome,'passed');
    assert.equal(summarizeChecks(compile().checks).missing,1);
    assert.equal(checkSummary(compile({...report,tests:[{...entry,status:'failed'}]}).checks).problem,true);
    const author=compile(report,{checks:[{name:'Manual',status:'passed',revision:head}],
        result:[{...chapter,check:undefined,text:'Текст'}]});
    assert.equal(author.checks[0].origin,'author');
    assert.equal(summarizeChecks(author.checks).imported,0);
    // The viewer has its own language, English unless chosen.
    setLanguage('ru');
    assert.match(checksView(author.checks,String),/Со слов автора/);
});

test('reports, checks and spoken claims are separate contracts',()=>{
    assert.throws(()=>compile(report,{result:[{...chapter,text:'Ошибок нет'}]}),/сценарий/);
    const absent={result:[{...chapter,check:undefined,text:'Текст'},{...chapter,check:'other'}]};
    assert.throws(()=>compile(report,absent),/^Error: result\[2\] · check «other» не совпадает ни с одним ref в checks · доступные ref: cancel$/);
    assert.throws(()=>compile(report,{...absent,checks:Array.from({length:12},(_,i)=>({...selected,ref:'r'+i}))}),
        /доступные ref: r0, r1, r2, r3, r4, r5, r6, r7, r8, r9 и ещё 2$/);
    assert.throws(()=>compile(report,{...absent,checks:[{name:'Manual',status:'passed',revision:head}]}),/«other».*в checks нет записей с ref и scope$/);
    for(const checks of [[],undefined]) assert.throws(()=>compile(report,{...absent,checks}),/«other».*массив checks пуст или отсутствует$/);
    assert.throws(()=>compile(report,{checks:[selected,selected]}),/Повтор/);
    assert.throws(()=>compile(report,{checks:[{...selected,status:'passed'}]}),/сценарий/);
    assert.throws(()=>compile(report,{brief:[chapter]}),/результате/);
    assert.throws(()=>compile(report,{voices:[{label:'Voice',result:{ends:[2],file:'x.wav'}}]}),/assemble/);
    for(const bad of [{observedAt:'2026-02-30T03:00:00Z'},{tests:[entry,entry]},{revision:'HEAD'},
        {tests:[{...entry,status:'verified'}]},{tests:[{...entry,stdout:'raw'}]},{version:2}]){
        assert.throws(()=>parseEvidence(bytes({...report,...bad})));
    }
    assert.throws(()=>parseEvidence(Buffer.from('{"tests":[],"tests":[]}')),/Повтор/);
    const php=bindChecks(story,'worktree-'+'a'.repeat(64),parseEvidence(bytes(report)));
    assert.equal(php.checks[0].status,'stale');
});

test('evidence files are bounded ordinary files under explicit caller control',t=>{
    const dir=workspace(t),path=join(dir,'report.json');
    assert.equal(readEvidence(path),undefined);
    writeFileSync(path,bytes(report));
    assert.equal(readEvidence(path).tests.size,1);
    symlinkSync(dir,join(dir,'alias'));
    assert.throws(()=>readEvidence(join(dir,'alias','report.json')),/ссыл/);
    linkSync(path,join(dir,'copy.json'));
    assert.throws(()=>readEvidence(path),/ссыл/);
});

test('CLI validation uses an explicit report, keeps author fields out and tolerates missing results',t=>{
    const dir=workspace(t),repo=sampleRepo();
    t.after(()=>rmSync(repo,{recursive:true,force:true}));
    const path=join(dir,'story.json'),evidence=join(dir,'report.json');
    writeFileSync(path,bytes({...story,base:'HEAD~1',head:'HEAD',files:['src/orders.js'],
        result:[{...chapter,path:'src/orders.js',symbol:'canCancel'}]}));
    const run=()=>JSON.parse(execFileSync(process.execPath,['src/cli.mjs','validate',path,'--repo',repo,
        '--evidence',evidence],{encoding:'utf8',stdio:'pipe'}));
    const missing=run();
    assert.equal(missing.missing,1);
    writeFileSync(evidence,bytes({...report,revision:missing.head}));
    assert.equal(run().imported,1);
    writeFileSync(evidence,bytes({...report,revision:missing.base}));
    assert.equal(run().stale,1);
});

test('a changed report invalidates assembled narration and only requests the changed phrase',
    {skip:!process.env.DASH_REVIEW_TEST_WAV},t=>{
    const dir=workspace(t),input=join(dir,'input.json'),path=join(dir,'report.json'),out=join(dir,'spoken.json');
    writeFileSync(input,bytes(story));
    writeFileSync(path,bytes(report));
    const run=(command,...args)=>execFileSync(process.execPath,['src/narrate.mjs',command,input,
        '--media',dir,'--voice','Test','--evidence',path,...args],{encoding:'utf8',stdio:'pipe'});
    const [{file:name,text}]=JSON.parse(run('plan')).clips;
    assert.match(text,/тест «[^»]+» прошёл/);
    copyFileSync(process.env.DASH_REVIEW_TEST_WAV,join(dir,name));
    assert.throws(()=>run('assemble','--out',path,'--replace'),/отдельный/);
    assert.deepEqual(JSON.parse(readFileSync(path)),report);
    run('assemble','--out',out);
    const compiled=parseStory(readFileSync(out));
    assert(compileStory(compiled,git,dir,undefined,readEvidence(path)).voices.v0.result.audio);
    writeFileSync(path,bytes({...report,tests:[{...entry,status:'failed'}]}));
    assert.throws(()=>compileStory(compiled,git,dir,undefined,readEvidence(path)),/изменились/);
    assert.throws(()=>compileStory(compiled,git,dir),/изменились/);
    const changed=JSON.parse(run('plan')).clips;
    assert.equal(changed.length,1);
    assert.match(changed[0].text,/не прошёл/);
    const other={...compiled.voices[0],label:'Legacy'};
    delete other.result.fingerprint;
    writeFileSync(input,bytes({...compiled,voices:[compiled.voices[0],other]}));
    copyFileSync(process.env.DASH_REVIEW_TEST_WAV,join(dir,changed[0].file));
    assert.throws(()=>run('assemble','--out',out,'--replace'),/only-voice/);
    run('assemble','--out',out,'--replace','--only-voice');
    const updated=parseStory(readFileSync(out));
    assert.equal(updated.voices.length,1);
    assert.equal(compileStory(updated,git,dir,undefined,readEvidence(path)).checks[0].status,'failed');
});
