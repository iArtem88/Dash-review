import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {serve} from '../src/server.mjs';

const dir=await mkdtemp(join(tmpdir(),'dash-review-index-'));
let server,browser;
try{
    const host=await serve({dir});
    server=host.server;
    browser=await chromium.launch({channel:'chrome',chromiumSandbox:true,
        args:['--disable-background-networking','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
    const page=await browser.newPage({viewport:{width:1280,height:760}});
    page.setDefaultTimeout(7000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
    await page.route('**/*',r=>{
        const url=r.request().url();
        if(url.startsWith(host.url)||url.startsWith('data:'))return r.continue();
        errors.push('external request');
        return r.abort();
    });
    await page.goto(host.url);
    await page.waitForSelector('#empty');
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
    await add('other.html',{id:'b'.repeat(64),project:'Other',title:'Other',task:'TASK-2',worktree:false,brief:0});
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
    assert.deepEqual(errors,[]);
    console.log('Library: empty start, discovery, filters, progress, escaping and mobile width OK');
}finally{
    await browser?.close();
    server?.close();
    await rm(dir,{recursive:true,force:true});
}
