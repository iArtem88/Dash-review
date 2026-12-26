import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync,readFileSync,writeFileSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {draft,loadStory,publish} from '../src/build.mjs';
import {sampleRepo,input} from '../examples/dashboard/demo.mjs';
import {compileStory,parseStory} from '../src/story.mjs';
import {getWindow} from '../web/file-view.js';
import {frameAt} from '../web/camera.js';
import {clusters,when} from '../web/threads.js';

const file='lib/a.js';
const chapter={title:'Разбор',text:'Что изменилось?',path:file,line:3};
const story={version:1,project:'Example',title:'Demo',base:'HEAD~1',head:'HEAD',files:[file],result:[chapter]};
const snap={base:'a'.repeat(40),head:'b'.repeat(40),paths:[file],changes:[{path:file,status:'M'}],
    sources:{[file]:{previous:'a\nc\n',current:'a\nb\nc\n',edits:[[1,0,1,1]]}}};
const parse=obj=>parseStory(Buffer.from(JSON.stringify(obj)));
const compile=(fields={},git=snap,media)=>compileStory(parse({...story,...fields}),git,media);
function temp(t) {
    const dir=mkdtempSync(join(tmpdir(),'dash-review-tests-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    return dir;
}

test('contract refuses duplicates, unknown fields, invalid Unicode and huge inputs',()=>{
    assert.throws(()=>parseStory(Buffer.from('{"key":0,"key":1}')),/Повтор/);
    for(const overrides of [{version:2},{title:' '},{hidden:true},{title:'\ud800'},{files:[file,file]},
        {result:[]},{result:[{...chapter,webhook:'https://invalid.invalid'}]}])assert.throws(()=>parse({...story,...overrides}));
    assert.throws(()=>parseStory(Buffer.alloc(512*1024+1)));
    const marker='Bearer '+'X'.repeat(24);
    for(const change of [{source:marker},{result:[{...chapter,text:marker}]},{usage:{source:marker,input:1,output:2}}])
        assert.throws(()=>parse({...story,...change}),e=>/секрет/.test(e.message)&&!e.message.includes(marker));
});
test('phase bindings reject missing, wrong-side, mismatched or out-of-range anchors',()=>{
    for (const change of [{path:'a'},{line:4},{view:'before'},{criterion:2},{tabs:[{path:'other',line:1}]}]){
        assert.throws(()=>compile({result:[{...chapter,...change}]}));
    }
    assert.throws(()=>compile({brief:[{...chapter,line:1}],result:[{...chapter,criterion:2}]}));
    const plan=compile({brief:[{...chapter,line:2}]});
    assert.equal(plan.files[0].start,3);
    assert.equal(plan.files[1].oldStart,2);
    assert.equal(plan.files[1].view,'diff');
    assert.equal(plan.summary.added,1);
    assert.equal(plan.summary.deleted,0);
    assert.equal(plan.voices.v0.result.audio,undefined);
});
test('only the matching revision keeps imported results',()=>{
    const checks=[snap.base,snap.head].map(revision=>({name:'check',status:'passed',revision}));
    assert.deepEqual(compile({checks}).checks.map(c=>c.status),['stale','passed']);
    const before=compile({result:undefined,brief:[{...chapter,line:2}]});
    assert.equal(before.steps.result.length,0);
    assert.equal(before.files[0].view,'before');
});
test('new and removed files open only on the existing side',()=>{
    for (const side of ['current','previous']){
        const git=structuredClone(snap);
        git.sources[file][side]=null;git.sources[file].edits=[];
        const data=compile({result:[{...chapter,line:1}]},git);
        assert.equal(data.files[0].view,side==='previous'?'after':'before');
        assert.throws(()=>compile({result:[{...chapter,line:1,view:'diff'}]},git));
    }
});
test('recordings and screenshots are optional and scoped to an explicit media root',t=>{
    const dir=temp(t);
    const frames=[{at:0,image:'frame.png'}];
    const withFrame={result:[{...chapter,frames}]};
    assert.throws(()=>compile(withFrame),/media/);
    symlinkSync(input,join(dir,'frame.png'));
    assert.throws(()=>compile(withFrame,snap,dir));
    frames[0].image='../frame.png';
    assert.throws(()=>compile(withFrame,snap,dir),/путь/);
    frames[0].at=.5;
    assert.throws(()=>compile(withFrame,snap,dir),/кадры/);
    const options={voices:[{label:'Voice',result:{ends:[1,2],file:'recording.mp3'}}]};
    assert.throws(()=>compile(options,snap,dir),/возрастающие/);
    writeFileSync(join(dir,'recording.mp3'),'unrelated');
    options.voices[0].result.ends=[2];
    assert.throws(()=>compile(options,snap,dir),/MP3/);
});
test('camera and markers preserve their relative position within a chapter',()=>{
    const keyframes=[[0,'a',.25,.2],[.5,'b',.75,.2]];
    assert.equal(frameAt(keyframes,.25,false).x,.5);
    assert.equal(frameAt(keyframes,.25,true).x,.25);
    const thread={phase:'brief',index:1,p:.5};
    assert.equal(when(thread,{v:{brief:{ends:[2,9]}}},'v'),5.5);
    const pins=clusters([.7,.1,.12].map(ratio=>({ratio,thread})),500);
    assert.deepEqual(pins.map(pin=>pin.threads.length),[2,1]);
});
test('fragment edges never split an edited range',()=>{
    const file={previous:'a\nx\ne\n',current:'a\nb\nc\nd\ne\n',edits:[[1,1,1,3]]};
    const part=getWindow(file,'diff',3,0,0);
    assert.equal(part.doc,'b\nc\nd');
    assert.equal(part.original,'x');
});
test('a partial comparison includes the deletion after the last remaining line',()=>{
    const current=Array.from({length:100},(_,i)=>String(i+1)).join('\n')+'\n';
    const file={previous:current+'deleted\n',current,edits:[[100,1,100,0]]};
    for(const n of [15,40,100]){
        const {doc,original}=getWindow(file,'diff',100,n,n);
        assert.equal(original,doc+'\ndeleted');
    }
});
test('draft, validate and render use the same two local commits, without overwriting by default',async t=>{
    const repo=sampleRepo(),dir=temp(t);
    t.after(()=>rmSync(repo,{recursive:true,force:true}));
    const plan=loadStory({repo,input});
    const initial=draft({repo,project:'Sample',title:'Test',base:'HEAD~1',head:'HEAD',paths:Object.keys(plan.sources)});
    assert.equal(initial.head,plan.head);
    assert.equal(parse(initial).result.length,2);
    const path=await publish(plan,{dir,name:'test'});
    const output=readFileSync(path,'utf8');
    assert.equal(statSync(path).mode & 0o777,0o600);
    assert(!output.includes('@@script@@'));
    assert(!output.includes('@@spec@@'));
    await assert.rejects(publish(plan,{dir,name:'test'}),/существует/);
    await assert.rejects(publish(plan,{dir,name:'../tmp'}));
    await publish(plan,{dir,name:'test',replace:true});
    assert.equal(readFileSync(path,'utf8'),output);
});

test('different PNG bytes at the same path isolate discussions',t=>{
    const dir=temp(t);
    const story={result:[{...chapter,frames:[{at:0,image:'frame.png'}]}]};
    const first=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=','base64');
    const second=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
    const file=join(dir,'frame.png');
    writeFileSync(file,first);
    const a=compile(story,snap,dir);
    writeFileSync(file,second);
    const b=compile(story,snap,dir);
    assert.notEqual(a.id,b.id);
});
