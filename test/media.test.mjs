import assert from 'node:assert/strict';
import test from 'node:test';
import {linkSync,mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {crc32} from 'node:zlib';
import {openMedia} from '../src/media.mjs';
import {audioType,pngSize,waveInfo} from '../src/media-integrity.mjs';

const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const wav = process.env.DASH_REVIEW_TEST_WAV;
const mp3 = process.env.DASH_REVIEW_TEST_MP3;

function temp(t) {
    const dir=mkdtempSync(join(tmpdir(),'dash-review-media-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    return dir;
}

test('PNG requires complete chunks, valid CRC, dimensions, compressed stream and an exact end',()=>{
    assert.deepEqual(pngSize(pixel,'frame'),{width:1,height:1});
    const change=(pos,chunk)=>{
        const bad=Buffer.from(pixel);
        bad[pos]^=1;
        if (chunk) {
            const end=chunk+8+bad.readUInt32BE(chunk);
            bad.writeUInt32BE(crc32(bad.subarray(chunk+4,end)),end);
        }
        return bad;
    };
    assert.deepEqual(pngSize(change(28,8),'interlaced'),{width:1,height:1});
    for (const invalid of [
        pixel.subarray(0,33),pixel.subarray(0,-12),pixel.subarray(0,-1),Buffer.concat([pixel,pixel]),
        change(42),change(43,33),change(16,8),change(18,8),change(25,8),change(26,8)
    ]) assert.throws(()=>pngSize(invalid,'frame'),/PNG/);
});

test('attachment paths are confined, regular and not linked, including directory components',t=>{
    const dir=temp(t);
    const frames=(name,root=dir)=>openMedia(root).frames([{at:0,image:name}],'step');
    const nested=join(dir,'nested');
    mkdirSync(nested);
    writeFileSync(join(nested,'pixel.png'),pixel);
    assert.equal(frames('nested/pixel.png').width,1);
    const start={at:0,image:'nested/pixel.png'};
    for (const later of [{at:0},{at:1},{at:0.4,x:3,y:0},{at:0.1,x:0.3}]) {
        assert.throws(()=>openMedia(dir).frames([start,{...start,...later}],'step'),/кадры/);
    }
    const link=join(dir,'linked');
    symlinkSync(nested,link);
    symlinkSync(join(nested,'pixel.png'),join(dir,'symlink.png'));
    for (const path of ['../pixel.png','/pixel.png','nested/./pixel.png','nested\\pixel.png','linked/pixel.png','symlink.png']) {
        assert.throws(()=>frames(path),/путь|ссылок/);
    }
    assert.throws(()=>frames('pixel.png',link),/путь|ссылок/);
    linkSync(join(nested,'pixel.png'),join(dir,'hardlink.png'));
    assert.throws(()=>frames('hardlink.png'),/ссылок/);
});

test('audio headers alone, inconsistent duration and missing chapter boundaries are rejected',t=>{
    for (const header of ['RIFF','RIFFxxxxWAVE','ID3','ID3\x04\0\0\0\0\0\0','\xff\xfb\x54\x00']) {
        assert.throws(()=>audioType(Buffer.from(header,'latin1'),[1],'track'),/PCM|MP3/);
    }
    const dir=temp(t);
    for (const ends of [[1,1],[NaN,1],[Infinity,2],[0,1],[1,901],[1]]) {
        assert.throws(()=>openMedia(dir).tracks([{label:'Voice',brief:{file:'absent.wav',ends}}],
            {brief:[{},{}]}),/возрастающие/);
    }
});

test('real WAV must have consistent RIFF, samples and chapter timing',
    {skip:!wav && 'Set DASH_REVIEW_TEST_WAV to a short PCM16 WAV'},()=>{
    const bytes=readFileSync(wav);
    const {rate,samples}=waveInfo(bytes,'clip',true);
    const duration=samples/rate;
    assert.equal(audioType(bytes,[duration],'clip'),'audio/wav');
    assert.throws(()=>audioType(bytes,[duration+1],'clip'),/длительность/);
    assert.throws(()=>audioType(bytes,[duration,duration+0.1],'clip'),/длительность/);
    assert.throws(()=>waveInfo(bytes.subarray(0,-1),'clip'),/PCM/);
    const damaged=Buffer.from(bytes);
    damaged[32]^=1;
    assert.throws(()=>waveInfo(damaged,'clip'),/PCM/);
    damaged[32]^=1;
    damaged.writeUInt32LE(bytes.length-9,4);
    assert.throws(()=>waveInfo(damaged.subarray(0,-1),'clip'),/PCM/);
});

test('real MP3 must have complete Layer III frames consistent with frame index and timing',
    {skip:!mp3 && 'Set DASH_REVIEW_TEST_MP3 to a short MP3'},()=>{
    const bytes=readFileSync(mp3);
    // No external decoder is needed to exercise validation. The exact duration
    // is supplied by the caller when checking a known recording.
    const seconds=Number(process.env.DASH_REVIEW_TEST_MP3_SECONDS);
    if (seconds>0) {
        assert.equal(audioType(bytes,[seconds],'clip'),'audio/mpeg');
        assert.throws(()=>audioType(bytes,[seconds+1],'clip'),/длительность/);
    } else assert.throws(()=>audioType(bytes,[1000],'clip'),/длительность/);
    assert.throws(()=>audioType(bytes.subarray(0,-1),[1],'clip'),/MP3/);
    assert.throws(()=>audioType(bytes.subarray(0,20),[1],'clip'),/MP3/);
});
