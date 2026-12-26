import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync,mkdtempSync,readFileSync,rmSync,statSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {input,sampleRepo} from '../examples/dashboard/demo.mjs';
import {loadStory,publish} from '../src/build.mjs';
import {readSpec} from '../src/render.mjs';

const root = mkdtempSync(join(tmpdir(),'dash-review-capture-'));
const repo = sampleRepo();
const cli = fileURLToPath(new URL('../src/capture.mjs',import.meta.url));
const example = fileURLToPath(new URL('../examples/capture/',import.meta.url));
const out = join(root,'parcel');
const parcel = join(example,'parcel.html');
const plan = join(example,'steps.json');
const bad = join(root,'failed');

function fixture(name,body) {
    const path = join(root,name);
    writeFileSync(path,typeof body === 'string' ? body : JSON.stringify(body),{flag:'wx'});
    return path;
}

function capture({story=input,html=parcel,steps=plan,phase='result',chapter='1',dir=bad},error) {
    const result = spawnSync(process.execPath,[cli,story,'--html',html,'--steps',steps,'--phase',phase,
        '--chapter',chapter,'--out',dir],{encoding:'utf8',timeout:55000});
    assert.ifError(result.error);
    assert.equal(result.status,error ? 1 : 0,result.stderr);
    if (error) {
        assert.match(result.stderr,error);
        assert.equal(result.stdout,'');
        assert(!existsSync(bad));
    } else assert.equal(result.stdout.trim(),join(dir,'story.json'));
}

try {
    const source = readFileSync(input);
    const shot = {action:'screenshot',at:0};
    capture({html:'https://fixture.invalid/'},/локальный путь/);
    capture({chapter:'3'},/такой главы/);
    capture({steps:fixture('duplicate.json','[{"action":"screenshot","at":1,"at":0}]')},/Повторяющийся/);
    capture({steps:fixture('order.json',[shot,shot])},/время кадра/);
    capture({steps:fixture('count.json',Array.from({length:61},(_,i)=>({...shot,at:i/61})))},/до 60 снимков/);
    capture({steps:fixture('extra.json',[{...shot,script:'ignored'}])},/шаг 1/);
    capture({steps:fixture('target.json',[{action:'click',id:'a,body'},shot])},/шаг 1/);
    const link = join(root,'link.html');
    symlinkSync(parcel,link);
    capture({html:link},/ссылок/);

    capture({dir:out});
    const story = join(out,'story.json');
    const bytes = readFileSync(story);
    const copy = JSON.parse(bytes);
    const frames = copy.result[0].frames;
    delete copy.result[0].frames;
    assert.deepEqual(copy,JSON.parse(source));
    assert.deepEqual(readFileSync(input),source);
    assert.deepEqual(frames.map(f=>f.at),[0,0.23,0.45,0.62,0.83]);
    assert.equal(statSync(out).mode & 0o777,0o700);
    for (const frame of frames) {
        assert(frame.x > 0 && frame.x < 1 && frame.y > 0 && frame.y < 1);
        assert.equal(statSync(join(out,frame.image)).mode & 0o777,0o600);
    }
    const data = loadStory({repo,input:story,media:out});
    const target = data.steps.result[0].target;
    assert.equal(target.width,1120);
    assert.equal(target.height,700);
    assert.equal(target.frames.length,5);
    assert.notEqual(data.screens.s0,data.screens.s1);
    assert.notEqual(data.screens.s2,data.screens.s3);
    const artifact = await publish(data,{dir:root,name:'recording'});
    assert.deepEqual(readSpec(readFileSync(artifact,'utf8')),JSON.parse(JSON.stringify(data)));
    capture({dir:out},/уже существует/);
    capture({story},/уже есть снимки/);
    assert.deepEqual(readFileSync(story),bytes);

    const basic = fixture('basic.json',[shot]);
    capture({html:fixture('resource.html','<!doctype html><img src="/unavailable.png">'),steps:basic},/автономный HTML|другому ресурсу/);
    capture({html:fixture('script.html','<!doctype html><script>throw Error()</script>'),steps:basic},/автономный HTML/);
    capture({html:fixture('ambiguous.html','<b id="item">A</b><b id="item">B</b>'),
        steps:fixture('ambiguous.json',[{action:'click',id:'item'},shot])},/шаг 1/);

    const scrolled = join(root,'scrolled');
    capture({html:fixture('scroll.html','<p style="margin-top:1500px" id="end">End</p>'),
        steps:fixture('scroll.json',[shot,{action:'scroll',id:'end'},{action:'screenshot',id:'end',at:0.5}]),
        dir:scrolled,phase:'brief',chapter:'2'});
    const scrollFrames = JSON.parse(readFileSync(join(scrolled,'story.json'))).brief[1].frames;
    assert(!('x' in scrollFrames[0]));
    assert(scrollFrames[1].y > 0 && scrollFrames[1].y < 1);
    console.log('Chrome · Parcel · 5 PNG · dashboard v1 · ограничения ввода и повторной записи · OK');
} finally {
    rmSync(repo,{recursive:true,force:true});
    rmSync(root,{recursive:true,force:true});
}
