import {test} from 'node:test';
import assert from 'node:assert/strict';
import {render,readSpec} from '../src/render.mjs';

const wav=seconds=>{
    const samples=Math.round(seconds*8000),body=Buffer.alloc(samples*2);
    for(let i=0;i<samples;i++)body.writeInt16LE(Math.round(12000*Math.sin(i/9)),i*2);
    const head=Buffer.alloc(44);
    head.write('RIFF',0);head.writeUInt32LE(36+body.length,4);head.write('WAVEfmt ',8);
    head.writeUInt32LE(16,16);head.writeUInt16LE(1,20);head.writeUInt16LE(1,22);head.writeUInt32LE(8000,24);
    head.writeUInt32LE(16000,28);head.writeUInt16LE(2,32);head.writeUInt16LE(16,34);head.write('data',36);
    head.writeUInt32LE(body.length,40);
    return Buffer.concat([head,body]);
};
const story=audio=>({id:'a'.repeat(64),project:'P',title:'T',task:'',steps:{brief:[],result:[{title:'One',text:'Text'}]},
    voices:{v0:{label:'Voice',result:{ends:[30],audio}}},screens:{shot:audio},note:'data:text/plain;base64,QUJD'});

test('keeps media encoded once and restores the same data',async()=>{
    const bytes=wav(30),audio='data:audio/wav;base64,'+bytes.toString('base64');
    const data=story(audio);
    const html=await render(data);
    assert.deepEqual(readSpec(html),data);
    // The same recording used twice is stored once, small strings stay inline.
    assert.equal(html.match(/<script class="media"/g).length,1);
    const plain=await render({...data,voices:{},screens:{}});
    assert.ok(html.length-plain.length<bytes.length*1.36,'media must not be base64-encoded twice');
    const spec=/<script id="data" type="application\/octet-stream">([^<]*)</.exec(html)[1];
    assert.ok(spec.length<20000);
    assert.doesNotMatch(Buffer.from(spec,'base64').toString(),/UklGR/);
});

test('does not treat author text as a media reference',async()=>{
    const data={...story(undefined),voices:{},screens:{},steps:{brief:[],result:[{title:'{"$media":0}',text:'data:audio/wav;base64,'+'A'.repeat(10)}]}};
    assert.deepEqual(readSpec(await render(data)),JSON.parse(JSON.stringify(data)));
});
