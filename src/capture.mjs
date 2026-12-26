#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {constants,openSync,closeSync,fstatSync,readFileSync,realpathSync,lstatSync,mkdirSync,writeFileSync} from 'node:fs';
import {resolve,dirname,join} from 'node:path';
import {visit} from 'jsonc-parser';
import {parseStory} from './story.mjs';
import {t,takeLanguage} from './messages.mjs';

const usage = () => 'node src/capture.mjs STORY.json --html PAGE.html --steps STEPS.json --phase brief|result --chapter N --out NEW_DIR\n' + t('capture.help');
const viewport = {width:1120,height:700};
const fixtureUrl = 'https://fixture.invalid/';
const policy = "sandbox; default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'";
const check = (condition,key,params) => { if (!condition) throw Error(t(key,params)); };

function localPath(name) {
    check(name && name.trim() && !/^[a-z]+:|^\/\/|[\x00-\x1f]/i.test(name),'capture.localPath');
    return resolve(name);
}

function readInput(name,limit) {
    const path = localPath(name);
    check(realpathSync(path) === path && lstatSync(path).isFile(),'capture.plainFile');
    const fd = openSync(path,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        const info = fstatSync(fd);
        check(info.isFile() && info.size > 0 && info.size <= limit,'capture.size');
        return readFileSync(fd);
    } finally { closeSync(fd); }
}

function checkOutput(dir) {
    check(!lstatSync(dir,{throwIfNoEntry:false}),'capture.outExists');
    let parent = dirname(dir);
    while (!lstatSync(parent,{throwIfNoEntry:false})) parent = dirname(parent);
    check(realpathSync(parent) === parent && lstatSync(parent).isDirectory(),'capture.directory');
}

function parseSteps(raw) {
    const keys = new Set();
    visit(raw,{
        onObjectBegin:() => keys.clear(),
        onObjectProperty(key) {
            check(!keys.has(key),'capture.duplicateKey');
            keys.add(key);
        },
        onError:() => { throw Error(t('capture.stepsJson')); }
    },{disallowComments:true});
    const steps = JSON.parse(raw);
    check(Array.isArray(steps) && steps.length <= 120,'capture.stepsLimit');
    let last = -1, count = 0;
    for (const [i,step] of steps.entries()) {
        const message = ['capture.step',{number:i+1}];
        check(step && typeof step === 'object' && !Array.isArray(step),...message);
        const {action,id,value,at} = step;
        const shot = action === 'screenshot';
        const allowed = shot ? ['action','id','at'] : action === 'fill' ? ['action','id','value'] : ['action','id'];
        check(['click','fill','wait','scroll','screenshot'].includes(action)
            && Object.keys(step).every(k => allowed.includes(k)),...message);
        check((shot && id === undefined) || (typeof id === 'string' && /^[a-z][a-z0-9_-]{0,63}$/i.test(id)),...message);
        if (action === 'fill') check(typeof value === 'string' && value.isWellFormed() && value.length <= 500,...message);
        if (shot) {
            check(Number.isFinite(at) && (count ? at > last : at === 0) && at < 1,'capture.stepTime',message[1]);
            last = at;
            count++;
        }
    }
    check(count && count <= 60,'capture.shots');
    return steps;
}

async function runSteps(page,steps,prefix) {
    const frames = [], images = new Map();
    let remaining = 64 * 1024 * 1024;
    for (const [i,{action,id,value,at}] of steps.entries()) {
        const target = id && page.locator('#'+id);
        try {
            if (target) await target.waitFor({state:'visible'});
            if (action === 'click') await target.click();
            if (action === 'fill') {
                const field = page.locator('textarea,input:not([type]),input[type=text],input[type=search]').and(target);
                await field.fill(value);
            }
            if (action === 'scroll') await target.scrollIntoViewIfNeeded();
            if (action !== 'screenshot') continue;
            const image = prefix + String(frames.length+1).padStart(2,'0') + '.png';
            const frame = {at,image};
            if (target) {
                const box = await target.boundingBox();
                frame.x = (box.x+box.width/2)/viewport.width;
                frame.y = (box.y+box.height/2)/viewport.height;
                if (![frame.x,frame.y].every(v => v >= 0 && v <= 1)) throw Error('target outside the frame');
            }
            const png = await page.screenshot({type:'png',animations:'disabled',caret:'hide'});
            remaining -= png.length;
            if (remaining < 0) throw Error('screenshots over 64 MiB');
            images.set(image,png);
            frames.push(frame);
        } catch {
            // Playwright errors can quote page content and input values.
            throw Error(t('capture.stepFailed',{number:i+1,action}));
        }
    }
    return {frames,images};
}

async function capture(html,steps,prefix) {
    const {chromium} = await import('playwright-core');
    const browser = await chromium.launch({
        channel:'chrome',chromiumSandbox:true,timeout:15000,
        args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND',
            '--proxy-server=http://unreachable.invalid:9','--proxy-bypass-list=<-loopback>']
    }).catch(() => { throw Error(t('capture.chrome')); });
    const timer = setTimeout(() => browser.close().catch(() => {}),30000);
    try {
        const context = await browser.newContext({
            viewport,deviceScaleFactor:1,locale:'ru-RU',reducedMotion:'reduce',
            javaScriptEnabled:false,offline:true,serviceWorkers:'block',acceptDownloads:false
        });
        const page = await context.newPage();
        page.setDefaultTimeout(3000);
        let served = false, blocked = false;
        page.on('console',msg => {
            // Chrome can reject Playwright's own click listeners inside the CSP sandbox.
            const ignored = msg.text().startsWith(`Blocked script execution in '${fixtureUrl}' because the document's frame is sandboxed`);
            if (msg.type() === 'error' && !ignored) blocked = true;
        });
        context.on('page',() => { blocked = true; });
        await context.route('**/*',route => {
            const request = route.request();
            // Fulfill exactly one main document from memory. Never fall back to a network request.
            if (!served && request.url() === fixtureUrl && request.isNavigationRequest() && request.frame() === page.mainFrame()) {
                served = true;
                return route.fulfill({contentType:'text/html; charset=utf-8',body:html,
                    headers:{'Content-Security-Policy':policy,'X-DNS-Prefetch-Control':'off'}});
            }
            blocked = true;
            return route.abort();
        });
        await page.goto(fixtureUrl).catch(() => { throw Error(t('capture.open')); });
        const forbidden = 'script,iframe,frame,object,embed,base,link,meta[http-equiv],a[href],area[href],form[action],[formaction]';
        check(served && !blocked && !await page.locator(forbidden).count(),'capture.standalone');
        const result = await runSteps(page,steps,prefix);
        check(!blocked && page.url() === fixtureUrl,'capture.pageError');
        return result;
    } finally {
        clearTimeout(timer);
        await browser.close();
    }
}

async function run(args) {
    if (!args.length || ['-h','--help'].includes(args[0])) return console.log(usage());
    const options = Object.fromEntries(['html','steps','phase','chapter','out'].map(key => [key,{type:'string'}]));
    const {values,positionals} = parseArgs({args,options,allowPositionals:true});
    const {html,steps,phase,chapter,out} = values;
    if (!(positionals.length === 1 && html && steps && out && ['brief','result'].includes(phase) && /^[1-9]\d{0,2}$/.test(chapter))) throw Error(usage());
    const dir = localPath(out);
    checkOutput(dir);
    const story = parseStory(readInput(positionals[0],512*1024));
    const scene = story[phase]?.[Number(chapter)-1];
    check(scene,'capture.noChapter');
    check(!scene.frames,'capture.hasFrames');
    const decoder = new TextDecoder('utf-8',{fatal:true});
    const plan = parseSteps(decoder.decode(readInput(steps,64*1024)));
    const document = decoder.decode(readInput(html,1024*1024));
    const {frames,images} = await capture(document,plan,'capture-'+phase+'-'+chapter+'-');
    for (const ch of [...story.brief || [], ...story.result || []]) {
        check(!ch.frames?.some(f => images.has(f.image)),'capture.nameUsed');
    }
    scene.frames = frames;
    const output = Buffer.from(JSON.stringify(story,null,2)+'\n');
    parseStory(output);
    checkOutput(dir);
    mkdirSync(dirname(dir),{recursive:true,mode:0o700});
    mkdirSync(dir,{mode:0o700});
    const write = (name,data) => writeFileSync(join(dir,name),data,{flag:'wx',mode:0o600});
    for (const [name,data] of images) write(name,data);
    write('story.json',output);
    console.log(join(dir,'story.json'));
}

process.umask(0o077);
try { await run(takeLanguage(process.argv.slice(2))); }
catch (error) {
    console.error('Dash Review · '+String(error.message).replace(/[\x00-\x09\x0b-\x1f\x7f]/g,''));
    process.exitCode = 1;
}
