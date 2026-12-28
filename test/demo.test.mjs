import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {packageRoot} from '../src/home.mjs';
import {readSpec} from '../src/render.mjs';
import {summaryText} from '../src/summary.mjs';
import {buildDemo,openInBrowser} from '../src/demo.mjs';
import {demoStory,languages} from '../examples/demo/story.mjs';
import {languages as engineLanguages} from '../src/messages.mjs';
import {readFileSync} from 'node:fs';

const sandbox=t=>{
    const dir=mkdtempSync(join(tmpdir(),'dash-review-demo-test-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    return dir;
};
const unix=process.platform!=='win32';

test('the sample exists in every engine language with the same structure',()=>{
    assert.deepEqual(languages,engineLanguages);
    const shape=story=>JSON.stringify([story.brief,story.result].map(list=>list.map(({path,symbol,line,criterion,check,verdict,view,tabs})=>
        [path,symbol,line,criterion,check,verdict,view,tabs?.map(tab=>[tab.path,tab.symbol,tab.line,tab.view])])));
    for(const lang of languages){
        const story=demoStory(lang);
        assert.equal(story.lang,lang);
        assert.equal(shape(story),shape(demoStory('en')));
    }
    assert.notEqual(demoStory('ru').title,demoStory('en').title);
    assert.notEqual(demoStory('uk').title,demoStory('ru').title);
});

test('builds the sample walkthrough in each language and cleans up after itself',{skip:!unix},async t=>{
    const dir=sandbox(t),before=readdirSync(tmpdir()).filter(name=>name.startsWith('dash-review-demo-')&&!name.includes('test')).length;
    for(const lang of languages){
        const path=await buildDemo({dir,lang});
        assert.equal(path,join(dir,'demo-'+lang+'.html'));
        const data=readSpec(readFileSync(path,'utf8'));
        assert.equal(data.lang,lang);
        assert.equal(data.title,demoStory(lang).title);
        assert.equal(data.steps.brief.length,3);
        assert.equal(data.steps.result.length,6);
        // The report that comes with the sample has one failing test: the walkthrough must show it.
        assert.deepEqual(data.checks.map(check=>check.status),['passed','passed','failed']);
        // The summary of the sample shows three different outcomes: two passing checks, a failing one, an honest "partly".
        assert.deepEqual(data.outcome.criteria.map(item=>item.status),['confirmed','failed','partial']);
        assert.deepEqual(data.outcome.criteria.map(item=>item.chapters),[[0,3,4],[1,5],[2]]);
        assert.deepEqual([data.outcome.outside,data.outcome.unexplained],[[],{total:0,paths:[]}]);
        assert.equal(data.steps.result[2].verdict,'partial');
        assert.equal(summaryText(data).split('\n').length,3);
    }
    // Running it again replaces the file instead of failing.
    await buildDemo({dir,lang:'en'});
    assert.equal(readdirSync(tmpdir()).filter(name=>name.startsWith('dash-review-demo-')&&!name.includes('test')).length,before);
});

test('the demo command prints the file and the next steps, and never opens a browser when told not to',{skip:!unix},t=>{
    const dir=sandbox(t);
    const done=spawnSync(process.execPath,[join(packageRoot,'src/cli.mjs'),'--lang','en','demo','--no-open','--no-voice'],
        {encoding:'utf8',env:{...process.env,DASH_REVIEW_HOME:dir,DASH_REVIEW_DOCKER:'0'}});
    assert.equal(done.status,0,done.stderr);
    assert.equal(done.stdout.trim(),join(dir,'library','demo-en.html'));
    assert.ok(existsSync(done.stdout.trim()));
    assert.match(done.stderr,/Open the file above[\s\S]*dash-review setup claude/);
});

test('says what to start with when called without arguments',()=>{
    const done=spawnSync(process.execPath,[join(packageRoot,'src/cli.mjs'),'--lang','en'],{encoding:'utf8'});
    assert.equal(done.status,0);
    assert.match(done.stdout,/dash-review demo[\s\S]*dash-review setup claude[\s\S]*not sent anywhere/);
    assert.ok(done.stdout.split('\n').length<14);
});

test('does not try to open a browser inside the container, on request, or without a display',()=>{
    assert.equal(openInBrowser('/tmp/x.html','linux',{DASH_REVIEW_CONTAINER:'1',DISPLAY:':0'}),false);
    assert.equal(openInBrowser('/tmp/x.html','linux',{DASH_REVIEW_NO_OPEN:'1',DISPLAY:':0'}),false);
    assert.equal(openInBrowser('/tmp/x.html','linux',{}),false);
});

test('opens the built file with the system opener when there is a display',{skip:!unix},t=>{
    const dir=sandbox(t),log=join(dir,'opened.log');
    mkdirSync(join(dir,'bin'));
    writeFileSync(join(dir,'bin','xdg-open'),'#!/bin/sh\nprintf \'%s\\n\' "$1" >> "'+log+'"\n',{mode:0o755});
    writeFileSync(join(dir,'bin','open'),'#!/bin/sh\nprintf \'%s\\n\' "$1" >> "'+log+'"\n',{mode:0o755});
    const env={...process.env,PATH:join(dir,'bin')+':'+process.env.PATH,DISPLAY:':0',DASH_REVIEW_HOME:dir,DASH_REVIEW_DOCKER:'0'};
    delete env.DASH_REVIEW_NO_OPEN;
    const done=spawnSync(process.execPath,[join(packageRoot,'src/cli.mjs'),'--lang','en','demo','--no-voice'],{encoding:'utf8',env});
    assert.equal(done.status,0,done.stderr);
    assert.match(done.stderr,/is open in your browser/);
    // The opener is detached: give it a moment to write.
    const until=Date.now()+5000;
    while(!existsSync(log)&&Date.now()<until)spawnSync(process.execPath,['-e','setTimeout(()=>{},100)']);
    assert.equal(readFileSync(log,'utf8').trim(),join(dir,'library','demo-en.html'));
});

test('the summary command prints the Markdown of a built walkthrough, by path or by its name in the library',{skip:!unix},t=>{
    const dir=sandbox(t),env={...process.env,DASH_REVIEW_HOME:dir,DASH_REVIEW_DOCKER:'0',DASH_REVIEW_NO_OPEN:'1'};
    const run=(...args)=>spawnSync(process.execPath,[join(packageRoot,'src/cli.mjs'),...args],{encoding:'utf8',env,cwd:dir});
    assert.equal(run('--lang','en','demo','--no-voice').status,0);
    const byName=run('summary','demo-en'),byPath=run('summary',join(dir,'library','demo-en.html'));
    assert.equal(byName.status,0,byName.stderr);
    assert.equal(byName.stdout,byPath.stdout);
    assert.match(byName.stdout,/^## Summary: Free shipping from 100 credits\n\nCorner Shop · SHOP-17 · revisions `[a-f0-9]{7}` → `[a-f0-9]{7}`\n\n\*\*3 criteria: 1 confirmed by a test, 1 with a failing check, 1 partly done\*\*/);
    assert.match(byName.stdout,/- \*\*3\. The form says how much is missing\*\* — Partly done\n  - Author’s caveat: Nobody passes this property yet\./);
    assert.match(byName.stdout,/### Failing checks · 1/);
    // The text follows the language of the walkthrough, not of the operator, and holds no path of this machine.
    assert.doesNotMatch(byName.stdout,new RegExp(dir.replaceAll('/','\\/')));
    const missing=run('--lang','en','summary','nothing');
    assert.equal(missing.status,1);
});
