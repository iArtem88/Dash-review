import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {sampleRepo,input} from '../examples/dashboard/demo.mjs';
import {buildStory,loadStory,publish} from '../src/build.mjs';
import {parseStory} from '../src/story.mjs';
import {serve} from '../src/server.mjs';
import {dictionaries} from '../web/i18n.js';

// The viewer's saved choice: the entry the language selector of the settings page writes.
const remember=code=>`try{localStorage.getItem('dash-review2.lang')??localStorage.setItem('dash-review2.lang','"${code}"')}catch{}`;
// The hint of a first visit is closed the same way: the viewer keeps that with its other choices.
const seen=`try{localStorage.setItem('dash-review2.hint','1')}catch{}`;
const cyrillic='[\\u0400-\\u04FF]';
// Story text stays in the author's language, so it is taken out before the interface is checked.
function storyText(data) {
    const found=new Set();
    (function walk(value,key) {
        if (typeof value==='string') found.add(value);
        else if (value && typeof value==='object' && !['sources','screens'].includes(key)) for (const [k,v] of Object.entries(value)) walk(v,k);
    })(data);
    const texts=[...found].filter(text=>new RegExp(cyrillic).test(text)).sort((a,b)=>b.length-a.length);
    const labels=new Set(Object.values(dictionaries.ru).flatMap(value=>typeof value==='string'?[value]:Object.values(value)));
    assert.deepEqual(texts.filter(text=>labels.has(text)),[],'story text must not hide an interface label');
    return texts;
}
// Text nodes, titles, aria-labels, placeholders and alt texts of the whole page that match `pattern`.
// Hidden parts are included: they are shown later with the same text.
const leftovers=(page,content,pattern=cyrillic)=>page.evaluate(({content,pattern})=>{
    const wanted=new RegExp(pattern,'i'),found=[];
    const check=(text,where)=>{
        if(text && wanted.test(content.reduce((rest,part)=>rest.split(part).join(' '),text)))found.push(where+': '+text.trim().slice(0,90));
    };
    const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
    for(let node;(node=walker.nextNode());){
        const parent=node.parentElement;
        if(!parent.closest('script,style,noscript,.cm-editor'))check(node.data,parent.id||parent.tagName.toLowerCase());
    }
    for(const name of ['title','aria-label','placeholder','alt'])
        for(const element of document.querySelectorAll('['+name+']'))check(element.getAttribute(name),name+' of '+(element.id||element.tagName.toLowerCase()));
    check(document.title,'title');
    return found;
},{content,pattern});

const dir=mkdtempSync(join(tmpdir(),'dash-review-browser-'));
// Language variants are opened as files and stay out of the served library.
const variants=mkdtempSync(join(tmpdir(),'dash-review-languages-'));
const repo=sampleRepo();
let server,browser;
try {
    const data=loadStory({input,repo});
    data.checks=[{origin:'imported',status:'stale',applicability:'stale',name:'<script>unsafe()</script>',
        outcome:'passed',revision:data.base,scope:'Test::fixture'}];
    data.voices.v0.result.ends=[1.5,3];
    data.steps.result[0].label='<img src="https://invalid.invalid/" onerror="alert(1)">';
    data.files[0].name='</button><script>alert(1)</script>';
    data.sources['src/orders.js'].current+='// </script><img src=x>\n';
    const html=await publish(data,{dir,name:'review'});
    await publish({...data,id:'d'.repeat(64),steps:{brief:data.steps.brief,result:[]},title:'Только задача'},{dir,name:'brief'});
    // The same story without a language of its own, and one built as Ukrainian.
    const {lang:builtLanguage,...plain}={...data,id:'e'.repeat(64),voices:{v0:{...data.voices.v0,label:'Fixture'}}};
    const neutral=await publish(plain,{dir:variants,name:'plain'});
    const ukrainian=await publish({...plain,id:'f'.repeat(64),lang:'uk'},{dir:variants,name:'ukrainian'});
    // A story for the Summary: a failing check on a partly done criterion, a criterion nobody shows,
    // a chapter outside the criteria and a changed file no chapter explains.
    const base=JSON.parse(readFileSync(input,'utf8'));
    const {tabs,...first}=base.result[0];
    const scope='orders.test.js::cancel';
    const report=join(variants,'report.json');
    writeFileSync(report,JSON.stringify({version:1,revision:data.head,observedAt:'2026-12-24T12:00:00Z',tests:[{id:'rule',scope,status:'failed'}]}));
    const rich=buildStory(parseStory(Buffer.from(JSON.stringify({...base,checks:[{name:'Правило отмены',ref:'rule',scope}],result:[
        {...first,verdict:'partial',detail:'<b>Кнопка</b> в интерфейсе не изменена.'},
        {...first,criterion:null,title:'Попутная правка'},
        {criterion:1,title:'Проверка правила',check:'rule',path:'src/orders.js',line:2}]}))),{repo,evidence:report});
    const {lang:richLanguage,...richPlain}={...rich,voices:{v0:{...rich.voices.v0,label:'Fixture'}}};
    const outcome=await publish(richPlain,{dir:variants,name:'outcome'});
    // The same result without a task, a chapter whose author gave a verdict and no caveat, and another project.
    const {brief:noBrief,...taskless}=base;
    const bare=buildStory(parseStory(Buffer.from(JSON.stringify({...taskless,result:[
        (({criterion,detail,...chapter})=>({...chapter,verdict:'partial'}))(first)]}))),{repo});
    const {lang:bareLanguage,...barePlain}={...bare,voices:{v0:{...bare.voices.v0,label:'Fixture'}}};
    const resultOnly=await publish(barePlain,{dir:variants,name:'result-only'});
    const foreign=await publish({...plain,id:'9'.repeat(64),project:'Other'},{dir:variants,name:'other'});
    const richContent=[...storyText(richPlain),'Русский','Українська'];
    // The served session knows the folder of its project, as an agent session does.
    const sessionFolder='/srv/dev/Parcel Shop';
    const hosted=await serve({dir,project:sessionFolder});server=hosted.server;
    browser=await chromium.launch({channel:'chrome',chromiumSandbox:true,args:['--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
    const errors=[];
    // Every pass gets its own browser profile: locale, storage and saved choice.
    // `fresh` leaves the hint of a first visit in place. Every other pass has closed it before.
    async function open({locale='ru-RU',saved,fresh=false,setup}={}) {
        const context=await browser.newContext({viewport:{width:1366,height:768},locale});
        if(saved)await context.addInitScript(remember(saved));
        if(!fresh)await context.addInitScript(seen);
        if(setup)await context.addInitScript(setup);
        const page=await context.newPage();
        page.setDefaultTimeout(5000);
        page.on('pageerror',e=>{errors.push(e.name);console.error(e.stack?.slice(0,430))});
        page.on('dialog',d=>{errors.push('dialog');d.dismiss()});
        await page.route('**/*',r=>{
            const url=r.request().url();
            if(url.startsWith(hosted.url)||url.startsWith('file:')||url.startsWith('data:'))return r.continue();
            errors.push('request');return r.abort();
        });
        return page;
    }
    const language=target=>target.evaluate(()=>document.documentElement.lang);
    // The Russian texts below are asserted as before: the viewer has chosen Russian.
    let page=await open({saved:'ru'});
    const click=q=>page.locator(q).first().click();
    const text=q=>page.locator(q).textContent();
    await page.goto(pathToFileURL(html).href);
    await page.locator('#chapterList [data-chapter]').first().waitFor();
    assert.equal(await language(page),'ru');
    assert.equal(await page.locator('#chapterList img').count(),0);
    assert.equal(await page.locator('#tabs script').count(),0);
    // The counter in the header names what it counts and keeps its sign. Nothing of a first visit is in the way.
    assert.equal(await text('#verified span'),'Проверки · без подтверждения 1 из 1');
    assert.equal(await page.locator('#verified svg').count(),1);
    assert.equal(await page.locator('#taskId').getAttribute('title'),'Показать задачу и её критерии');
    assert(await page.isHidden('#notice'));
    assert(await page.isHidden('#editorLink'));
    assert.equal(await page.locator('.lineOpen').count(),0);
    // It opens the Summary at the list it counts, under the same words. Escape returns to the walkthrough.
    await click('#verified');
    await page.locator('#summary.on').waitFor();
    assert.match(await text('#summaryView'),/Другая версия/);
    assert.equal(await text('#sumChecks h2'),'Проверки · без подтверждения 1 из 1');
    assert.equal(await page.locator('#summaryView script').count(),0);
    assert.equal(await page.locator('#summaryView img').count(),0);
    assert(await page.isHidden('main'));
    await page.keyboard.press('Escape');
    assert(await page.isHidden('#summaryView'));
    assert(await page.isVisible('main'));
    assert.equal(await page.locator('#result.on').count(),1);
    await click('#brief');assert.equal(await text('#position'),'1 / 2');
    await click('[data-chapter="1"]');await click('#result');
    assert.equal(await text('#position'),'2 / 2');
    assert(await page.locator('[data-version="before"]').isDisabled());
    await click('[data-chapter="0"]');
    await click('[data-version="before"]');
    assert.match(await text('.cm-content'),/delivered/);
    await click('[data-version="after"]');
    assert.match(await text('.cm-content'),/packing/);
    await click('[data-version="diff"]');
    await page.locator('.cm-deletedChunk').first().waitFor();
    await click('#expand');
    const width=()=>page.locator('#rail').evaluate(el=>el.offsetWidth);
    const initial=await width();
    await click('#settings');await page.selectOption('#codeContext','15');
    await click('[data-theme="focus"]');await click('[data-theme="review"]');await click('[data-theme="workbench"]');
    await click('#back');assert.equal(await width(),initial);
    await click('#stats');assert.match(await text('#pageBody'),/не передал/);
    await click('#back');assert.equal(await width(),initial);
    await click('#play');await page.waitForFunction(()=>document.querySelector('#position').textContent==='2 / 2');
    await click('#ask');await page.fill('#question','Как проверить?');await click('#send');
    await click('#toAgent');assert.match(await page.inputValue('#question'),/orders.test.js#L6/);
    await click('#cancelDraft');await click('#addReply');await page.fill('#question','<img src=x>');await click('#send');
    assert.equal(await text('.reply p'),'<img src=x>');
    await click('#quit');await page.reload();assert.equal(await text('#position'),'2 / 2');
    // After a reload a line says that the viewer is back where they stopped. It goes away with the next move.
    assert.match(await text('#notice p'),/^Вы там, где остановились: Результат, глава 2 из 2\.$/);
    assert.equal(await page.locator('#play').getAttribute('title'),'Воспроизвести');
    await click('#notice [data-strip="restart"]');
    assert.equal(await text('#position'),'1 / 2');
    assert(await page.isHidden('#notice'));
    await click('[data-chapter="1"]');await page.reload();
    await click('#notice [data-strip="close"]');
    assert(await page.isHidden('#notice'));assert.equal(await text('#position'),'2 / 2');
    // Opened as a file, the history says where the other walkthroughs are.
    await click('#history');assert.match(await text('#historyList .historyNote'),/dash-review serve/);await click('#history');
    await click('.audioPin');
    assert.equal(await text('.reply p'),'<img src=x>');
    await click('#quit');
    await page.goto(hosted.url+'review.html');
    await click('#history');
    assert.match(await text('[data-story]'),/Только задача/);
    await click('[data-story]');
    await page.waitForURL(hosted.url+'brief.html');
    await page.locator('#brief.on').waitFor();
    assert(await page.isHidden('#result'));
    // A task without a result has nothing to sum up.
    assert(await page.isHidden('#summary'));
    assert.equal(await text('header h1'),'Только задача');
    // The history names the outcome of the other walkthrough, and that line leads to its Summary.
    await click('#history');
    assert.equal(await page.locator('.storySum').getAttribute('href'),'review.html#summary');
    assert.equal(await page.locator('.storySum').getAttribute('title'),'Итог · Не проверено · 2');
    assert.equal((await text('.storySum')).trim(),'Итог2');
    assert.equal(await page.locator('#historyList .historyNote').count(),0);
    await click('.storySum');
    await page.waitForURL(hosted.url+'review.html#summary');
    await page.locator('#summary.on').waitFor();
    assert.equal(await text('#sumVerdict'),'2 критерия: 2 не проверено');
    // The session told its folder: the setting shows it, and the link appears once an editor is chosen.
    await click('#result');
    assert(await page.isHidden('#editorLink'));
    await click('#settings');
    assert.equal(await page.inputValue('#editorRoot'),sessionFolder);
    assert.equal(await page.locator('#editorRoot').getAttribute('readonly'),'');
    await page.selectOption('#editorChoice','zed');
    assert.match(await text('#editorInfo'),/^Ссылки включены\. Взята из сессии агента/);
    await click('#back');
    assert.match(await page.locator('#editorLink').getAttribute('href'),/^zed:\/\/file\/srv\/dev\/Parcel%20Shop\/src\/orders\.js:\d+$/);
    assert.equal(await text('#editorLink span'),'Открыть в Zed');
    await page.goBack();await page.waitForURL(hosted.url+'brief.html');
    await page.locator('#brief.on').waitFor();
    await page.setViewportSize({width:390,height:844});
    await click('#ask');await click('#quit');
    assert.equal(await page.evaluate(()=>document.body.scrollWidth<=innerWidth),true);
    // A saved choice wins over the language of the built file.
    await page.setViewportSize({width:1366,height:768});
    await page.goto(pathToFileURL(ukrainian).href);
    await page.locator('#chapterList [data-chapter]').first().waitFor();
    assert.equal(await language(page),'ru');
    assert.equal(await text('#brief'),'Задача');
    // The scan used below does see interface text: here it is Russian.
    const content=[...storyText(plain),'Русский','Українська'];
    assert((await leftovers(page,content)).length>40);

    // Summary: what was agreed against what was done. Opened by the address, by the switch and left by its links.
    const title=()=>page.locator('#play').getAttribute('title');
    const cells=n=>page.locator('.sumTable tbody tr').evaluateAll((rows,n)=>rows.map(row=>row.cells[n].textContent.trim()),n);
    await page.goto(pathToFileURL(outcome).href+'#summary');
    await page.locator('#summary.on').waitFor();
    assert(await page.isHidden('main'));assert(await page.isHidden('footer'));
    assert.equal(await text('#sumVerdict'),'2 критерия: 1 с непрошедшей проверкой, 1 не показано в результате · 1 глава вне согласованных критериев · 1 изменённый файл не объяснён');
    assert.deepEqual(await cells(2),['Проверка не прошла','Не показано в результате']);
    assert.deepEqual(await cells(1),richPlain.steps.brief.map(step=>step.label));
    // Every status carries a sign next to its text, and the author's caveat is shown as text.
    assert.equal(await page.locator('.sumTable td:nth-child(3) .sumState svg').count(),2);
    assert.match(await text('.sumTable tbody tr:first-child td:last-child'),/1 · Разрешённые статусы\s*Сделано частично\s*<b>Кнопка<\/b> в интерфейсе не изменена\.\s*3 · Проверка правила\s*Не пройден/);
    assert.equal(await page.locator('#summaryView b:text("Кнопка")').count(),0);
    assert.match(await text('.sumTable tbody tr:last-child td:last-child'),/Нет разбора результата/);
    assert.match(await text('#summaryView'),/Вне согласованных критериев · 1[^]*2 · Попутная правка\s*Не проверено[^]*Изменено, но не объяснено · 1[^]*test\/orders\.test\.js/);
    // A chapter link switches to the result and selects that chapter.
    await click('.sumTable [data-go="2"]');
    await page.locator('#result.on').waitFor();
    assert(await page.isHidden('#summaryView'));assert(await page.isVisible('footer'));
    assert.equal(await text('#position'),'3 / 3');
    // The chapter list marks the failing check and the partly done chapter, and nothing else.
    const flags=()=>page.locator('#chapterList [data-chapter]').evaluateAll(rows=>rows.map(row=>row.querySelector('.flag')?.getAttribute('aria-label')??null));
    assert.deepEqual(await flags(),['Сделано частично',null,'Проверка не прошла']);
    assert.equal(await page.locator('#chapterList .flag svg').count(),2);
    // Entering the summary pauses playback. Space and the arrows do nothing there.
    await click('[data-chapter="0"]');await click('#play');
    assert.equal(await title(),'Пауза');
    await click('#summary');
    await page.locator('#summary.on').waitFor();
    assert.equal(await title(),'Воспроизвести');
    assert.equal(await page.locator('#result.on').count(),0);
    await page.keyboard.press('ArrowRight');await page.locator('body').press('Space');
    assert(await page.isVisible('#summaryView'));
    assert.equal(await title(),'Воспроизвести');
    // The same phase comes back where it was left.
    await click('#result');
    assert(await page.isHidden('#summaryView'));
    assert.equal(await text('#position'),'1 / 3');
    assert.match(await text('.cm-content'),/packing/);
    // A chapter outside the criteria, an unexplained file and a criterion are links too.
    await click('#summary');await click('.sumBody section > .sumChapters [data-go="1"]');
    assert.equal(await text('#position'),'2 / 3');
    await click('#summary');await click('[data-file="test/orders.test.js"]');
    assert(await page.isHidden('#summaryView'));
    assert.match(await text('#crumbs'),/orders\.test\.js/);
    assert(await page.isVisible('#resume'));
    await click('#summary');await click('[data-criterion="1"]');
    await page.locator('#brief.on').waitFor();
    assert.equal(await text('#position'),'2 / 2');
    assert.deepEqual(await flags(),[null,null]);
    // The result of a criterion nobody shows opens from its first chapter, with a line that says why and no window.
    await click('#result');
    await page.locator('#result.on').waitFor();
    assert.equal(await page.locator('dialog[open]').count(),0);
    assert.equal(await text('#position'),'1 / 3');
    assert.equal(await text('#notice p'),'С критерием «'+richPlain.steps.brief[1].label+'» не связана ни одна глава результата. Результат показан с первой главы.');
    await click('#next');
    assert(await page.isHidden('#notice'));
    // The header counts the checks, the verdict counts the criteria: each says so, and the list repeats the header.
    assert.equal(await text('#verified span'),'Проверки · не прошли 1 из 1');
    assert(await page.locator('#verified').evaluate(node=>node.classList.contains('negative')));
    await page.setViewportSize({width:1100,height:700});
    assert(await page.isVisible('#verified'));assert(await page.isHidden('#verified span'));
    assert.equal(await text('#verified b'),'1/1');
    assert.equal(await page.locator('#verified svg').count(),1);
    assert.equal(await page.locator('#verified').getAttribute('title'),'Проверки · не прошли 1 из 1');
    await click('#verified');
    assert.equal(await text('#sumChecks h2'),'Проверки · не прошли 1 из 1');
    assert(await page.locator('#sumChecks h2').evaluate(node=>{const box=node.getBoundingClientRect();return box.top>=0&&box.bottom<=innerHeight}));
    await page.setViewportSize({width:1366,height:768});
    await click('#brief');
    // From the task the summary opens too, and a discussion started there returns to the walkthrough.
    await click('#summary');await click('#ask');
    assert(await page.isHidden('#summaryView'));assert(await page.isVisible('#discussion'));
    await click('#quit');
    await page.setViewportSize({width:390,height:844});
    await click('#summary');
    assert.equal(await page.evaluate(()=>document.body.scrollWidth<=innerWidth&&document.querySelector('#summaryView').scrollWidth<=document.querySelector('#summaryView').clientWidth),true);
    assert.equal(await page.locator('.sumTable tbody tr').count(),2);
    await click('.sumTable [data-go="0"]');
    assert.equal(await text('#position'),'1 / 3');
    await page.context().close();

    // English: the browser decides when nothing is saved and the file names no language.
    page=await open({locale:'en-US'});
    const clean=async(pattern)=>assert.deepEqual(await leftovers(page,content,pattern),[]);
    const labels=async expected=>{
        for(const [selector,value] of Object.entries(expected))assert.equal((await text(selector)).trim(),value,selector);
    };
    await page.goto(pathToFileURL(neutral).href);
    await page.locator('#chapterList [data-chapter]').first().waitFor();
    assert.equal(await language(page),'en');
    await labels({'#brief':'Task','#result':'Result','#projectName':'Explorer','#all':'All files',
        '[data-version="before"]':'Before','[data-version="after"]':'After','[data-version="diff"]':'Compare',
        '#ask span':'Discuss','#verified span':'Checks · 1 of 1 unconfirmed','#resume':'Back to the walkthrough','#detail strong':'What changed'});
    assert.match(await text('#changed'),/^Changes \d+$/);
    assert.match(await text('#chapters .paneTitle'),/^Chapters 1 \/ 2/);
    assert.equal(await page.locator('#speed option').first().textContent(),'0.75×');
    await clean();
    assert(await page.isVisible('#summary'));
    await click('#verified');
    await page.locator('#summary.on').waitFor();
    assert.equal(await text('#sumVerdict'),'2 criteria: 2 not verified');
    assert.match(await text('#summaryView'),/Checks · 1[^]*Different code version.*For that version — passed/);
    await clean();
    await click('#result');
    await click('#brief');assert.equal(await text('#detail strong'),'What is required');
    await click('#result');
    await click('#stats');assert.match(await text('#pageBody'),/did not provide/);await clean();
    await click('#back');
    await click('#history');assert.match(await text('#historyList'),/Chapters · 2/);await clean();
    await click('#history');
    await click('#ask');
    assert.equal(await text('#draftTitle'),'Question or idea');
    await clean();
    await page.fill('#question','How to check?');await click('#send');
    assert.match(await text('#micInfo'),/For the agent/);
    await click('#toAgent');
    assert.match(await page.inputValue('#question'),/^Walkthrough Parcel · WEB-42 · Result\n[^]*Revision — [a-f0-9]{40} → [a-f0-9]{40}\n[^]*Do not change files\.$/);
    assert.equal(await text('#send'),'Copy');
    await clean();
    await click('#cancelDraft');await click('#threads');await clean();
    await click('#quit');
    // The Summary in English: no text of another language besides the story itself.
    await page.goto(pathToFileURL(outcome).href+'#summary');
    await page.locator('#summary.on').waitFor();
    await labels({'#summary':'Summary','#sumVerdict':'2 criteria: 1 with a failing check, 1 not shown in the result · 1 chapter outside the agreed criteria · 1 changed file is not explained'});
    assert.match(await text('#summaryView'),/Agreed criteria[^]*Check failed[^]*Partly done[^]*Failed[^]*Not shown in the result[^]*No result chapter[^]*Outside the agreed criteria · 1[^]*Not verified[^]*Changed but not explained · 1/);
    assert.deepEqual(await leftovers(page,richContent),[]);
    await click('.sumTable [data-go="0"]');
    assert.equal(await page.locator('[data-chapter="0"] .flag').getAttribute('aria-label'),'Partly done');
    assert.equal(await page.locator('[data-chapter="2"] .flag').getAttribute('title'),'Check failed');
    assert.deepEqual(await leftovers(page,richContent),[]);
    await page.goto(pathToFileURL(neutral).href);
    await page.locator('#chapterList [data-chapter]').first().waitFor();

    // Changing the language redraws the labels in place and keeps the playback position.
    await page.locator('#seek').evaluate(el=>{el.value='2.2';el.dispatchEvent(new Event('input'))});
    const position=()=>page.evaluate(()=>[document.querySelector('#position').textContent,document.querySelector('#time').textContent,
        document.querySelector('#seek').value,document.querySelector('#voice').currentTime]);
    const before=await position();
    assert.equal(before[0],'2 / 2');assert.equal(before[1],'0:02');
    await click('#settings');
    assert.equal(await text('#pageBody h1'),'Appearance and sound');
    assert.equal(await page.inputValue('#language'),'en');
    await clean();
    await page.selectOption('#language','uk');
    assert.equal(await language(page),'uk');
    assert.equal(await text('#pageBody h1'),'Вигляд і звук');
    assert.equal(await page.inputValue('#language'),'uk');
    await click('#back');
    assert.deepEqual(await position(),before);
    await labels({'#brief':'Завдання','#result':'Результат','#projectName':'Провідник','#all':'Весь проєкт',
        '[data-version="before"]':'До','[data-version="after"]':'Після','[data-version="diff"]':'Порівняння',
        '#ask span':'Обговорити','#verified span':'Перевірки · без підтвердження 1 з 1','#resume':'До показу','#detail strong':'Що змінилося'});
    assert.match(await text('#changed'),/^Зміни \d+$/);
    assert.match(await text('#chapters .paneTitle'),/^Розділи 2 \/ 2/);
    assert.equal(await page.locator('#speed option').first().textContent(),'0,75×');
    await click('#verified');assert.equal(await text('#summaryView section:last-child h2'),'Перевірки · без підтвердження 1 з 1');
    assert.equal(await text('#sumVerdict'),'2 критерії: 2 не перевірено');
    await click('#result');
    // No English is left behind and no letter that only Russian has.
    await clean('[ыэъё]');
    assert.deepEqual((await leftovers(page,[],'\\b(Task|Result|Chapters|Explorer|All files|Changes|Before|After|Compare|Discuss|Checks)\\b'))
        .filter(found=>!/^(title|taskId|subtitle|meaning|detail)\b/.test(found)),[]);
    // The choice is saved: after a reload it wins over the browser language, and the position is restored.
    await page.reload();
    await page.locator('#chapterList [data-chapter]').first().waitFor();
    assert.equal(await language(page),'uk');
    assert.equal(await text('#position'),'2 / 2');
    assert.equal(await text('#brief'),'Завдання');
    await page.context().close();

    // Without a saved choice the language of the built file wins over the browser.
    page=await open({locale:'en-US'});
    await page.goto(pathToFileURL(ukrainian).href);
    await page.locator('#chapterList [data-chapter]').first().waitFor();
    assert.equal(await language(page),'uk');
    assert.equal(await text('#brief'),'Завдання');
    await page.context().close();
    // The Summary in Ukrainian, with the language taken from the browser.
    page=await open({locale:'uk-UA'});
    await page.goto(pathToFileURL(outcome).href+'#summary');
    await page.locator('#summary.on').waitFor();
    assert.equal(await language(page),'uk');
    assert.equal((await text('#summary')).trim(),'Підсумок');
    assert.equal(await text('#sumVerdict'),'2 критерії: 1 з непройденою перевіркою, 1 не показано в результаті · 1 розділ поза узгодженими критеріями · 1 змінений файл не пояснено');
    assert.match(await text('#summaryView'),/Узгоджені критерії[^]*Перевірка не пройшла[^]*Зроблено частково[^]*Не показано в результаті[^]*Поза узгодженими критеріями · 1[^]*Не перевірено[^]*Змінено, але не пояснено · 1/);
    assert.deepEqual(await leftovers(page,richContent,'[ыэъё]'),[]);
    assert.deepEqual((await leftovers(page,richContent,'\\b(Summary|Confirmed|Not verified|Partly done|Differs|Check failed|Not shown|Outside|Changed but|Criterion|Status)\\b'))
        .filter(found=>!/^(title|taskId)\b/.test(found)),[]);
    await page.context().close();
    // The browser language is used next, and English when it is not one of the three.
    for(const [locale,expected,label] of [['uk-UA','uk','Завдання'],['ru-RU','ru','Задача'],['de-DE','en','Task']]){
        page=await open({locale});
        await page.goto(pathToFileURL(neutral).href);
        await page.locator('#chapterList [data-chapter]').first().waitFor();
        assert.equal(await language(page),expected);
        assert.equal(await text('#brief'),label);
        await page.context().close();
    }

    // A first visit: one line under the header, nothing over the code, nothing playing. Closed once, it stays closed.
    page=await open({locale:'en-US',fresh:true});
    await page.goto(pathToFileURL(neutral).href);
    await page.locator('#chapterList [data-chapter]').first().waitFor();
    assert.match(await text('#notice p'),/^New here\? Space plays the walkthrough, ← and → move between chapters, Q asks/);
    assert.equal(await page.locator('#play').getAttribute('title'),'Play');
    assert.equal(await page.locator('#voice').evaluate(node=>node.paused),true);
    const boxes=await page.evaluate(()=>['notice','surface','tabline'].map(id=>{const {top,bottom}=document.getElementById(id).getBoundingClientRect();return [top,bottom]}));
    assert(boxes[0][1]<=boxes[2][0]&&boxes[0][1]<=boxes[1][0],'the hint is above the code, not over it');
    assert.deepEqual(await leftovers(page,content),[]);
    await page.reload();
    await page.locator('#chapterList [data-chapter]').first().waitFor();
    assert(await page.isVisible('#notice'),'the hint stays until it is closed');
    await click('#notice [data-strip="seen"]');
    assert(await page.isHidden('#notice'));
    assert.equal(await page.evaluate(()=>localStorage.getItem('dash-review2.hint')),'1');
    await page.reload();
    await page.locator('#chapterList [data-chapter]').first().waitFor();
    assert(await page.isHidden('#notice'));
    await page.context().close();
    // "All tips" opens the help and closes the hint for good as well.
    page=await open({locale:'en-US',fresh:true});
    await page.goto(pathToFileURL(neutral).href);
    await click('#notice [data-strip="help"]');
    await page.locator('dialog[open]').waitFor();
    assert.equal(await text('#dtitle'),'How this page works');
    await page.keyboard.press('Escape');
    assert(await page.isHidden('#notice'));
    assert.equal(await page.evaluate(()=>localStorage.getItem('dash-review2.hint')),'1');
    await page.context().close();
    // Without storage the hint is shown and can still be closed for this page. Nothing fails.
    page=await open({locale:'en-US',fresh:true,setup:`for(const name of ['getItem','setItem'])Storage.prototype[name]=()=>{throw new DOMException('blocked','SecurityError')}`});
    await page.goto(pathToFileURL(neutral).href);
    await page.locator('#chapterList [data-chapter]').first().waitFor();
    assert(await page.isVisible('#notice'));
    await click('#notice [data-strip="seen"]');
    assert(await page.isHidden('#notice'));
    await click('#next');assert.equal(await text('#position'),'2 / 2');
    await page.context().close();

    // Help: the "?" button and the "?" key, in each language, from every page. It never opens while a question is typed.
    for(const [locale,heading,keys,privacy] of [['en-US','How this page works','Keyboard',/full text of the files chosen[^]*works without a network and sends nothing anywhere/],
        ['ru-RU','Как устроена эта страница','Клавиши',/полный текст файлов[^]*без сети и никуда ничего не отправляет/],
        ['uk-UA','Як влаштована ця сторінка','Клавіші',/повний текст файлів[^]*без мережі й нікуди нічого не надсилає/]]){
        page=await open({locale});
        await page.goto(pathToFileURL(neutral).href);
        await page.locator('#chapterList [data-chapter]').first().waitFor();
        assert(await page.isVisible('#help'));
        await page.keyboard.press('?');
        await page.locator('dialog[open].wide').waitFor();
        assert.equal(await text('#dtitle'),heading);
        assert.equal(await page.locator('#content h3').first().textContent(),keys);
        assert.deepEqual(await page.locator('#content .helpKeys kbd').allTextContents(),[locale==='en-US'?'Space':locale==='ru-RU'?'Пробел':'Пробіл','←','→','Q','?','Esc']);
        assert.match(await text('#content'),privacy);
        assert.equal(await page.locator('#content .helpStates li').count(),6);
        assert.equal(await page.locator('#content .helpHow li').count(),6);
        if(locale==='en-US')assert.deepEqual(await leftovers(page,content),[]);
        if(locale==='uk-UA')assert.deepEqual(await leftovers(page,content,'[ыэъё]'),[]);
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('dialog[open]').count(),0);
        await click('#help');
        await page.locator('dialog[open]').waitFor();
        await click('#dismiss');
        // Another window is narrow again.
        await click('#criteriaToggle');await click('#sources');
        await page.locator('dialog[open]').waitFor();
        assert.equal(await page.locator('dialog[open].wide').count(),0);
        await click('#dismiss');await click('#closeCriteria');
        await click('#settings');await page.keyboard.press('?');
        await page.locator('dialog[open]').waitFor();
        await page.keyboard.press('Escape');
        await click('#back');
        await click('#ask');await page.locator('#question').pressSequentially('Why?');
        assert.equal(await page.locator('dialog[open]').count(),0);
        assert.equal(await page.inputValue('#question'),'Why?');
        await click('#quit');
        await page.context().close();
    }
    // A walkthrough opened from the local server says so in the privacy lines, and one of a task alone has no statuses to explain.
    page=await open({saved:'en'});
    await page.goto(hosted.url+'brief.html');
    await page.locator('#brief.on').waitFor();
    await click('#help');
    assert.match(await text('#content'),/talks only to the local server on this computer/);
    assert.equal(await page.locator('#content .helpStates').count(),0);
    await page.context().close();

    // Open in the editor: off until the viewer chooses an editor and names the folder of the project.
    page=await open({locale:'en-US'});
    await page.goto(pathToFileURL(neutral).href);
    await page.locator('#chapterList [data-chapter]').first().waitFor();
    assert(await page.isHidden('#editorLink'));
    await click('#settings');
    assert.equal(await page.inputValue('#editorChoice'),'off');
    assert.equal(await text('#editorInfo'),'');
    assert.deepEqual(await page.locator('#editorChoice > option, #editorChoice optgroup').evaluateAll(list=>list.map(node=>node.label)),
        ['Off','VS Code','Zed','JetBrains','Another editor (link template)']);
    await page.selectOption('#editorChoice','vscode');
    assert.equal(await text('#editorInfo'),'Enter the full path of the project folder to turn the links on.');
    await page.fill('#editorRoot','projects/parcel');
    assert.match(await text('#editorInfo'),/^This is not a full path\./);
    await page.fill('#editorRoot','/srv/dev/My Parcel #1');
    assert.equal(await text('#editorInfo'),'The links are on. Saved in this browser for the project “Parcel”. It is never written into the walkthrough file.');
    await click('#back');
    const link=()=>page.locator('#editorLink').getAttribute('href');
    assert.equal(await link(),'vscode://file/srv/dev/My%20Parcel%20%231/src/orders.js:2');
    assert.equal(await text('#editorLink span'),'Open in VS Code');
    assert.match(await page.locator('#editorLink').getAttribute('title'),/^src\/orders\.js, line 2\. The file opens as it is on disk now\.$/);
    // The chosen line carries the same link, and both follow the line the viewer picks.
    assert.equal(await page.locator('.lineOpen').getAttribute('href'),await link());
    await page.locator('.cm-lineNumbers .cm-gutterElement',{hasText:/^3$/}).click();
    assert.equal(await link(),'vscode://file/srv/dev/My%20Parcel%20%231/src/orders.js:3');
    assert.equal(await page.locator('.lineOpen').getAttribute('href'),await link());
    assert.equal(await page.locator('.lineOpen').count(),1);
    // Another file of the walkthrough, and a line of the base version mapped to the text on disk.
    await click('[data-path="test/orders.test.js"]');
    assert.match(await link(),/^vscode:\/\/file\/srv\/dev\/My%20Parcel%20%231\/test\/orders\.test\.js:\d+$/);
    await click('[data-path="src/orders.js"]');await click('[data-version="before"]');
    assert.equal(await link(),'vscode://file/srv/dev/My%20Parcel%20%231/src/orders.js:2');
    // A JetBrains IDE gets the folder name as the project and the path inside it, counted from zero.
    await click('#settings');
    await page.selectOption('#editorChoice','jetbrains-web-storm');
    assert.match(await text('#editorInfo'),/Needs JetBrains Toolbox/);
    await click('#back');
    assert.equal(await link(),'jetbrains://web-storm/navigate/reference?project=My%20Parcel%20%231&path=src%2Forders.js%3A1%3A0');
    assert.equal(await text('#editorLink span'),'Open in WebStorm');
    // An editor that is not listed takes the viewer's own template, and only an application link.
    await click('#settings');
    await page.selectOption('#editorChoice','custom');
    assert.match(await text('#editorInfo'),/^The template must start with the link scheme/);
    await page.fill('#editorTemplate','javascript://x/{path}');
    assert.match(await text('#editorInfo'),/^The template must start with the link scheme/);
    await page.fill('#editorTemplate','vscode-insiders://file/{path}:{line}');
    assert.match(await text('#editorInfo'),/^The links are on\./);
    await click('#back');
    assert.equal(await link(),'vscode-insiders://file/srv/dev/My%20Parcel%20%231/src/orders.js:2');
    assert.equal(await text('#editorLink span'),'Open in the editor');
    // The folder is kept in this browser under the name of the project and nowhere in the file.
    assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('dash-review2.editorRoots'))),{Parcel:'/srv/dev/My Parcel #1'});
    for(const file of [neutral,html,outcome])assert(!readFileSync(file,'utf8').includes('/srv/dev'));
    assert.doesNotMatch(Buffer.from(/<script id="data"[^>]*>([^<]*)</.exec(readFileSync(neutral,'utf8'))[1],'base64').toString(),/srv\/dev|editorRoots/);
    await page.reload();
    await page.locator('#chapterList [data-chapter]').first().waitFor();
    assert.equal(await link(),'vscode-insiders://file/srv/dev/My%20Parcel%20%231/src/orders.js:2');
    // A walkthrough of another project does not borrow the folder.
    await page.goto(pathToFileURL(foreign).href);
    await page.locator('#chapterList [data-chapter]').first().waitFor();
    assert(await page.isHidden('#editorLink'));
    await click('#settings');
    assert.equal(await page.inputValue('#editorRoot'),'');
    assert.equal(await page.locator('#editorRoot').getAttribute('readonly'),null);
    await page.selectOption('#editorChoice','off');
    await click('#back');
    await page.goto(pathToFileURL(neutral).href);
    await page.locator('#chapterList [data-chapter]').first().waitFor();
    assert(await page.isHidden('#editorLink'));
    assert.equal(await page.locator('.lineOpen').count(),0);
    await page.context().close();

    // An address with #result puts the browser's focus on the switch. No key was pressed, so no ring is drawn
    // until one is; the keyboard then goes on from that switch.
    page=await open({locale:'en-US'});
    for(const [target,file] of [['result',outcome],['brief',outcome],['summary',outcome]]){
        await page.goto('about:blank');
        await page.goto(pathToFileURL(file).href+'#'+target);
        await page.locator('#'+target+'.on').waitFor();
        const ring=()=>page.evaluate(()=>[...document.querySelectorAll('#phase button')].map(node=>getComputedStyle(node).outlineStyle));
        assert.deepEqual(await ring(),['none','none','none'],target);
    }
    await page.goto('about:blank');
    await page.goto(pathToFileURL(outcome).href+'#result');
    await page.locator('#result.on').waitFor();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(()=>'quiet' in document.documentElement.dataset),false);
    assert.notEqual(await page.evaluate(()=>getComputedStyle(document.activeElement).outlineStyle),'none');
    await page.context().close();

    // A result without a task: no criteria in the panel, in the Summary or in the text for the agent, and the
    // verdict of the author stands without a caveat borrowed from the chapter.
    page=await open({locale:'en-US'});
    await page.goto(pathToFileURL(resultOnly).href);
    await page.locator('#chapterList [data-chapter]').first().waitFor();
    assert(await page.isHidden('#brief'));
    await click('#criteriaToggle');
    assert.equal(await page.locator('#cards [data-card]').count(),0);
    assert.match(await text('#cards'),/^This walkthrough has no task, so there are no agreed criteria/);
    await click('#closeCriteria');
    await click('#ask');await page.fill('#question','Why?');await click('#send');await click('#toAgent');
    assert.doesNotMatch(await page.inputValue('#question'),/Criterion/);
    assert.match(await page.inputValue('#question'),/^Walkthrough Parcel · WEB-42 · Result\n[^]*Revision — /);
    await click('#cancelDraft');await click('#quit');
    await click('#summary');
    assert.equal(await text('#sumVerdict'),'No agreed criteria · 1 chapter outside the agreed criteria · 1 changed file is not explained');
    assert.match(await text('#summaryView .sumChapters li'),/1 · [^]*Partly done$/);
    assert.equal(await page.locator('#summaryView .sumChapters p').count(),0);
    await click('#result');
    // A window made narrow and wide again gets back the panels of its theme.
    await page.setViewportSize({width:800,height:700});
    await page.locator('#chapters').waitFor({state:'hidden'});assert(await page.isHidden('#project'));
    await page.setViewportSize({width:1366,height:768});
    await page.locator('#chapters').waitFor();assert(await page.isVisible('#project'));
    // The theme that opens the criteria by itself has none to open here.
    await click('#settings');await click('[data-theme="review"]');await click('#back');
    assert(await page.isHidden('#requirements'));
    await page.context().close();
    assert.deepEqual(errors,[]);
    console.log('Chrome · offline + HTTP · ru, en, uk · help, first visit, editor link · OK');
}finally{
    await browser?.close();server?.close();
    rmSync(dir,{recursive:true,force:true});rmSync(variants,{recursive:true,force:true});rmSync(repo,{recursive:true,force:true});
}
