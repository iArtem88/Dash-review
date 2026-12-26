import test from 'node:test';
import assert from 'node:assert/strict';
import {Transport} from '../web/transport.js';

class Media {
    seeks=[];
    plays=0;
    time=0;
    get currentTime(){return this.time}
    set currentTime(value){
        this.seeks.push(value);
        this.time=value;
    }
    set src(uri){
        this.uri=uri;
        this.load();
    }
    hasAttribute(name){return name==='src' && !!this.uri}
    removeAttribute(name){if(name==='src')this.uri=null}
    load(){
        this.time=0;
        this.error=null;
        this.readyState=0;
        this.seeking=this.ended=false;
    }
    metadata(duration){
        this.duration=duration;
        this.readyState=1;
        this.onloadedmetadata?.();
    }
    pause(){this.paused=true}
    play(){
        this.plays++;
        this.paused=false;
        return this.start;
    }
}

const track={audio:'recording',ends:[2,6]};
const silent={ends:[1,3,6]};

test('clock rate changes, pauses and repeated play preserve subtitle time', async t=>{
    let now=0;
    t.mock.method(performance,'now',()=>now);
    const audio=new Transport(new Media());
    audio.load(silent);
    await audio.play();
    now=1250;
    audio.playbackRate=1.5;
    await audio.play();
    now=1750;
    assert.equal(audio.currentTime,2);
    audio.pause();
    now=5000;
    assert.equal(audio.currentTime,2);
    audio.currentTime=3.5;
    await audio.play();
    now+=2000;
    assert.equal(audio.currentTime,6);
    assert(audio.ended);
    audio.currentTime=-1;
    assert.equal(audio.currentTime,0);
    assert(!audio.ended);
    assert.throws(()=>{audio.currentTime=Infinity});
    assert.throws(()=>{audio.playbackRate=0});
});

test('preload keeps the last seek and changing speed never seeks a recording', async()=>{
    const media=new Media();
    const audio=new Transport(media);
    audio.load(track);
    audio.currentTime=5;
    audio.currentTime=1.25;
    assert.equal(audio.currentTime,1.25);
    media.metadata(6);
    assert.equal(media.currentTime,1.25);
    await audio.play();
    const count=media.seeks.length;
    media.time=2.7;
    audio.playbackRate=1.5;
    assert.equal(media.seeks.length,count);
    assert.equal(audio.currentTime,2.7);
    audio.load(track);
    assert.equal(media.playbackRate,1.5);
    assert.equal(media.defaultPlaybackRate,1.5);
    assert.equal(audio.currentTime,0);
    audio.load(silent);
    assert.equal(media.hasAttribute('src'),false);
    assert.equal(media.paused,true);
});

test('late events from a replaced source cannot end or invalidate its successor', async()=>{
    let failures=0, ends=0;
    const media=new Media();
    const audio=new Transport(media,()=>failures++);
    audio.onended=()=>ends++;
    audio.load(track);
    const old={error:media.onerror, metadata:media.onloadedmetadata, ended:media.onended};
    audio.load({...track,audio:'second'});
    audio.currentTime=3;
    await audio.play();
    media.duration=100;
    media.readyState=1;
    media.error={code:3};
    media.ended=true;
    old.metadata();
    old.ended();
    old.error();
    assert.equal(failures,0);
    assert.equal(ends,0);
    media.error=null;
    media.ended=false;
    media.metadata(6);
    media.onended();
    media.onerror();
    assert.equal(failures,0);
    assert.equal(ends,0);
    assert.equal(audio.currentTime,3);
    media.seeking=media.ended=true;
    audio.currentTime=1;
    media.onended();
    assert.equal(audio.ended,false);
    assert.equal(ends,0);
    media.seeking=false;
    media.onended();
    media.onended();
    assert.equal(ends,1);
});

test('metadata mismatch and decoder failures each stop once at the requested position',async()=>{
    let failures=0;
    const media=new Media();
    const audio=new Transport(media,()=>failures++);
    for(const duration of [NaN,8,6]){
        const previous=failures;
        audio.load(track);
        audio.currentTime=1.5;
        await audio.play();
        media.metadata(duration);
        if(duration===6){
            media.time=2.2;
            assert.equal(audio.currentTime,2.2);
            media.readyState=0;
            media.time=0;
        }
        media.error={code:3};
        media.onerror();
        media.onerror();
        assert.equal(failures,previous+1);
        assert.equal(audio.recorded,false);
        assert.equal(media.paused,true);
        assert.equal(audio.currentTime,duration===6?2.2:1.5);
    }
});

test('late visual readiness and obsolete play promises never start the wrong source', async()=>{
    const media=new Media();
    const audio=new Transport(media);
    audio.load(track);
    const slow=Promise.withResolvers();
    const wait=audio.play(slow.promise);
    audio.pause();
    const start=Promise.withResolvers();
    media.start=start.promise;
    const first=audio.play();
    assert.equal(media.plays,1);
    audio.load(track);
    media.start=undefined;
    const final=audio.play();
    slow.resolve();
    start.reject(new Error('obsolete'));
    await Promise.all([wait,first,final]);
    assert.equal(media.plays,2);
    assert.equal(media.paused,false);
    media.start=Promise.reject(new Error('blocked'));
    await assert.rejects(audio.play(),/blocked/);
});

test('reads peaks of a long PCM track without decoding it whole',async()=>{
    const {pcmPeaks,peaks}=await import('../web/transport.js');
    const rate=8000,seconds=400,samples=rate*seconds,body=Buffer.alloc(samples*2);
    // Silence, then a loud second half, with one spike at a known place.
    for(let i=samples/2;i<samples;i++)body.writeInt16LE(i%2?16384:-16384,i*2);
    body.writeInt16LE(-32768,(samples/4)*2);
    const head=Buffer.alloc(44);
    head.write('RIFF',0);head.writeUInt32LE(36+body.length,4);head.write('WAVEfmt ',8);
    head.writeUInt32LE(16,16);head.writeUInt16LE(1,20);head.writeUInt16LE(1,22);head.writeUInt32LE(rate,24);
    head.writeUInt32LE(rate*2,28);head.writeUInt16LE(2,32);head.writeUInt16LE(16,34);head.write('data',36);
    head.writeUInt32LE(body.length,40);
    const uri='data:audio/wav;base64,'+Buffer.concat([head,body]).toString('base64');
    const values=await pcmPeaks(uri);
    assert.equal(values.length,1024);
    assert.equal(values[100],0);
    assert.equal(values[256],1);
    assert.equal(values[900],0.5);
    // The public entry point no longer gives up on long WAV tracks.
    assert.deepEqual(await peaks(uri),values);
    assert.equal(await pcmPeaks('data:audio/wav;base64,'+Buffer.from('not a wave file at all').toString('base64')),undefined);
    const stereo=Buffer.from(head);stereo.writeUInt16LE(2,22);stereo.writeUInt16LE(4,32);
    const two=await pcmPeaks('data:audio/wav;base64,'+Buffer.concat([stereo,body]).toString('base64'));
    assert.equal(two[900],0.5);
});
