// Chrome check of syntax highlighting: every language of a walkthrough is highlighted in the file, comparison
// and window views, and a walkthrough carries only the grammars of its own files.
// DASH_REVIEW_SHOTS=<directory> also saves a 1440×900 screenshot of every file.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {autoReview} from '../src/auto.mjs';
import {publish} from '../src/build.mjs';

// Each file is long enough for a window of ±15 lines to start below its first line, and changes near the end.
const repeat=(count,line)=>Array.from({length:count},(_,i)=>line(i+1));
const files=value=>({
    'app/orders.py':['"""Orders."""','import os','','class Order:','    """An order."""','',
        ...repeat(14,i=>['    def step_'+i+'(self, amount: int = '+i+') -> int:','        # keeps the amount','        return amount + '+i,'']).flat(),
        'def total(order, rate=0.2):','    return "'+value+'" if order is None else order.step_1() * rate',''],
    'svc/orders.go':['// Package orders counts.','package orders','','import "fmt"','','type Order struct {','\tID int','}','',
        ...repeat(14,i=>['func (o Order) Step'+i+'(amount int) int {','\t// keeps the amount','\treturn amount + '+i,'}','']).flat(),
        'func Total(o Order) string {','\treturn fmt.Sprint("'+value+'", o.Step1(2))','}',''],
    'src/order.rs':['//! Orders.','use std::fmt;','','#[derive(Debug, Clone)]','pub struct Order {','    pub id: u64,','}','',
        'impl Order {',...repeat(14,i=>['    pub fn step_'+i+'(&self, amount: u64) -> u64 {','        // keeps the amount','        amount + '+i,'    }','']).flat(),'}','',
        'pub fn total(order: &Order) -> String {','    format!("{} {}", "'+value+'", order.step_1(2))','}',''],
    'deploy/config.yaml':['# Deployment','version: 2','service:','  name: orders','  replicas: 3','  enabled: true','  tags: [api, "public"]',
        ...repeat(30,i=>'  limit_'+i+': '+i*10),'  image: "registry.example.invalid/orders:'+value+'"',''],
    'docs/README.md':['# Orders','','Service that **counts** orders. See [the guide](guide.md).','','## Steps','',
        ...repeat(30,i=>'- step `'+i+'` adds *'+i+'* to the amount'),'','## Release','','Current release: `'+value+'`.','',
        '```sh','make release','```',''],
    'web/Order.kt':['package shop','','class Order(val id: Int) {',...repeat(30,i=>'    fun step'+i+'(amount: Int): Int = amount + '+i+' // keeps'),
        '    fun total(): String = "'+value+'"','}',''],
    'Dockerfile':['FROM node:22-slim',...repeat(30,i=>'ENV LIMIT_'+i+'='+i),'# release','RUN echo "'+value+'"','CMD ["node", "server.js"]',''],
    'notes.txt':[...repeat(40,i=>'def note_'+i+'(): "plain text"'),'release '+value,'']
});
const env={PATH:'/usr/bin:/bin',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',
    GIT_AUTHOR_NAME:'Dash Review',GIT_AUTHOR_EMAIL:'demo@example.invalid',
    GIT_COMMITTER_NAME:'Dash Review',GIT_COMMITTER_EMAIL:'demo@example.invalid'};
function repository(contents) {
    const repo=mkdtempSync(join(tmpdir(),'dash-review-languages-'));
    const git=(...args)=>execFileSync('/usr/bin/git',['-c','core.hooksPath=/dev/null',...args],{cwd:repo,stdio:'pipe',env});
    git('init','--template=','-b','main');
    for(const value of ['first','second']){
        for(const [path,lines] of Object.entries(contents(value))){
            mkdirSync(dirname(join(repo,path)),{recursive:true});
            writeFileSync(join(repo,path),lines.join('\n'));
        }
        git('add','.');git('commit','-m','Release '+value);
    }
    return repo;
}

const dir=mkdtempSync(join(tmpdir(),'dash-review-languages-out-'));
const repo=repository(files);
const phpRepo=repository(value=>({'app/Order.php':['<?php','class Order { function total() { return "'+value+'"; } }','']}));
const shots=process.env.DASH_REVIEW_SHOTS;
let browser;
try {
    const paths=Object.keys(files(''));
    const {data}=autoReview({repo,paths,lang:'en'});
    const mixed=await publish(data,{dir,name:'mixed'});
    const php=await publish(autoReview({repo:phpRepo,paths:['app/Order.php'],lang:'en'}).data,{dir,name:'php'});
    // The same walkthrough built as if none of its files had a known language: the names stay hidden from
    // the selection of modules, the text of the files is written as usual.
    const hidden=Object.defineProperty({},'toJSON',{enumerable:false,value:()=>data.sources});
    const bare=await publish({...data,id:'b'.repeat(64),sources:hidden},{dir,name:'bare'});

    // A walkthrough carries the grammars and the licence notices of its own files only.
    const texts={mixed:readFileSync(mixed,'utf8'),php:readFileSync(php,'utf8'),bare:readFileSync(bare,'utf8')};
    const has=(text,name)=>text.includes('\n'+name+'\nMIT License');
    for(const name of ['@lezer/python','@lezer/go','@lezer/rust','@lezer/yaml','@lezer/markdown','@codemirror/legacy-modes'])
        assert(has(texts.mixed,name)&&!has(texts.php,name)&&!has(texts.bare,name),name);
    for(const name of ['@lezer/php','@lezer/html','@lezer/javascript','@lezer/css'])
        assert(has(texts.php,name)&&!has(texts.mixed,name)&&!has(texts.bare,name),name);
    // Node names that only the Python grammar holds.
    assert.match(texts.mixed,/DecoratedStatement/);
    assert.doesNotMatch(texts.php,/DecoratedStatement|FormatReplacement/);
    assert(texts.php.length<texts.mixed.length&&texts.bare.length<texts.php.length,[texts.php.length,texts.mixed.length,texts.bare.length].join(" "));

    browser=await chromium.launch({channel:'chrome',chromiumSandbox:true,args:['--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
    const errors=[];
    const context=await browser.newContext({viewport:{width:1440,height:900},locale:'en-US'});
    const page=await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack?.slice(0,430))});
    await page.route('**/*',r=>r.request().url().startsWith('file:')||r.request().url().startsWith('data:')?r.continue():(errors.push('request'),r.abort()));
    // Spans that a highlight style coloured: in the shown text and inside the removed lines of a comparison.
    const styled=()=>page.evaluate(()=>({
        shown:document.querySelectorAll('.cm-content > .cm-line span[class*="ͼ"]').length,
        removed:document.querySelectorAll('.cm-content .cm-deletedChunk span[class*="ͼ"]').length,
        lines:document.querySelectorAll('.cm-content > .cm-line').length,
        range:document.querySelector('#range').textContent}));
    const version=async name=>{
        await page.locator('[data-version="'+name+'"]').click();
        await page.locator('[data-version="'+name+'"].on').waitFor();
        if(name==='diff')await page.locator('.cm-deletedChunk').first().waitFor();
        return styled();
    };
    async function open(file) {
        await page.goto(pathToFileURL(file).href);
        await page.locator('#chapterList [data-chapter]').first().waitFor();
        await page.locator('#result').click();
    }
    await open(mixed);
    const highlighted=paths.filter(path=>path!=='notes.txt');
    for(const [index,path] of paths.entries()){
        await page.locator('[data-chapter="'+index+'"]').click();
        await page.locator('#crumbs',{hasText:path.split('/').at(-1)}).waitFor();
        await page.selectOption('#width','0');
        const whole=await version('after'),compared=await version('diff');
        await page.selectOption('#width','15');
        const cut=await styled();
        // The window starts below the first line of the file.
        assert.match(cut.range,/^(?!1–)\d+–\d+ \/ \d+/,path+' window');
        const cutAfter=await version('after');
        if(highlighted.includes(path)){
            assert(whole.shown>20,path+' file '+whole.shown);
            assert(compared.shown>20&&compared.removed>0,path+' comparison '+JSON.stringify(compared));
            assert(cut.shown>5&&cut.removed>0,path+' comparison window '+JSON.stringify(cut));
            assert(cutAfter.shown>5&&cutAfter.shown<whole.shown,path+' window '+cutAfter.shown);
        }else for(const view of [whole,compared,cut,cutAfter])assert.equal(view.shown+view.removed,0,path+' stays plain');
        // The amount of code is a saved choice: the next file and the next walkthrough start with whole files.
        await page.selectOption('#width','0');
        if(shots){
            mkdirSync(shots,{recursive:true});
            await version('diff');
            await page.screenshot({path:join(shots,path.replaceAll('/','-')+'.png')});
        }
    }
    // PHP keeps its highlighting and its build has nothing else.
    await open(php);
    assert((await version('after')).shown>3);
    // Removed PHP lines stay uncoloured, as before: the comparison parses them apart from the opening <?php.
    assert((await version('diff')).shown>3);
    // A language that is not in the build is shown as plain text, without an error.
    await open(bare);
    for(const index of [0,1,4]){
        await page.locator('[data-chapter="'+index+'"]').click();
        await page.locator('#crumbs',{hasText:paths[index].split('/').at(-1)}).waitFor();
        const plain=await version('after');
        assert(plain.lines>20&&plain.shown===0,paths[index]+' without its grammar '+JSON.stringify(plain));
        assert.equal((await version('diff')).shown,0);
    }
    assert.deepEqual(errors,[]);
    console.log('Chrome · highlighting · '+highlighted.length+' languages × file, comparison, window · OK');
}finally{
    await browser?.close();
    for(const path of [dir,repo,phpRepo])rmSync(path,{recursive:true,force:true});
}
