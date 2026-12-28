// English and Ukrainian passes over what the engine says. The other unit tests cover the Russian texts.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {sampleRepo} from '../examples/dashboard/demo.mjs';
import {autoReview} from '../src/auto.mjs';
import {createBridge} from '../src/bridge.mjs';
import {buildStory,draft} from '../src/build.mjs';
import {dockerPlan} from '../src/docker.mjs';
import {bindChecks,parseEvidence} from '../src/evidence.mjs';
import {importJUnit} from '../src/junit.mjs';
import {withLanguage} from '../src/messages.mjs';
import {readSpec} from '../src/render.mjs';
import {doctor} from '../src/setup.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const cyrillic=/[Ѐ-ӿ]/;
const revision='a'.repeat(40),observedAt='2026-12-25T12:00:00Z';

// The sample repository plus one credential-like value and one hidden file, committed.
function fixture(t) {
    const repo=sampleRepo(),dir=mkdtempSync(join(tmpdir(),'dash-review-lang-'));
    t.after(()=>{for(const path of [repo,dir])rmSync(path,{recursive:true,force:true})});
    writeFileSync(join(repo,'seed.php'),"<?php\nreturn [\n    '@p' => 'S3cr3tPassw0rd!',\n];\n".replace('@p','password'));
    writeFileSync(join(repo,'.env'),'MODE=demo\n');
    const env={PATH:'/usr/bin:/bin',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'};
    for(const args of [['add','-A'],['-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','-qm','Fixture']])
        execFileSync('/usr/bin/git',['-c','core.hooksPath=/dev/null',...args],{cwd:repo,env});
    // The language reaches the command line as an option in one case and through the environment in the other.
    const cli=(lang,...args)=>spawnSync(process.execPath,[join(root,'src/cli.mjs'),...(lang==='en'?['--lang','en']:[]),...args],
        {cwd:dir,encoding:'utf8',env:{...process.env,DASH_REVIEW_LANG:lang==='en'?'ru':lang,CLAUDE_CONFIG_DIR:join(dir,'claude')}});
    const story=(change={})=>({version:1,project:'Sample',title:'Orders',base:'HEAD~2',head:'HEAD',files:['src/orders.js'],
        result:[{title:'Rule',text:'The rule.',path:'src/orders.js',line:1}],...change});
    return {repo,dir,cli,story};
}

const expected={
    en:{
        path:'File ".env" refused: hidden path (a segment starts with a dot)',
        line:'File "seed.php" refused: possible secret on line 3 (the value looks like a credential). The operator lifts a false positive: --allow-secret-like or DASH_REVIEW_ALLOW_SECRET_LIKE',
        symbol:'result[1] · after · The declaration was not found in the selected file version. Check symbol and the side of the comparison. This version of the file declares: canCancel.',
        many:'21 files selected, at most 20 allowed. Shorten the list',
        field:'Invalid v1 story · / · the field "extra" is not known here',
        oneOf:'one of these is expected',
        junit:'JUnit · line 1, column 20 · a DOCTYPE declaration is forbidden',
        nested:'JUnit · line 2, column 1 · element testsuites inside testsuite · allowed: properties, system-err, system-out, testcase, testsuite',
        doctor:[/^[✓·✗] System: /,/Node\.js \d/,/Git at \/usr\/bin\/git/,/dash-review setup voice|Voice: /,/^✓ Data: /],
        setup:/^Skill: .*SKILL\.md$/m,
        skipped:'skipped file "seed.php": possible secret on line 3 (the value looks like a credential)',
        title:'Changes in the project',chapter:'Modified · orders.js',
        text:'In orders.js, lines added: 1, deleted: 1. Affected declarations: canCancel.',
        note:'The region with the most edits is shown. Lines added: 1, deleted: 1.',
        detail:'Changed regions: 1.',
        source:'Local Git. Files with changes reviewed: 2 of 3 in the available Git index. Not shown because of the file filters: 1.',
        added:'File orders.test.js added. The file has 6 lines.',
        check:{passed:'According to the imported report, the test "OrderTest::testCancel" passed.',
            failed:'According to the imported report, the test "OrderTest::testCancel" failed.',
            missing:'The report has no result of the test "OrderTest::testCancel" for the selected version.'},
        draft:['Changes in the project','Modified · src/orders.js','Draft from the selected Git files'],
        subtitles:'Subtitles',noSource:'Source not given',tool:'Check the tool arguments',language:'The language must be one of: en, ru, uk'
    },
    uk:{
        path:'Файл «.env» відхилено: прихований шлях (сегмент починається з крапки)',
        line:'Файл «seed.php» відхилено: можливий секрет у рядку 3 (значення схоже на облікові дані). Хибне спрацювання знімає оператор: --allow-secret-like або DASH_REVIEW_ALLOW_SECRET_LIKE',
        symbol:'result[1] · після · Оголошення не знайдено у вибраній версії файлу. Перевірте symbol і сторону порівняння. У цій версії файлу оголошено: canCancel.',
        many:'Вибрано 21 файл, дозволено не більше ніж 20. Скоротіть список',
        field:'Некоректний сценарій v1 · / · поле «extra» тут невідоме',
        oneOf:'очікується одне зі значень',
        junit:'JUnit · рядок 1, позиція 20 · оголошення DOCTYPE заборонене',
        nested:'JUnit · рядок 2, позиція 1 · елемент testsuites усередині testsuite · дозволені properties, system-err, system-out, testcase, testsuite',
        doctor:[/^[✓·✗] Система: /,/Node\.js \d/,/Git у \/usr\/bin\/git/,/dash-review setup voice|Голос: /,/^✓ Дані: /],
        setup:/^Навичка: .*SKILL\.md$/m,
        skipped:'пропущено файл «seed.php»: можливий секрет у рядку 3 (значення схоже на облікові дані)',
        title:'Зміни в проєкті',chapter:'Змінено · orders.js',
        text:'У файлі orders.js додано рядків — 1, видалено — 1. Зачеплені оголошення — canCancel.',
        note:'Показано ділянку з найбільшою кількістю правок. Додано рядків — 1, видалено — 1.',
        detail:'Ділянок змін — 1.',
        source:'Локальний Git. Розібрано файлів зі змінами — 2 із 3 у доступному індексі Git. Не показано через фільтри файлів — 1.',
        added:'Додано файл orders.test.js. У файлі 6 рядків.',
        check:{passed:'За імпортованим звітом тест «OrderTest::testCancel» пройдено.',
            failed:'За імпортованим звітом тест «OrderTest::testCancel» не пройдено.',
            missing:'У звіті немає результату тесту «OrderTest::testCancel» для вибраної версії.'},
        draft:['Зміни в проєкті','Змінено · src/orders.js','Чернетка за вибраними файлами Git'],
        subtitles:'Субтитри',noSource:'Джерело не вказано',tool:'Перевірте аргументи інструмента',language:'Мову задає одне зі значень: en, ru, uk'
    }
};

for(const lang of ['en','uk']) {
    const words=expected[lang];
    // English output holds no Cyrillic: nothing in these fixtures comes from a repository or a story in another language.
    const clean=text=>{if(lang==='en')assert(!cyrillic.test(text),text);return text};

    test(lang+' · refusals of the command line name the path, the line, the limit and the hint',t=>{
        const {dir,repo,cli,story}=fixture(t);
        const fail=(text,...args)=>assert.deepEqual((({status,stdout,stderr})=>[status,stdout,clean(stderr)])(cli(lang,...args)),
            [1,'','Dash Review · '+text+'\n']);
        fail(words.path,'draft','--repo',repo,'--file','.env');
        fail(words.line,'draft','--repo',repo,'--file','seed.php');
        fail(words.many,'draft','--repo',repo,...Array.from({length:21},(_,i)=>['--file','f'+i]).flat());
        const write=change=>writeFileSync(join(dir,'story.json'),JSON.stringify(story(change)));
        write({result:[{title:'Rule',text:'The rule.',path:'src/orders.js',symbol:'missing'}]});
        fail(words.symbol,'validate','story.json','--repo',repo);
        write({extra:1});
        fail(words.field,'validate','story.json','--repo',repo);
        write({lang:'de'});
        fail(words.field.replace(/ · \/ · .*$/,' · lang · '+words.oneOf+': en, ru, uk'),'validate','story.json','--repo',repo);
        writeFileSync(join(dir,'report.xml'),'<!DOCTYPE testsuite><testsuite><testcase classname="Orders" name="cancel"/></testsuite>');
        fail(words.junit,'junit','report.xml','--revision',revision,'--observed-at',observedAt);
    });

    test(lang+' · a JUnit refusal is worded from the parser\'s code and never from the document',t=>{
        const {dir}=fixture(t);
        const path=join(dir,'report.xml');
        const read=xml=>{
            writeFileSync(path,xml);
            return withLanguage(lang,()=>{try{importJUnit({path,revision,observedAt})}catch(error){return clean(error.message)}});
        };
        assert.equal(read('<testsuite>\n<testsuites/></testsuite>'),words.nested);
        const hostile=read('<testsuite><приватний name="private"/></testsuite>');
        assert(hostile.startsWith(words.nested.slice(0,8)) && !/приватний|private/.test(hostile),hostile);
        // The parser itself answers in no language.
        const direct=spawnSync('/usr/bin/python3',['-I','-B','-S',join(root,'src/junit.py')],{input:'<testsuite><testcase name="a" outcome="x"/></testsuite>'});
        assert.deepEqual(JSON.parse(direct.stdout),{code:'foreign',attribute:'outcome',line:1,column:12});
    });

    test(lang+' · doctor and setup speak the language of the operator',async t=>{
        const {cli}=fixture(t);
        const {lines}=await withLanguage(lang,()=>doctor({DASH_REVIEW_HOME:'/nonexistent/dash-review-home'}));
        for(const pattern of words.doctor)assert(lines.some(line=>pattern.test(line)),String(pattern));
        clean(lines.join('\n'));
        const checked=cli(lang,'doctor');
        assert.match(clean(checked.stdout),words.doctor[0]);
        const printed=cli(lang,'setup','claude','--print');
        assert.equal(printed.status,0,printed.stderr);
        assert.match(clean(printed.stdout),words.setup);
        assert.match(printed.stdout,/^claude mcp add --scope user dash-review -- /m);
    });

    test(lang+' · auto writes its story in the chosen language and reports skipped files to the operator',t=>{
        const {repo,cli}=fixture(t);
        const files=['src/orders.js','test/orders.test.js','seed.php'].flatMap(path=>['--file',path]);
        const auto=cli(lang,'auto','--repo',repo,...files,'--base','HEAD~2','--json');
        assert.equal(auto.status,0,auto.stderr);
        assert.equal(clean(auto.stderr),'Dash Review · '+words.skipped+'. '+words.line.split('). ')[1]+'\n');
        const story=JSON.parse(clean(auto.stdout));
        assert.equal(story.lang,lang);
        assert.equal(story.title,words.title);
        const [rule,tests]=story.result;
        assert.deepEqual([rule.title,rule.text,rule.note,rule.detail],[words.chapter,words.text,words.note,words.detail]);
        assert.equal(tests.text,words.added);
        assert.equal(story.source,words.source);
        // The language of the story is independent of the operator's: an explicit value wins.
        const other=lang==='en'?'uk':'en';
        const review=withLanguage(other,()=>autoReview({repo,paths:['src/orders.js','seed.php'],base:'HEAD~2',lang}));
        assert.deepEqual([review.story.lang,review.data.lang,review.story.result[0].text],[lang,lang,words.text]);
        assert.equal(review.data.voices.v0.label,words.subtitles);
        assert.equal(review.skipped[0].reason,expected[other].line.split(': ').slice(1).join(': '));
        assert.equal(withLanguage(lang,()=>autoReview({repo,paths:['src/orders.js'],base:'HEAD~2'})).story.lang,lang);
        assert.throws(()=>autoReview({repo,paths:['src/orders.js'],base:'HEAD~2',lang:'de'}),/en, ru, uk/);
        const made=withLanguage(lang,()=>draft({repo,base:'HEAD~2',head:'HEAD',paths:['src/orders.js'],title:words.draft[0],project:'Sample'}));
        assert.deepEqual([made.lang,made.title,made.result[0].text,made.source],[lang,...words.draft]);
    });

    test(lang+' · a check sentence is built from the report in the language of the story',t=>{
        const {repo,dir,story}=fixture(t);
        const head=execFileSync('/usr/bin/git',['rev-parse','HEAD'],{cwd:repo,encoding:'utf8',env:{PATH:'/usr/bin:/bin'}}).trim();
        const check={name:'Cancel',ref:'cancel',scope:'OrderTest::testCancel'};
        const input=story({head,checks:[check],result:[{title:'Rule',check:'cancel',path:'src/orders.js',line:1}]});
        const report=status=>parseEvidence(Buffer.from(JSON.stringify({version:1,revision:head,observedAt,
            tests:status?[{id:'cancel',scope:check.scope,status}]:[]})));
        const other=lang==='en'?'uk':'en';
        for(const [status,sentence] of Object.entries(words.check)){
            const evidence=report(status==='missing'?undefined:status);
            // The story names its language; without that the engine language is used.
            assert.equal(withLanguage(other,()=>bindChecks({...input,lang},head,evidence)).script.result[0].text,sentence);
            assert.equal(withLanguage(lang,()=>bindChecks(input,head,evidence)).script.result[0].text,clean(sentence));
        }
        writeFileSync(join(dir,'report.json'),JSON.stringify({version:1,revision:head,observedAt,tests:[{id:'cancel',scope:check.scope,status:'passed'}]}));
        const built=withLanguage(other,()=>buildStory({...input,lang},{repo,evidence:join(dir,'report.json')}));
        assert.deepEqual([built.lang,built.steps.result[0].caption,built.source,built.voices.v0.label],
            [lang,words.check.passed,words.noSource,words.subtitles]);
        assert.equal(withLanguage(lang,()=>buildStory(input,{repo})).lang,lang);
        // The same sentence is what a narrator is asked to record.
        writeFileSync(join(dir,'story.json'),JSON.stringify({...input,lang}));
        const plan=JSON.parse(execFileSync(process.execPath,[join(root,'src/narrate.mjs'),'plan',join(dir,'story.json'),'--voice','Test',
            '--media',join(dir,'media'),'--evidence',join(dir,'report.json')],{encoding:'utf8',env:{...process.env,DASH_REVIEW_LANG:other}}));
        assert.deepEqual(plan.clips.map(clip=>clip.text),[words.check.passed]);
    });

    test(lang+' · the MCP tools answer in the engine language and take the story language from their input',async t=>{
        const {repo,dir,story}=fixture(t);
        const bridge=createBridge({repo,dir});
        t.after(()=>bridge.close());
        const ask=(name,args)=>withLanguage(lang,async()=>{
            const {result}=await bridge.handle({id:1,jsonrpc:'2.0',method:'tools/call',params:{name,arguments:args}});
            return result.isError?clean(result.content[0].text):JSON.parse(result.content[0].text);
        });
        const html=reply=>readSpec(readFileSync(reply.html,'utf8'));
        const paths=['src/orders.js'],base='HEAD~2';
        assert.equal(await ask('dash_review_auto',{paths,unknown:1}),words.tool);
        assert.equal(await ask('dash_review_auto',{paths,lang:'de'}),words.language);
        assert((await ask('dash_review_auto',{paths:['.env']})).endsWith('\n'+words.path));
        const other=lang==='en'?'uk':'en';
        const auto=html(await ask('dash_review_auto',{paths,base,lang:other}));
        assert.deepEqual([auto.lang,auto.steps.result[0].caption],[other,expected[other].text]);
        assert.equal(html(await ask('dash_review_auto',{paths,base})).lang,lang);
        assert.equal(html(await ask('dash_review_publish',{story:story({lang:other})})).lang,other);
        assert.equal(html(await ask('dash_review_publish',{story:story()})).lang,lang);
    });
}

test('the container gets the language chosen on the host',()=>{
    const plan=env=>dockerPlan('auto',['--file','a'],{cwd:'/srv/shop',env,platform:'linux',data:'/srv/data'}).join(' ');
    assert(plan({DASH_REVIEW_LANG:'uk'}).includes('-e DASH_REVIEW_LANG=uk'));
    assert(!plan({}).includes('DASH_REVIEW_LANG'));
});
