import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,mkdtempSync,readFileSync,rmSync,statSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {input} from '../examples/dashboard/demo.mjs';
import {parseStory} from '../src/story.mjs';
import {openMedia} from '../src/media.mjs';

const script = join(import.meta.dirname,'../src/narrate.mjs');
const voice = 'Рассказчик';
const recording = process.env.DASH_REVIEW_TEST_WAV;

function setup(t) {
    const dir = mkdtempSync(join(tmpdir(),'dash-review-narrate-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const media = join(dir,'media'), source = join(dir,'source.json'), out = join(dir,'out.json');
    const story = parseStory(readFileSync(input));
    story.result[0].text = story.brief[1].text;
    const save = () => writeFileSync(source,JSON.stringify(story));
    save();
    const call = (command,storyPath,label,...args) => execFileSync(process.execPath,
        [script,command,storyPath,'--media',media,'--voice',label,...args],{cwd:dir,encoding:'utf8',stdio:'pipe'}).trim();
    const plan = (label=voice) => JSON.parse(call('plan',source,label));
    const assemble = (path=source,label=voice,dest=out,...args) => call('assemble',path,label,'--out',dest,...args);
    return {media,source,out,story,save,plan,assemble};
}

test('plan includes only unique narration, keyed by the exact text and voice', t => {
    const {plan,story,save,assemble,out} = setup(t);
    const {clips} = plan();
    assert.deepEqual(plan(),{voice,clips:[...new Set([...story.brief,...story.result].map(c=>c.text))].map(text=>({
        file:'clip-'+createHash('sha256').update(JSON.stringify([voice,text])).digest('hex')+'.wav',text
    }))});
    assert.equal(clips.length,3);
    story.brief[0].title = 'Changed';
    story.result[1].text += '!';
    save();
    const changed = plan().clips;
    assert.deepEqual(changed.slice(0,2),clips.slice(0,2));
    assert.notEqual(changed[2].file,clips[2].file);
    assert.ok(plan('Other').clips.every((item,i)=>item.file!==changed[i].file));
    assert.throws(()=>assemble(),/Нет записей/);
    assert.ok(!existsSync(out));
});

test('rejects invalid scenarios, ambiguous voices and unsafe or malformed clip files', t => {
    const {plan,story,save,source,media} = setup(t);
    assert.throws(()=>plan(' '),/текстовые/);
    story.voices = [{label:voice},{label:voice}];
    save();
    assert.throws(()=>plan(),/неоднозначна/);
    delete story.voices;
    save();
    symlinkSync(tmpdir(),media);
    assert.throws(()=>plan(),/ссылок/);
    rmSync(media);
    const clip = join(media,plan().clips[0].file);
    symlinkSync(source,clip);
    assert.throws(()=>plan(),/ссылок/);
    rmSync(clip);
    writeFileSync(clip,'RIFF');
    assert.throws(()=>plan(),/PCM/);
    writeFileSync(source,'{"version":1,"version":1}');
    assert.throws(()=>plan(),/Повторяющийся/);
});

test('assembles existing recordings, preserves voices and refuses unsafe writes',
    {skip:!recording && 'Set DASH_REVIEW_TEST_WAV to a short canonical PCM16 WAV'}, t => {
    const {plan,story,save,source,media,out,assemble} = setup(t);
    const wav = readFileSync(recording);
    assert.equal(wav.toString('ascii',36,40),'data');
    const pcm = wav.subarray(44);
    const stride = wav.readUInt16LE(32), rate = wav.readUInt32LE(24);
    const frames = pcm.length / stride;
    const clips = plan().clips;
    const put = (clip,data) => writeFileSync(join(media,clip.file),data);
    put(clips[0],wav);
    assert.deepEqual(plan().clips,clips.slice(1));
    const altered = Buffer.from(wav);
    const otherRate = rate===24000 ? 22050 : 24000;
    altered.writeUInt32LE(otherRate,24);
    altered.writeUInt32LE(otherRate*stride,28);
    put(clips[1],altered);
    assert.throws(()=>assemble(),/частота/);
    put(clips[1],wav.subarray(0,-1));
    assert.throws(()=>assemble(),/PCM/);
    const shorter = Buffer.from(wav.subarray(0,-stride));
    shorter.writeUInt32LE(shorter.length-8,4);
    shorter.writeUInt32LE(shorter.length-44,40);
    put(clips[1],shorter);
    put(clips[2],wav);
    assert.deepEqual(plan().clips,[]);
    assert.equal(assemble(),out);
    const result = parseStory(readFileSync(out)), [first] = result.voices;
    assert.equal(statSync(out).mode & 0o777,0o600);
    for (const phase of ['brief','result']) {
        const track = readFileSync(join(media,first[phase].file));
        assert.equal(track.readUInt32LE(4),track.length-8);
        assert.equal(track.readUInt32LE(40),track.length-44);
        const parts = [pcm,shorter.subarray(44)];
        if (phase==='result') parts.reverse();
        assert.ok(track.subarray(44).equals(Buffer.concat(parts)));
        assert.deepEqual(first[phase].ends,[parts[0].length/stride/rate,(2*frames-1)/rate]);
        assert.match(first[phase].fingerprint,/^[a-f0-9]{64}$/);
    }
    const steps=Object.fromEntries(['brief','result'].map(key=>[key,result[key].map(ch=>({caption:ch.text}))]));
    const validate=(item=first,chapters=steps)=>openMedia(media).tracks([item],chapters);
    assert.equal(validate().v0.label,voice);
    for (const change of [
        (v,chapters)=>{chapters.result[0].caption+='!'},
        v=>{v.label+='!'},
        v=>{v.brief.ends[0]+=0.001},
        v=>{v.brief.fingerprint=v.result.fingerprint}
    ]) {
        const item=structuredClone(first),chapters=structuredClone(steps);
        change(item,chapters);
        assert.throws(()=>validate(item,chapters),/повторите монтаж/);
    }
    const path=join(media,first.brief.file);
    const original=readFileSync(path),changed=Buffer.from(original);
    changed[changed.length-1]^=1;
    writeFileSync(path,changed);
    assert.throws(()=>validate(),/повторите монтаж/);
    writeFileSync(path,original);
    const manual=structuredClone(first);
    delete manual.brief.fingerprint;
    assert.deepEqual(validate(manual),validate());
    assert.equal(assemble(),out);
    assert.throws(()=>assemble(source,voice,source,'--replace'),/отдельный/);
    assert.deepEqual(parseStory(readFileSync(source)),story);
    first.credit = 'Test';
    story.voices = [first];
    save();
    assert.throws(()=>assemble(),/уже существует/);
    assemble(source,voice,out,'--replace');
    assert.deepEqual(parseStory(readFileSync(out)).voices,[first]);
    for (const clip of plan('Other').clips) put(clip,wav);
    const dest = out+'.json';
    symlinkSync(source,dest);
    assert.throws(()=>assemble(out,'Other',dest,'--replace'),/Недопустимый/);
    rmSync(dest);
    assemble(out,'Other',dest);
    const voices = parseStory(readFileSync(dest)).voices;
    assert.deepEqual(voices[0],first);
    assert.equal(voices[1].label,'Other');

    story.result[1].text += '!';
    save();
    assert.deepEqual(plan().clips.map(c=>c.text),[story.result[1].text]);
    delete story.result;
    save();
    assemble(source,voice,out,'--replace');
    assert.deepEqual(parseStory(readFileSync(out)).voices,[{label:voice,credit:first.credit,brief:first.brief}]);
});
