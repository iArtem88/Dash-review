import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,readdirSync,statSync,symlinkSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {readPiper,addSpeech,synthesize} from '../src/piper.mjs';
import {prepare} from '../src/clips.mjs';
import {openMedia} from '../src/media.mjs';
import {createBridge} from '../src/bridge.mjs';
import {readSpec} from '../src/render.mjs';
import {sampleRepo} from '../examples/dashboard/demo.mjs';

function directory(t) {
    const dir=mkdtempSync(join(tmpdir(),'dash-review-voice-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    return dir;
}

function fixture(t){
    const dir=directory(t),path=join(dir,'voice.json');
    const model=join(dir,'voice.onnx');
    const profile={label:'Host',model:'voice.onnx',libs:'.',dictionary:{API:'эй пи ай'}};
    const config={audio:{sample_rate:22050},phoneme_type:'espeak',num_speakers:1};
    const save=()=>{
        writeFileSync(path,JSON.stringify(profile));
        writeFileSync(model+'.json',JSON.stringify(config));
    };
    writeFileSync(model,'inert');
    save();
    return {dir,path,profile,model,config,save};
}

test('Piper keys follow the exact model, settings and applied pronunciations only',t=>{
    const {path,profile,model,config,dir,save}=fixture(t);
    const script={brief:[{text:'API и ApiTest.'}],result:[{text:'Пример.'},{text:'API и ApiTest.'}]};
    const keys=()=>prepare(script,profile.label,dir,readPiper(path)).missing.map(item=>item.file);
    assert.equal(readPiper(path).pronounce('API и ApiTest.'),'эй пи ай и ApiTest.');
    const original=keys();
    assert.equal(original.length,2);
    assert.notEqual(prepare(script,profile.label,dir).missing[0].file,original[0]);
    profile.dictionary.Other='другое';
    save();
    assert.deepEqual(keys(),original);
    profile.dictionary.API='апи';
    save();
    const changed=keys();
    assert.notEqual(changed[0],original[0]);
    assert.equal(changed[1],original[1]);
    config.audio.sample_rate=24000;
    save();
    const adjusted=keys();
    assert.ok(adjusted.every((key,i)=>key!==changed[i]));
    writeFileSync(model,'new');
    assert.ok(keys().every((key,i)=>key!==adjusted[i]));
});

test('dictionary changes never affect an imported check even with duplicate captions',t=>{
    const {path,profile,dir,save}=fixture(t);
    const text='Тест не прошёл.';
    profile.dictionary={'не':','};
    save();
    const script={brief:[{text}],result:[{text,check:'test-1'}]};
    const {missing}=prepare(script,profile.label,dir,readPiper(path));
    assert.equal(missing.length,2);
    assert.equal(missing[0].spoken,'Тест , прошёл.');
    assert.equal(missing[1].spoken,text);
    assert.notEqual(missing[0].file,missing[1].file);
});

test('the output cannot overwrite the voice profile or model configuration',t=>{
    const {dir,model,path}=fixture(t);
    const cli=join(import.meta.dirname,'../src/narrate.mjs');
    for (const file of [path,model+'.json']){
        const before=readFileSync(file);
        assert.throws(()=>execFileSync(process.execPath,[cli,'assemble',join(import.meta.dirname,'../examples/dashboard/story.json'),
            '--piper',path,'--media',dir,'--out',file,'--replace'],{stdio:'pipe'}),/отдельный/);
        assert.deepEqual(readFileSync(file),before);
    }
});

test('untrusted input cannot select Piper, failed synthesis never publishes a partial batch',{skip:process.platform!=='linux'&&'the working copy is read on Linux only'},async t=>{
    const {path,dir,config,model,profile,save}=fixture(t);
    const api=createBridge({repo:dir,dir});
    const result=await api.handle({id:1,jsonrpc:'2.0',method:'tools/call',
        params:{name:'dash_review_auto',arguments:{paths:['file.js'],piper:path}}});
    assert.equal(result.result.isError,true);
    await api.close();
    const voice=readPiper(path);
    assert.throws(()=>voice.pronounce('[[a]]'),/команд/);
    const script={brief:[{text:'Проверка.'}]};
    await assert.rejects(synthesize(script,voice,dir),/piper-tts/);
    assert(!readdirSync(dir).some(file=>file.endsWith('.wav')));
    const alias=join(dir,'alias');
    symlinkSync(dir,alias);
    await assert.rejects(synthesize(script,voice,alias),/каталог/);
    profile.model=alias+'/voice.onnx';
    save();
    assert.throws(()=>readPiper(path),/ссыл/);
    profile.model=model;
    config.phoneme_type='unsupported';
    save();
    assert.throws(()=>readPiper(path),/espeak/);
    config.phoneme_type='espeak';
    profile.command='unused';
    save();
    assert.throws(()=>readPiper(path),/профиле/);
});

const profilePath=process.env.DASH_REVIEW_TEST_PIPER;
test('installed Piper renders both phases once, reuses the cache and preserves captions',
    {skip:!profilePath&&'Set DASH_REVIEW_TEST_PIPER to a trusted local voice profile'},async t=>{
    const dir=join(directory(t),'new','cache');
    const data={id:'fixture',steps:{brief:[{caption:'Первая фраза.'}],result:[{caption:'Вторая фраза.'}]},
        voices:{v0:{label:'Субтитры'}},screens:{}};
    const first=await addSpeech(data,profilePath,dir);
    const files=readdirSync(dir);
    assert.equal(files.length,2);
    for(const file of files) assert.equal(statSync(join(dir,file)).mode&0o777,0o600);
    assert.notEqual(first.id,data.id);
    const {v0}=first.voices;
    for(const phase of ['brief','result']){
        const wav=Buffer.from(v0[phase].audio.split(',')[1],'base64');
        assert.equal(wav.toString('ascii',0,4),'RIFF');
        assert(wav.subarray(44).some(value=>value));
        assert.equal((wav.length-44)/wav.readUInt32LE(28),v0[phase].ends[0]);
    }
    assert.deepEqual(await addSpeech(data,profilePath,dir),first);
    await assert.rejects(addSpeech(first,profilePath,dir),/уже есть/);
    const story={version:1,project:'Fixture',title:'Check',base:'HEAD~1',head:'HEAD',files:['src/orders.js'],
        brief:[{path:'src/orders.js',line:1,title:'One',text:'Первая фраза.'}],result:[{path:'src/orders.js',line:1,title:'Two',text:'Вторая фраза.'}]};
    const source=join(dir,'story.json'),out=join(dir,'spoken.json');
    writeFileSync(source,JSON.stringify(story));
    const run=(cmd,...args)=>execFileSync(process.execPath,[join(import.meta.dirname,'../src/narrate.mjs'),
        cmd,source,'--piper',profilePath,'--media',dir,...args],{stdio:'pipe',encoding:'utf8'});
    assert.deepEqual(JSON.parse(run('plan')).clips,[]);
    run('assemble','--out',out);
    const spoken=JSON.parse(readFileSync(out));
    assert.deepEqual(openMedia(dir).tracks(spoken.voices,data.steps),first.voices);

    const repo=sampleRepo(),library=directory(t);
    t.after(()=>rmSync(repo,{recursive:true,force:true}));
    const cli=join(import.meta.dirname,'../src/cli.mjs');
    const path=execFileSync(process.execPath,[cli,'build',source,'--repo',repo,'--dir',library,
        '--media',dir,'--piper',profilePath],{stdio:'pipe',encoding:'utf8'}).trim();
    const unpack=file=>readSpec(readFileSync(file,'utf8'));
    const compiled=unpack(path);
    const host=createBridge({repo,dir:directory(t),media:dir,piper:profilePath});
    try {
        const response=await host.handle({id:2,jsonrpc:'2.0',method:'tools/call',
            params:{name:'dash_review_publish',arguments:{story}}});
        const result=JSON.parse(response.result.content[0].text);
        assert.equal(result.narrated,true);
        assert.equal(result.plan,undefined);
        const received=unpack(result.html);
        assert.equal(received.id,compiled.id);
        for (const phase of ['brief','result']){
            assert.deepEqual(compiled.voices.v0[phase],first.voices.v0[phase]);
            assert.deepEqual(received.voices.v0[phase],compiled.voices.v0[phase]);
        }
    } finally { await host.close(); }

    story.result[0].text='Другая фраза.';
    writeFileSync(source,JSON.stringify(story));
    const pending=JSON.parse(run('plan')).clips;
    assert.equal(pending.length,1);
    const original=readFileSync(join(dir,spoken.voices[0].brief.file));
    const originalTime=statSync(join(dir,spoken.voices[0].brief.file)).mtimeMs;
    run('assemble','--out',out,'--replace');
    const changed=JSON.parse(readFileSync(out)).voices[0];
    assert.deepEqual(changed.brief,spoken.voices[0].brief);
    assert.notDeepEqual(changed.result,spoken.voices[0].result);
    assert.deepEqual(readFileSync(join(dir,changed.brief.file)),original);
    assert.equal(statSync(join(dir,changed.brief.file)).mtimeMs,originalTime);
    assert.equal(readdirSync(dir).filter(name=>name.startsWith('clip-')).length,3);
});
