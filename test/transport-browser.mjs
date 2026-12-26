import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';

if (!process.env.DASH_REVIEW_TEST_WAV) throw Error('Set DASH_REVIEW_TEST_WAV to a short canonical PCM16 WAV');
const bytes=readFileSync(process.env.DASH_REVIEW_TEST_WAV);
assert.equal(bytes.toString('ascii',36,40),'data');
const duration=bytes.readUInt32LE(40)/bytes.readUInt32LE(28);
assert(duration>2 && duration<60);
const recording='data:audio/wav;base64,'+bytes.toString('base64');
const moduleUrl='data:text/javascript;base64,'+readFileSync(new URL('../web/transport.js',import.meta.url)).toString('base64');
const browser=await chromium.launch({channel:'chrome',chromiumSandbox:true,
    args:['--disable-background-networking','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND']});
try {
    const page=await browser.newPage({offline:true});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.name));
    await page.route('**/*',route=>{errors.push('unexpected request');return route.abort()});
    await page.setContent('<audio muted preload="auto"></audio>');
    const result=await page.evaluate(async({duration,recording,moduleUrl})=>{
        const {Transport}=await import(moduleUrl);
        const element=document.querySelector('audio');
        let failures=0;
        const clock=new Transport(element,()=>failures++);
        const track={audio:recording,ends:[duration/4,duration/2,duration*3/4,duration]};
        const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
        const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
        const ready=async()=>{
            const deadline=performance.now()+4000;
            while(element.readyState<2 || element.seeking){
                if(performance.now()>deadline)throw Error('Media never reached the requested position');
                await delay(2);
            }
        };
        const check=ok=>{if(!ok)throw Error('Unexpected native media state')};
        const results=[];
        for(const speed of [0.75,1,1.5]){
            clock.playbackRate=speed;
            clock.load(track);
            clock.currentTime=duration*0.25;
            clock.currentTime=duration*0.5;
            check(clock.currentTime===duration*0.5);
            await clock.play();
            clock.pause();
            const offsets=[Math.abs(element.currentTime-duration*0.5)];
            check(element.playbackRate===speed);
            for(let i=0;i<20;i++){
                const goal=[0.5,0,0.75,0.25,0.5,0.13,0.90,0.1,0.7,0][i%10]*duration;
                clock.currentTime=goal;
                await ready();
                check(clock.currentTime===element.currentTime);
                offsets.push(Math.abs(element.currentTime-goal));
                await clock.play();
                offsets.push(Math.abs(element.currentTime-goal));
                if(i===0){
                    clock.playbackRate=speed===1?1.5:1;
                    check(!element.seeking);
                    clock.playbackRate=speed;
                }
                await frame();
                clock.pause();
                check(element.paused);
            }
            clock.currentTime=duration;
            await ready();
            offsets.push(Math.abs(element.currentTime-duration));
            clock.currentTime=duration*0.25;
            const late=clock.play(delay(300));
            await delay(30);
            check(element.paused);
            clock.pause();
            clock.currentTime=duration*0.5;
            clock.currentTime=duration*0.75;
            await late;
            await ready();
            check(element.paused);
            offsets.push(Math.abs(element.currentTime-duration*0.75));
            const start=performance.now();
            await clock.play(delay(300));
            offsets.push(Math.abs(element.currentTime-duration*0.75));
            clock.pause();
            results.push({speed,maximumMs:Math.max(...offsets)*1000,waitMs:performance.now()-start});
        }
        clock.load(track);
        clock.currentTime=duration/2;
        const start=clock.play();
        clock.load({ends:[1,2]});
        await start;
        await frame();
        check(element.paused && clock.currentTime===0 && !clock.recorded);
        return {results,failures};
    },{duration,recording,moduleUrl});
    console.log('Chrome '+browser.version(),result);
    assert.deepEqual(errors,[]);
    assert.equal(result.failures,0);
    for(const run of result.results){
        assert(run.maximumMs<=100);
        assert(run.waitMs>=295);
    }
}finally{await browser.close()}
