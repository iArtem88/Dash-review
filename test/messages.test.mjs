import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readdirSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {detectLanguage,dictionaries,language,languages,speaker,t,takeLanguage,withLanguage} from '../src/messages.mjs';

const {en,ru,uk}=dictionaries;
const keys=Object.keys(en);
const cyrillic=/[Ѐ-ӿ]/;
const placeholders=text=>[...text.matchAll(/\{(\w+)(?:\|([^{}]*))?\}/g)];
const names=text=>[...new Set(placeholders(text).map(match=>match[1]))].sort();
const cli=fileURLToPath(new URL('../src/cli.mjs',import.meta.url));

test('the three dictionaries hold the same keys with the same parameters and no empty text',()=>{
    assert.deepEqual(languages,['en','ru','uk']);
    assert(keys.length>250);
    for(const lang of ['ru','uk'])assert.deepEqual(Object.keys(dictionaries[lang]),keys,lang);
    for(const key of keys){
        assert.match(key,/^[a-z]+\.[a-z][A-Za-z0-9]*$/);
        for(const lang of languages){
            const text=dictionaries[lang][key];
            assert(typeof text==='string' && text.trim(),lang+' '+key);
            assert.deepEqual(names(text),names(en[key]),lang+' '+key);
            // Every plural has a form for each category the language tells apart in whole numbers.
            for(const [,,forms] of placeholders(text))
                if(forms!==undefined)assert.equal(forms.split('|').length,lang==='en'?2:3,lang+' '+key);
            assert(!/\{[^{}]*$|^[^{}]*\}/.test(text.replace(/\{\w+(?:\|[^{}]*)?\}/g,'')),lang+' '+key);
        }
        assert(!cyrillic.test(en[key]),key);
    }
    // Russian and Ukrainian are translations, not copies of each other or of English:
    // a text without Cyrillic is a language-neutral pattern, the same in all three.
    const same=keys.filter(key=>ru[key]===uk[key] && cyrillic.test(ru[key]));
    assert(same.length<12,same.join(' '));
    for(const lang of [ru,uk])assert.deepEqual(keys.filter(key=>!cyrillic.test(lang[key]) && lang[key]!==en[key]),[]);
});

test('every key the engine uses exists and every key of the catalogue is used',()=>{
    const dir=fileURLToPath(new URL('../src/',import.meta.url));
    const source=readdirSync(dir).filter(name=>name.endsWith('.mjs') && name!=='messages.mjs')
        .map(name=>readFileSync(dir+name,'utf8')).join('\n');
    const modules=new Set(keys.map(key=>key.split('.')[0]));
    const used=[...source.matchAll(/'([a-z]+)\.([a-z][A-Za-z0-9]*)'/g)]
        .filter(([,module,name])=>modules.has(module) && !['json','mjs','html','md'].includes(name)).map(match=>match[0].slice(1,-1));
    assert(used.length>250);
    assert.deepEqual(used.filter(key=>!Object.hasOwn(en,key)),[]);
    // Three families are addressed by a computed name: the status of a file, of a check and the parser's refusal code.
    const families=['status.','check.','refusal.'];
    for(const prefix of families)assert(source.includes("'"+prefix+"'"),prefix);
    // lang.invalid is raised by the catalogue module itself.
    assert.deepEqual(keys.filter(key=>!used.includes(key) && !families.some(prefix=>key.startsWith(prefix))),['lang.invalid']);
    // The parser and the catalogue agree on the refusal codes.
    const parser=readFileSync(dir+'junit.py','utf8');
    const codes=new Set([...parser.matchAll(/(?:Reject|refuse)\('(\w+)'/g),...parser.matchAll(/Reject\('(\w+)' if [^)]*? else '(\w+)'/g)].flatMap(match=>match.slice(1)));
    assert.deepEqual([...codes].sort(),keys.filter(key=>key.startsWith('refusal.')).map(key=>key.slice(8)).sort());
    assert(!cyrillic.test(parser));
});

test('placeholders, plural forms and the English fallback',t0=>{
    assert.equal(t('git.fileRejected',{path:'a.js',reason:'{reason}'},'en'),'File "a.js" refused: {reason}');
    assert.equal(t('git.fileRejected',{path:'a.js',reason:'x'},'ru'),'Файл «a.js» отклонён: x');
    const files=(count,lang)=>t('git.tooManyFiles',{count,limit:400},lang).split('.')[0];
    assert.equal(files(1,'en'),'1 file selected, at most 400 allowed');
    assert.equal(files(21,'en'),'21 files selected, at most 400 allowed');
    assert.equal(files(21,'ru'),'Выбрано файлов — 21, допустимо не больше 400');
    assert.deepEqual([1,2,5,11,21,22,25,112,401].map(count=>files(count,'uk').split(',')[0]),
        ['Вибрано 1 файл','Вибрано 2 файли','Вибрано 5 файлів','Вибрано 11 файлів','Вибрано 21 файл','Вибрано 22 файли',
            'Вибрано 25 файлів','Вибрано 112 файлів','Вибрано 401 файл']);
    assert.equal(t('auto.lines',{count:1},'en'),'The file has 1 line.');
    assert.equal(t('auto.lines',{count:6},'en'),'The file has 6 lines.');
    assert.equal(t('auto.lines',{count:3},'uk'),'У файлі 3 рядки.');
    assert.equal(t('auto.lines',{count:6},'ru'),'Строк в файле — 6.');
    assert.equal(speaker('uk')('status.added'),'Додано');
    assert.throws(()=>speaker('de'),/en, ru, uk/);
    assert.throws(()=>t('no.such'),/Unknown message/);
    // A key missing from a translation is answered in English, with English plural rules.
    const kept=uk['git.andMore'];
    delete uk['git.andMore'];
    t0.after(()=>{uk['git.andMore']=kept});
    assert.equal(t('git.andMore',{count:4},'uk'),'And 4 more files');
    assert.equal(t('git.andMore',{count:4},'de'),'And 4 more files');
});

test('the language comes from DASH_REVIEW_LANG, then LC_ALL, LC_MESSAGES and LANG, else English',()=>{
    const cases=[
        [{DASH_REVIEW_LANG:'uk',LC_ALL:'ru_RU.UTF-8',LC_MESSAGES:'ru_RU',LANG:'ru_RU'},'uk'],
        [{DASH_REVIEW_LANG:'en',LANG:'ru_RU.UTF-8'},'en'],
        [{DASH_REVIEW_LANG:'ru'},'ru'],
        [{LC_ALL:'ru_RU.UTF-8',LC_MESSAGES:'uk_UA',LANG:'uk_UA'},'ru'],
        [{LC_ALL:'C',LANG:'ru_RU.UTF-8'},'en'],
        [{LC_MESSAGES:'uk_UA.UTF-8',LANG:'ru_RU.UTF-8'},'uk'],
        [{LC_ALL:'',LC_MESSAGES:'',LANG:'ru_RU.UTF-8'},'ru'],
        [{LANG:'uk_UA.UTF-8'},'uk'],[{LANG:'UK'},'uk'],[{LANG:'ru'},'ru'],
        [{LANG:'C'},'en'],[{LANG:'POSIX'},'en'],[{LANG:'C.UTF-8'},'en'],[{LANG:'en_US.UTF-8'},'en'],[{LANG:'de_DE.UTF-8'},'en'],[{},'en']
    ];
    for(const [env,expected] of cases)assert.equal(detectLanguage(env),expected,JSON.stringify(env));
});

test('--lang is taken out of argv wherever it stands and wins over the environment',()=>{
    const take=(...args)=>{const env={DASH_REVIEW_LANG:'ru'};return [takeLanguage(args,env),env.DASH_REVIEW_LANG]};
    assert.deepEqual(take('--lang','uk','auto','--file','a'),[['auto','--file','a'],'uk']);
    assert.deepEqual(take('auto','--file','a','--lang=en','--json'),[['auto','--file','a','--json'],'en']);
    assert.deepEqual(take('doctor'),[['doctor'],'ru']);
    assert.deepEqual(take('draft','--','--lang','uk'),[['draft','--','--lang','uk'],'ru']);
    for(const args of [['--lang'],['--lang','de'],['--lang='],['auto','--lang','--json']])assert.throws(()=>take(...args),/en, ru, uk/);
    const run=(args,env={})=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',env:{PATH:process.env.PATH,...env}});
    const title=result=>result.stdout.split('\n')[0];
    assert.equal(title(run(['help'])),'Dash Review · a workspace for reviewing changes');
    assert.equal(title(run(['help'],{LANG:'C'})),'Dash Review · a workspace for reviewing changes');
    assert.equal(title(run(['help'],{LANG:'uk_UA.UTF-8'})),'Dash Review · робоче місце для розбору змін');
    assert.equal(title(run(['help'],{LC_ALL:'ru_RU.UTF-8',LANG:'uk_UA.UTF-8'})),'Dash Review · рабочее место для разбора изменений');
    assert.equal(title(run(['help'],{DASH_REVIEW_LANG:'ru',LANG:'uk_UA.UTF-8'})),'Dash Review · рабочее место для разбора изменений');
    assert.equal(title(run(['help','--lang','uk'],{DASH_REVIEW_LANG:'ru'})),'Dash Review · робоче місце для розбору змін');
    assert.equal(title(run(['--lang=en','help'],{DASH_REVIEW_LANG:'ru'})),'Dash Review · a workspace for reviewing changes');
    const refused=run(['--lang','de','help'],{LANG:'uk_UA.UTF-8'});
    assert.deepEqual([refused.status,refused.stdout,refused.stderr],[1,'','Dash Review · Мову задає одне зі значень: en, ru, uk\n']);
    // The help names the same commands and options in every language.
    const options=lang=>[...run(['help','--lang',lang]).stdout.matchAll(/(?:--[a-z-]+|dash-review [a-z]+)/g)].map(String).sort();
    assert(options('en').length>40);
    for(const lang of ['ru','uk'])assert.deepEqual(options(lang),options('en'));
    assert(!cyrillic.test(run(['help','--lang','en']).stdout));
});

test('a function can run under another language without changing the process',async()=>{
    const outer=language();
    assert.equal(withLanguage('uk',()=>t('git.noPaths')),'Вкажіть хоча б один шлях до файлу');
    assert.equal(await withLanguage('en',async()=>{
        await new Promise(resolve=>setTimeout(resolve,5));
        return withLanguage('uk',language)+' '+language()+' '+t('git.noPaths');
    }),'uk en Give at least one file path');
    assert.equal(language(),outer);
    assert.throws(()=>withLanguage('de',()=>{}),/en, ru, uk/);
});
