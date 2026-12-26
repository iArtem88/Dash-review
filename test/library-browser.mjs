import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {serve} from '../src/server.mjs';

// The viewer's saved choice: the entry the language switch writes, shared with the player.
const remember=code=>`try{localStorage.getItem('dash-review2.lang')??localStorage.setItem('dash-review2.lang','"${code}"')}catch{}`;
// Text nodes, titles, aria-labels and placeholders of the whole page that match `pattern`, hidden parts included.
// `content` is text of the walkthroughs themselves. The language names in the switch stay in their own languages.
const leftovers=(page,content,pattern='[\\u0400-\\u04FF]')=>page.evaluate(({content,pattern})=>{
    const wanted=new RegExp(pattern,'i'),found=[];
    const check=(text,where)=>{
        if(text && wanted.test(content.reduce((rest,part)=>rest.split(part).join(' '),text)))found.push(where+': '+text.trim().slice(0,90));
    };
    const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
    for(let node;(node=walker.nextNode());){
        const parent=node.parentElement;
        if(!parent.closest('script,style,noscript,#language option'))check(node.data,parent.id||parent.tagName.toLowerCase());
    }
    for(const name of ['title','aria-label','placeholder'])
        for(const element of document.querySelectorAll('['+name+']:not(#language option)'))check(element.getAttribute(name),name+' of '+(element.id||element.tagName.toLowerCase()));
    check(document.title,'title');
    return found;
},{content,pattern});

const dir=await mkdtemp(join(tmpdir(),'dash-review-index-'));
let server,browser;
try{
    const host=await serve({dir});
    server=host.server;
    browser=await chromium.launch({channel:'chrome',chromiumSandbox:true,
        args:['--disable-background-networking','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
    const errors=[];
    // Every pass gets its own browser profile: locale, storage and saved choice.
    async function open({locale='ru-RU',saved}={}) {
        const context=await browser.newContext({viewport:{width:1280,height:760},locale});
        if(saved)await context.addInitScript(remember(saved));
        const page=await context.newPage();
        page.setDefaultTimeout(7000);
        page.on('pageerror',e=>errors.push(e.message));
        page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
        await page.route('**/*',r=>{
            const url=r.request().url();
            if(url.startsWith(host.url)||url.startsWith('data:'))return r.continue();
            errors.push('external request');
            return r.abort();
        });
        return page;
    }
    const language=target=>target.evaluate(()=>document.documentElement.lang);
    // The Russian texts below are asserted as before: the viewer has chosen Russian.
    let page=await open({saved:'ru'});
    await page.goto(host.url);
    await page.waitForSelector('#empty');
    assert.equal(await language(page),'ru');
    assert.equal(await page.title(),'Библиотека · Dash Review');
    assert.match(await page.locator('#empty').textContent(),/В библиотеке пока нет разборов/);
    assert.equal(await page.locator('#count').textContent(),'0');
    if(process.env.DASH_REVIEW_LIBRARY_SCREENSHOT)
        await page.screenshot({path:process.env.DASH_REVIEW_LIBRARY_SCREENSHOT});

    // Index headers only. No review pages or repository data are generated.
    const id='a'.repeat(64);
    const add=async(name,fields)=>{
        const info={id,project:'Test',title:'<img src=x> Название',task:'WEB-17',worktree:true,brief:2,result:4,...fields};
        const meta='<meta name="dash-review-index" content="'+Buffer.from(JSON.stringify(info)).toString('base64')+'">';
        await writeFile(join(dir,name),meta);
    };
    await page.evaluate(key=>{
        sessionStorage.setItem('dash-review.position.'+key,JSON.stringify({phase:'result',index:2,p:.6}));
        sessionStorage.setItem('dash-review.branches.'+key,JSON.stringify([{unread:true}]));
    },id);
    await add('test 1.html');
    await page.waitForSelector('#entries .open');
    assert.equal(await page.locator('#entries img').count(),0);
    assert.match(await page.locator('#entries .open').textContent(),/3 \/ 4 · Новый ответ/);
    assert.equal(await page.locator('.phases a').first().getAttribute('href'),'test%201.html#brief');
    // A file built before the Summary has no outcome: no indicator and no link to a Summary it may not have.
    assert.equal(await page.locator('.outcome').count(),0);
    await add('other.html',{id:'b'.repeat(64),project:'Other',title:'Other',task:'TASK-2',worktree:false,brief:0,
        outcome:{confirmed:1,problems:2,unverified:0,extra:'ignored'}});
    await page.click('#refresh');
    await page.waitForFunction(()=>document.querySelectorAll('.open').length===2);
    // The outcome is a link to the Summary: a sign and a number per counter above zero, with the words in its label.
    const summaryLink=page.locator('.outcome');
    assert.equal(await summaryLink.count(),1);
    assert.equal(await summaryLink.getAttribute('href'),'other.html#summary');
    assert.equal(await summaryLink.textContent(),'Итог✓ 1! 2');
    assert.equal(await summaryLink.getAttribute('aria-label'),'Итог · Other, Подтверждено тестом · 1, Требует внимания · 2');
    assert.deepEqual(await summaryLink.locator('span').evaluateAll(list=>list.map(node=>[node.className,node.title])),
        [['is-confirmed','Подтверждено тестом · 1'],['is-problems','Требует внимания · 2']]);
    // Counters that are not whole numbers are not passed on at all.
    await add('odd.html',{id:'c'.repeat(64),project:'Odd',title:'Odd',outcome:{confirmed:'<b>',problems:-1,unverified:1.5}});
    await page.click('#refresh');
    await page.waitForFunction(()=>document.querySelectorAll('.open').length===3);
    assert.equal(await page.locator('.outcome').count(),1);
    await rm(join(dir,'odd.html'));
    await page.click('#refresh');
    await page.waitForFunction(()=>document.querySelectorAll('.open').length===2);
    const filter=async(name,value)=>page.selectOption('#'+name,value);
    await filter('project','Other');
    await filter('filter','brief');
    await page.waitForSelector('#none');
    await page.click('#reset');
    await page.fill('#search','web-17 название');
    assert.equal(await page.locator('.open').count(),1);
    await page.fill('#search','');
    for(const option of ['brief','started','threads','worktree']){
        await filter('filter',option);
        assert.equal(await page.locator('.open').getAttribute('href'),'test%201.html');
    }
    await page.setViewportSize({width:360,height:740});
    assert(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
    await page.goto(host.url+'library');
    await page.waitForFunction(()=>document.querySelectorAll('.open').length===2);
    // The scan used below does see interface text: here it is Russian.
    const content=['<img src=x> Название'];
    assert((await leftovers(page,content)).length>20);
    await page.context().close();

    // English: the browser decides when nothing is saved.
    page=await open({locale:'en-US'});
    const text=q=>page.locator(q).first().textContent();
    const labels=async expected=>{
        for(const [selector,value] of Object.entries(expected))assert.equal((await text(selector)).trim(),value,selector);
    };
    await page.goto(host.url+'library');
    await page.waitForFunction(()=>document.querySelectorAll('.open').length===2);
    assert.equal(await language(page),'en');
    assert.equal(await page.title(),'Library · Dash Review');
    assert.equal(await page.inputValue('#language'),'en');
    assert.equal(await page.getAttribute('#language','aria-label'),'Interface language');
    assert.deepEqual(await page.locator('#language option').evaluateAll(list=>list.map(option=>option.title)),['English','Русский','Українська']);
    await labels({'h1':'Library 2','#refresh':'Refresh','#origin':'Local library','#project option':'All projects',
        '#filter option':'All walkthroughs','#filter option[value=worktree]':'Working copy','#empty h2':'The library has no walkthroughs yet',
        '#none h2':'No matches','#more':'Show more','.phases a':'Result · 4','.outcome':'Summary✓ 1! 2'});
    assert.equal(await page.locator('.outcome').getAttribute('aria-label'),'Summary · Other, Confirmed by a test · 1, Needs attention · 2');
    assert.equal(await page.getAttribute('#search','placeholder'),'Title, task or file');
    assert.match(await page.locator('#entries').textContent(),/Other · TASK-2Other(Result)/);
    assert.equal(await page.locator('.outcome .is-problems').getAttribute('title'),'Needs attention · 2');
    assert.match(await page.locator('#entries').textContent(),/Test · WEB-17 · Working copy.*Task and result.*Task · 2.*Dec \d+, 20\d\d/);
    assert.deepEqual(await leftovers(page,content),[]);
    await page.evaluate(key=>sessionStorage.setItem('dash-review.branches.'+key,JSON.stringify([{},{}])),id);
    await page.click('#refresh');
    await page.waitForFunction(()=>/Threads · 2/.test(document.querySelector('#entries').textContent));

    // The switch in the header redraws the page, keeps the filters and saves the choice for the player too.
    await page.selectOption('#project','Test');
    await page.selectOption('#language','uk');
    assert.equal(await language(page),'uk');
    assert.equal(await page.title(),'Бібліотека · Dash Review');
    assert.equal(await page.inputValue('#project'),'Test');
    assert.equal(await page.locator('.open').count(),1);
    await labels({'h1':'Бібліотека 1 / 2','#refresh':'Оновити','#origin':'Локальна бібліотека','#project option':'Усі проєкти',
        '#filter option':'Усі розбори','#filter option[value=worktree]':'Робоча копія','.phases a':'Завдання · 2'});
    assert.match(await page.locator('#entries').textContent(),/Test · WEB-17 · Робоча копія.*Завдання і результат · Гілок · 2.*Результат · 4/);
    assert.deepEqual(await leftovers(page,content,'[ыэъё]'),[]);
    assert.deepEqual(await leftovers(page,[],'\\b(Library|Refresh|Task|Result|Working copy|Threads|walkthroughs|projects)\\b'),[]);
    assert.equal(await page.evaluate(()=>localStorage.getItem('dash-review2.lang')),'"uk"');
    await page.setViewportSize({width:360,height:740});
    assert(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
    await page.reload();
    await page.waitForFunction(()=>document.querySelectorAll('.open').length===2);
    assert.equal(await language(page),'uk');
    assert.equal(await page.inputValue('#language'),'uk');
    await page.context().close();

    // A browser language outside the three falls back to English.
    page=await open({locale:'de-DE'});
    await page.goto(host.url+'library');
    await page.waitForFunction(()=>document.querySelectorAll('.open').length===2);
    assert.equal(await language(page),'en');
    await page.context().close();
    assert.deepEqual(errors,[]);
    console.log('Library: empty start, discovery, filters, progress, escaping, mobile width, ru, en, uk OK');
}finally{
    await browser?.close();
    server?.close();
    await rm(dir,{recursive:true,force:true});
}
