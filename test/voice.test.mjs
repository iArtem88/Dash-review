// CI runs this file on its own on Windows, without the npm script: take the Russian default here as well.
import './setup-env.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {chmodSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter,dirname,join,resolve} from 'node:path';
import {installedVoice,packageRoot,voiceProfile,voiceRoots} from '../src/home.mjs';
import {languages,withLanguage} from '../src/messages.mjs';
import {doctor,voicePlan,voices} from '../src/setup.mjs';
import {createBridge} from '../src/bridge.mjs';
import {readSpec} from '../src/render.mjs';
import {sampleRepo} from '../examples/dashboard/demo.mjs';

const cli=join(packageRoot,'src/cli.mjs');
const unix=process.platform!=='win32';
const sandbox=t=>{
    const dir=mkdtempSync(join(tmpdir(),'dash-review-voices-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    return dir;
};
// A profile that only exists: enough for the lookup, and any attempt to speak with it fails loudly.
const install=(root,lang,text='{}')=>{
    const profile=voiceProfile(root,lang);
    mkdirSync(dirname(profile),{recursive:true});
    writeFileSync(profile,text);
    return profile;
};
const libraries=root=>mkdirSync(join(root,'libs','piper_tts-1.9.2.dist-info'),{recursive:true});
const narrated=data=>Object.values(data.voices).some(voice=>voice.brief?.audio||voice.result?.audio);

test('a voice is found by language: Russian at the old path, the others in a directory each',t=>{
    const data=join(sandbox(t),'data'),root=join(data,'voice'),env={DASH_REVIEW_HOME:data};
    for(const lang of languages)assert.equal(installedVoice(lang,env),null);
    install(root,'ru');
    assert.deepEqual(installedVoice('ru',env),{profile:join(root,'voice.json'),media:join(data,'media')});
    // The Russian voice never answers for another language.
    assert.equal(installedVoice('en',env),null);
    assert.equal(installedVoice('uk',env),null);
    install(root,'en');
    assert.deepEqual(installedVoice('en',env),{profile:join(root,'en','voice.json'),media:join(data,'media')});
    assert.equal(installedVoice('uk',env),null);
    // A language is two lowercase letters: nothing else is turned into a path.
    for(const lang of [undefined,null,'','de','EN','eng','..','en/..',7])assert.equal(installedVoice(lang,env),null,String(lang));
});

test('the directory named by DASH_REVIEW_VOICE_DIR is read first, then the data directory',t=>{
    const home=sandbox(t),image=join(home,'image'),data=join(home,'data'),root=join(data,'voice');
    const env={DASH_REVIEW_HOME:data,DASH_REVIEW_VOICE_DIR:image};
    assert.deepEqual(voiceRoots(env),[image,root]);
    assert.deepEqual(voiceRoots({DASH_REVIEW_HOME:data}),[root]);
    assert.deepEqual(voiceRoots({DASH_REVIEW_HOME:data,DASH_REVIEW_VOICE_DIR:root}),[root]);
    // The engine image holds Russian; English was added to the mounted data later.
    install(image,'ru');
    install(root,'en');
    assert.equal(installedVoice('ru',env).profile,join(image,'voice.json'));
    assert.equal(installedVoice('en',env).profile,join(root,'en','voice.json'));
    assert.equal(installedVoice('uk',env),null);
    // The same language in both places: the named directory wins. The recordings stay in the data directory.
    install(root,'ru');
    install(image,'en');
    assert.deepEqual(installedVoice('ru',env),{profile:join(image,'voice.json'),media:join(data,'media')});
    assert.deepEqual(installedVoice('en',env),{profile:join(image,'en','voice.json'),media:join(data,'media')});
});

test('every engine language has one pinned voice and only Russian has a pronunciation dictionary',()=>{
    assert.deepEqual(Object.keys(voices).sort(),[...languages].sort());
    for(const [lang,voice] of Object.entries(voices)){
        assert.match(voice.path,new RegExp('^'+lang+'/'+lang+'_[A-Z]{2}/[a-z_]+/medium/'+lang+'_[A-Z]{2}-[a-z_]+-medium$'));
        for(const sum of [voice.onnx,voice.config])assert.match(sum,/^[a-f0-9]{64}$/);
        assert.match(voice.label,/ · Piper$/);
    }
    assert.equal(new Set(Object.values(voices).flatMap(voice=>[voice.onnx,voice.config,voice.label])).size,9);
    assert.deepEqual(Object.keys(voices).filter(lang=>voices[lang].dictionary),['ru']);
});

test('setup voice plans one model and one profile per language and installs the libraries once',t=>{
    const data=join(sandbox(t),'data'),root=join(data,'voice'),env={DASH_REVIEW_HOME:data};
    const ru=voicePlan('ru',env);
    assert.equal(ru.profile,join(root,'voice.json'));
    assert.deepEqual([ru.content.label,ru.content.libs,ru.content.model],['Денис · Piper','./libs','./ru_RU-denis-medium.onnx']);
    assert.equal(ru.content.dictionary.API,'эй пи ай');
    assert.deepEqual(ru.pip.slice(-3),['--target',join(root,'libs'),'piper-tts==1.9.2']);
    const en=voicePlan('en',env);
    assert.equal(en.profile,join(root,'en','voice.json'));
    assert.deepEqual(en.content,{label:'LJ Speech · Piper',libs:'../libs',model:'./en_US-ljspeech-medium.onnx'});
    assert.deepEqual(en.files.map(file=>[file.url,file.target,file.sha256]),[
        ['https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ljspeech/medium/en_US-ljspeech-medium.onnx',
            join(root,'en','en_US-ljspeech-medium.onnx'),voices.en.onnx],
        ['https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ljspeech/medium/en_US-ljspeech-medium.onnx.json',
            join(root,'en','en_US-ljspeech-medium.onnx.json'),voices.en.config]]);
    assert.deepEqual(en.pip.slice(-3),ru.pip.slice(-3));
    // Planning writes nothing.
    assert.equal(existsSync(data),false);
    // Once the libraries are there, the next language only adds its model.
    libraries(root);
    const uk=voicePlan('uk',env);
    assert.equal(uk.pip,null);
    assert.equal(uk.libs,join(root,'libs'));
    assert.deepEqual(uk.content,{label:'Лада · Piper',libs:'../libs',model:'./uk_UA-lada-medium.onnx'});
    assert.equal(uk.files[0].target,join(root,'uk','uk_UA-lada-medium.onnx'));
});

test('inside the engine container a voice goes to the mounted data and uses the libraries of the image',t=>{
    const home=sandbox(t),image=join(home,'image'),data=join(home,'data');
    const building={DASH_REVIEW_VOICE_DIR:image,DASH_REVIEW_HOME:join(home,'unused')};
    const running={DASH_REVIEW_VOICE_DIR:image,DASH_REVIEW_HOME:data,DASH_REVIEW_CONTAINER:'1'};
    // While the image is built the voice goes into it.
    assert.equal(voicePlan('ru',building).profile,join(image,'voice.json'));
    assert.equal(voicePlan('ru',building).content.libs,'./libs');
    // An image without a voice: the libraries are installed into the data directory as well.
    const bare=voicePlan('en',running);
    assert.equal(bare.profile,join(data,'voice','en','voice.json'));
    assert.deepEqual([bare.pip.at(-2),bare.content.libs],[join(data,'voice','libs'),'../libs']);
    // An image with the Russian voice: its libraries are shared and named by their full path.
    libraries(image);
    const added=voicePlan('en',running);
    assert.equal(added.profile,join(data,'voice','en','voice.json'));
    assert.deepEqual([added.pip,added.libs,added.content.libs],[null,join(image,'libs'),join(image,'libs')]);
    assert.equal(added.files[0].target,join(data,'voice','en','en_US-ljspeech-medium.onnx'));
});

test('setup voice --print shows the plan for the chosen language and touches nothing',t=>{
    const home=join(sandbox(t),'home'),env={...process.env,DASH_REVIEW_HOME:home,DASH_REVIEW_DOCKER:'0'};
    delete env.DASH_REVIEW_VOICE_DIR;
    const print=(...args)=>spawnSync(process.execPath,[cli,'setup','voice','--print',...args],{env,encoding:'utf8'});
    const uk=print('--lang','uk');
    assert.equal(uk.status,0,uk.stderr);
    assert.match(uk.stdout,/pip install [^\n]*piper-tts==1\.9\.2\n/);
    assert.ok(uk.stdout.includes('/uk/uk_UA/lada/medium/uk_UA-lada-medium.onnx.json'));
    assert.ok(uk.stdout.includes(join(home,'voice','uk','voice.json')));
    assert.doesNotMatch(uk.stdout,/denis|ljspeech/);
    // Without --lang the voice is the one of the engine language, which the tests pin to Russian.
    const own=print();
    assert.ok(own.stdout.includes('/ru/ru_RU/denis/medium/ru_RU-denis-medium.onnx'));
    assert.ok(own.stdout.includes(join(home,'voice','voice.json')));
    assert.equal(print('--lang','de').status,1);
    assert.equal(existsSync(home),false);
});

test('the command line uses the installed voice only for a walkthrough in its language and names the command otherwise',{skip:!unix},t=>{
    const repo=sampleRepo(),home=sandbox(t);
    t.after(()=>rmSync(repo,{recursive:true,force:true}));
    // The Russian voice here cannot speak: a build that reaches for it fails.
    install(join(home,'voice'),'ru');
    const env={...process.env,DASH_REVIEW_HOME:home,DASH_REVIEW_DOCKER:'0'};
    delete env.DASH_REVIEW_VOICE_DIR;
    const run=(...args)=>spawnSync(process.execPath,[cli,...args,'--repo',repo],{cwd:home,env,encoding:'utf8'});
    const en=run('--lang','en','auto','--file','src/orders.js','--name','en');
    assert.equal(en.status,0,en.stderr);
    assert.equal(en.stderr,'Dash Review · No voice is installed for the language of this walkthrough (en): it has subtitles only. Install: dash-review setup voice --lang en\n');
    const built=readSpec(readFileSync(en.stdout.trim(),'utf8'));
    assert.deepEqual([built.lang,narrated(built)],['en',false]);
    const uk=run('--lang','uk','auto','--file','src/orders.js','--name','uk');
    assert.equal(uk.status,0,uk.stderr);
    assert.match(uk.stderr,/^Dash Review · Для мови цього розбору \(uk\) голос не встановлено[^\n]*dash-review setup voice --lang uk\n$/);
    // The operator who asked for no voice, or for the story as JSON, is told nothing.
    assert.deepEqual((({status,stderr})=>[status,stderr])(run('--lang','en','auto','--file','src/orders.js','--name','quiet','--no-voice')),[0,'']);
    assert.deepEqual((({status,stderr})=>[status,stderr])(run('--lang','en','auto','--file','src/orders.js','--json')),[0,'']);
    // The language of the story decides, not the language of the operator.
    writeFileSync(join(home,'story.json'),JSON.stringify({version:1,lang:'en',project:'Sample',title:'Orders',base:'HEAD~1',head:'HEAD',
        files:['src/orders.js'],result:[{title:'Rule',text:'The rule.',path:'src/orders.js',line:1}]}));
    const mixed=run('build','story.json','--name','mixed');
    assert.equal(mixed.status,0,mixed.stderr);
    // The advice was already given for this language on this machine: it is not repeated on every build.
    assert.equal(mixed.stderr,'');
    assert.deepEqual(JSON.parse(readFileSync(join(home,'settings.json'),'utf8')).voiceHints,['en','uk']);
    // A Russian walkthrough does reach for the Russian voice.
    const ru=run('auto','--file','src/orders.js','--name','ru');
    assert.equal(ru.status,1);
    assert.match(ru.stderr,/в профиле Piper/);
    assert.equal(run('auto','--file','src/orders.js','--name','ru','--no-voice').status,0);
});

test('the bridge asks for the voice of each walkthrough by its language and passes the hint to the agent',{skip:!unix},async t=>{
    const repo=sampleRepo(),home=sandbox(t),asked=[];
    t.after(()=>rmSync(repo,{recursive:true,force:true}));
    const profile=install(join(home,'voice'),'ru');
    const installed=lang=>{asked.push(lang);return lang==='ru'?{profile,media:join(home,'media')}:null};
    const call=async (bridge,lang)=>{
        const response=await bridge.handle({id:asked.length+1,jsonrpc:'2.0',method:'tools/call',
            params:{name:'dash_review_auto',arguments:{paths:['src/orders.js'],lang}}});
        const [{text}]=response.result.content;
        return response.result.isError?{error:text}:JSON.parse(text);
    };
    const bridge=createBridge({repo,dir:join(home,'sessions'),installed});
    mkdirSync(join(home,'sessions'));
    // Which hints were given is remembered in the data directory: keep that out of the checkout.
    const before=process.env.DASH_REVIEW_HOME;
    process.env.DASH_REVIEW_HOME=home;
    t.after(()=>{if(before===undefined)delete process.env.DASH_REVIEW_HOME;else process.env.DASH_REVIEW_HOME=before});
    try {
        const en=await call(bridge,'en');
        assert.equal(en.narrated,false);
        assert.equal(en.hint,'Для языка этого разбора (en) голос не установлен, остаются субтитры. Установить: dash-review setup voice --lang en');
        assert.match((await call(bridge,'uk')).hint,/setup voice --lang uk$/);
        // Once per language: the second English walkthrough carries no hint.
        assert.equal(Object.hasOwn(await call(bridge,'en'),'hint'),false);
        // The Russian walkthrough gets the Russian profile, which is unreadable here.
        assert.match((await call(bridge,'ru')).error,/в профиле Piper/);
        assert.deepEqual(asked,['en','uk','en','ru']);
    } finally { await bridge.close(); }
    // Without installed voices to choose from (an explicit profile or ready recordings) there is nothing to hint at.
    const plain=createBridge({repo,dir:join(home,'sessions')});
    try { assert.equal(Object.hasOwn(await call(plain,'en'),'hint'),false); }
    finally { await plain.close(); }
});

test('doctor lists the installed voices and the command for the engine language',async t=>{
    const home=sandbox(t),root=join(home,'voice'),env={DASH_REVIEW_HOME:home,DASH_REVIEW_DOCKER:'0'};
    const missing=lines=>lines.filter(line=>line.includes('dash-review setup voice'));
    assert.deepEqual(missing((await doctor(env,'linux')).lines),
        ['· Для языка движка (ru) голос не установлен · dash-review setup voice --lang ru (без него остаются субтитры)']);
    install(root,'ru');
    install(root,'en');
    const {lines}=await doctor(env,'linux');
    assert.ok(lines.includes('✓ Голос: ru · '+join(root,'voice.json')));
    assert.ok(lines.includes('✓ Голос: en · '+join(root,'en','voice.json')));
    assert.deepEqual(missing(lines),[]);
    const uk=await withLanguage('uk',()=>doctor(env,'linux'));
    assert.ok(uk.lines.includes('✓ Голос: en · '+join(root,'en','voice.json')));
    assert.deepEqual(missing(uk.lines),['· Для мови рушія (uk) голос не встановлено · dash-review setup voice --lang uk (без нього лишаються субтитри)']);
    // With the engine in a container the Russian voice is in the image: only another language needs the command.
    const contained={DASH_REVIEW_HOME:join(home,'empty')};
    assert.deepEqual(missing((await doctor(contained,'win32')).lines),[]);
    assert.equal(missing((await withLanguage('en',()=>doctor(contained,'win32'))).lines).length,1);
    assert.ok((await withLanguage('en',()=>doctor({DASH_REVIEW_HOME:home},'win32'))).lines.includes('✓ Voice: en · '+join(root,'en','voice.json')));
});

test('with the engine in a container setup voice runs there, with the language and the data directory of the host',{skip:!unix},async t=>{
    const {dockerPlan,image}=await import('../src/docker.mjs');
    const plan=dockerPlan('setup',['voice'],{cwd:'/srv/dev/shop',env:{DASH_REVIEW_LANG:'uk'},platform:'linux',data:'/srv/dev/.dash-review',user:'1000:1000'});
    assert.deepEqual(plan.slice(plan.indexOf(image)),[image,'setup','voice']);
    for(const part of ['-v /srv/dev/.dash-review:/data','-e DASH_REVIEW_LANG=uk','--user 1000:1000'])assert.ok(plan.join(' ').includes(part),part);
    // A stand-in for Docker records how the command line calls it.
    const dir=sandbox(t),bin=join(dir,'bin'),log=join(dir,'calls.log'),home=join(dir,'home');
    mkdirSync(bin);
    writeFileSync(join(bin,'docker'),'#!/bin/sh\nprintf \'%s\\n\' "$*" >> "'+log+'"\n');
    chmodSync(join(bin,'docker'),0o755);
    const env={...process.env,PATH:bin+delimiter+process.env.PATH,DASH_REVIEW_HOME:home,DASH_REVIEW_DOCKER:'1'};
    delete env.DASH_REVIEW_CONTAINER;
    const done=spawnSync(process.execPath,[cli,'setup','voice','--lang','en'],{cwd:dir,env,encoding:'utf8'});
    assert.equal(done.status,0,done.stderr);
    const run=readFileSync(log,'utf8').trim().split('\n').at(-1);
    assert.match(run,new RegExp('^run .* -v '+home+':/data .* -e DASH_REVIEW_LANG=en '+image+' setup voice$'));
    // The plan is printed on the host, and without the container mode nothing is sent to Docker.
    const before=readFileSync(log,'utf8');
    assert.equal(spawnSync(process.execPath,[cli,'setup','voice','--lang','en','--print'],{cwd:dir,env,encoding:'utf8'}).status,0);
    assert.equal(readFileSync(log,'utf8'),before);
});

// The same real profile as in piper.test.mjs: a Russian voice with its libraries.
const profilePath=process.env.DASH_REVIEW_TEST_PIPER;
test('an installed voice narrates a walkthrough in its language and stays silent for another',
    {skip:!profilePath&&'Set DASH_REVIEW_TEST_PIPER to a trusted local voice profile'},t=>{
    const repo=sampleRepo(),home=sandbox(t);
    t.after(()=>rmSync(repo,{recursive:true,force:true}));
    const source=JSON.parse(readFileSync(profilePath,'utf8')),base=dirname(resolve(profilePath));
    install(join(home,'voice'),'ru',JSON.stringify({...source,libs:resolve(base,source.libs),model:resolve(base,source.model)}));
    const env={...process.env,DASH_REVIEW_HOME:home,DASH_REVIEW_DOCKER:'0'};
    delete env.DASH_REVIEW_VOICE_DIR;
    const auto=(lang,name)=>spawnSync(process.execPath,[cli,'--lang',lang,'auto','--repo',repo,'--file','src/orders.js','--name',name],
        {cwd:home,env,encoding:'utf8'});
    const ru=auto('ru','ru');
    assert.deepEqual([ru.status,ru.stderr],[0,'']);
    const spoken=readSpec(readFileSync(ru.stdout.trim(),'utf8'));
    assert.equal(narrated(spoken),true);
    assert.equal(spoken.voices.v0.label,source.label);
    const en=auto('en','en');
    assert.equal(en.status,0,en.stderr);
    assert.match(en.stderr,/setup voice --lang en\n$/);
    assert.equal(narrated(readSpec(readFileSync(en.stdout.trim(),'utf8'))),false);
});
