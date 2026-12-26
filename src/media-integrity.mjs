import {createHash} from 'node:crypto';
import {crc32,inflateSync} from 'node:zlib';

export function trackFingerprint(label,phase,texts,ends,bytes) {
    const fields = JSON.stringify(['Dash Review track v1',label,phase,texts,ends]);
    return createHash('sha256').update(fields).update(bytes).digest('hex');
}

export function waveInfo(bytes,where,clip=false) {
    const check = ok => {
        if (!ok) throw Error(where + ' · нужен целый RIFF WAV PCM' + (clip ? ' 16 бит' : '') + ', моно или стерео');
    };
    const tag = pos => bytes.toString('latin1',pos,pos+4);
    check(bytes.length>=44 && tag(0)==='RIFF' && tag(8)==='WAVE' && bytes.readUInt32LE(4)===bytes.length-8);
    let format,data;
    for (let pos=12; pos<bytes.length;) {
        check(pos+8 <= bytes.length);
        const size = bytes.readUInt32LE(pos+4), next = pos+8+size+(size&1);
        check(next<=bytes.length);
        const chunk = bytes.subarray(pos+8,pos+8+size);
        if (tag(pos)==='fmt ') {
            check(!format && (size===16 || (size===18 && chunk.readUInt16LE(16)===0)));
            format = Buffer.from(chunk.subarray(0,16));
        } else if (tag(pos)==='data') {
            check(format && !data && size);
            data = chunk;
        }
        pos = next;
    }
    check(format && data && format.readUInt16LE(0)===1);
    const bits = format.readUInt16LE(14);
    check(clip ? bits===16 : [8,16,24,32].includes(bits));
    const channels = format.readUInt16LE(2), rate = format.readUInt32LE(4), stride = channels*bits/8;
    check((channels===1 || channels===2) && rate>=8000 && rate<=192000 &&
        format.readUInt32LE(8)===rate*stride && format.readUInt16LE(12)===stride && data.length%stride===0);
    return {format,rate,samples:data.length/stride,data};
}

const mpeg1 = [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320];
const mpeg2 = [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160];

// Walk Layer III frames instead of inferring duration from bitrate or trusting an ID3 tag.
function mp3Duration(bytes,where) {
    const check = ok => { if (!ok) throw Error(where+' · повреждённый или неподдерживаемый MP3'); };
    const tag = (pos,n=3) => bytes.toString('latin1',pos,pos+n);
    let pos=0, end=bytes.length;
    if (tag(0)==='ID3') {
        check(end>=10 && [2,3,4].includes(bytes[3]) && bytes[4]!==255);
        for (const b of bytes.subarray(6,10)) {
            check(b<128);
            pos = pos*128+b;
        }
        pos += 10;
        if (bytes[3]===4 && (bytes[5]&16)) {
            check(tag(pos)==='3DI');
            pos += 10;
        }
    }
    if (end>=128 && tag(end-128)==='TAG') end -= 128;
    const start = pos;
    let frames=0, rate, samples, count, indexFrame=false;
    while (pos<end) {
        check(pos+4<=end && bytes[pos]===255 && (bytes[pos+1]&0xe6)===0xe2);
        const version = (bytes[pos+1]>>3)&3, high = version===3;
        const hz = [44100,48000,32000][(bytes[pos+2]>>2)&3]/[4,0,2,1][version];
        const kbps = (high ? mpeg1 : mpeg2)[bytes[pos+2]>>4];
        check(version!==1 && hz && kbps && (!rate || rate===hz));
        rate = hz;
        samples = high ? 1152 : 576;
        const size = Math.floor(samples*125*kbps/rate)+((bytes[pos+2]>>1)&1);
        check(pos+size<=end);
        if (!frames) {
            const mono = bytes[pos+3]>>6===3;
            const offset = pos+4+(high ? mono?17:32 : mono?9:17);
            if (['Xing','Info'].includes(tag(offset,4))) {
                check(offset+8<=pos+size);
                indexFrame = true;
                const flags=bytes.readUInt32BE(offset+4);
                let at=offset+8;
                if (flags&1) {
                    check(at+4<=pos+size);
                    count=bytes.readUInt32BE(at);
                    at+=4;
                }
                if (flags&2) check(at+4<=pos+size && bytes.readUInt32BE(at)===end-start);
            }
        }
        pos+=size;
        frames++;
    }
    if (indexFrame) frames--;
    check(frames>0 && (count===undefined || count===frames));
    return frames*samples/rate;
}

export function audioType(bytes,ends,where) {
    const wav = bytes.toString('latin1',0,4)==='RIFF';
    let duration;
    if (wav) {
        const {rate,samples} = waveInfo(bytes,where);
        duration = samples/rate;
    } else duration = mp3Duration(bytes,where);
    const declared = ends.at(-1);
    if (duration>900 || Math.abs(duration-declared)>0.3 || (ends.length>1 && ends.at(-2)>=duration)) {
        throw Error(where+' · длительность записи не совпадает с границами глав или превышает 15 минут');
    }
    return wav ? 'audio/wav' : 'audio/mpeg';
}

const passes = [[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]];
const depths = new Map([[0,[1,2,4,8,16]],[2,[8,16]],[3,[1,2,4,8]],[4,[8,16]],[6,[8,16]]]);

export function pngSize(bytes,where) {
    const check = ok => { if (!ok) throw Error(where+' · повреждённый или неподдерживаемый PNG'); };
    check(bytes.toString('hex',0,8)==='89504e470d0a1a0a');
    let width,height,depth,color,interlaced,palette=false,closed=false,ended=false;
    const data = [];
    for (let pos=8,chunks=0; pos<bytes.length; chunks++) {
        check(chunks<65536 && pos+12<=bytes.length);
        const size=bytes.readUInt32BE(pos), next=pos+size+12;
        check(next<=bytes.length && crc32(bytes.subarray(pos+4,next-4))===bytes.readUInt32BE(next-4));
        const tag=bytes.toString('latin1',pos+4,pos+8);
        check(/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(tag) && (pos!==8 || tag==='IHDR'));
        const value=bytes.subarray(pos+8,next-4);
        if (data.length && tag!=='IDAT') closed=true;
        switch (tag) {
            case 'IHDR':
                check(pos===8 && size===13);
                width=value.readUInt32BE(0);
                height=value.readUInt32BE(4);
                depth=value[8];
                color=value[9];
                interlaced=value[12];
                check(width && height && width*height<=20000000 && depths.get(color)?.includes(depth) &&
                    !value[10] && !value[11] && interlaced<=1);
                break;
            case 'PLTE':
                check(!palette && !data.length && color!==0 && color!==4 && size && !(size%3) &&
                    size<=3*(color===3 ? 2**depth : 256));
                palette=true;
                break;
            case 'IDAT':
                check(!closed && (color!==3 || palette));
                data.push(value);
                break;
            case 'IEND':
                check(!size && data.length && next===bytes.length);
                ended=true;
                break;
            default:
                check(/^[a-z]/.test(tag) && !['acTL','fcTL','fdAT'].includes(tag));
        }
        pos=next;
    }
    check(ended);
    const bits = depth*[1,0,3,1,2,0,4][color];
    const scans = [];
    let length=0;
    for (const [x,y,dx,dy] of interlaced ? passes : [[0,0,1,1]]) {
        if (x>=width || y>=height) continue;
        const stride=1+Math.ceil(Math.ceil((width-x)/dx)*bits/8);
        const rows=Math.ceil((height-y)/dy);
        scans.push([rows,stride]);
        length+=rows*stride;
    }
    // The validated dimensions bound decompression. Never inflate arbitrary metadata.
    const stream = Buffer.concat(data);
    let image;
    try { image=inflateSync(stream,{maxOutputLength:length,info:true}); }
    catch { throw Error(where+' · повреждённый поток PNG'); }
    check(image.buffer.length===length && image.engine.bytesWritten===stream.length);
    let offset=0;
    for (const [rows,stride] of scans) {
        for (let i=0;i<rows;i++,offset+=stride) check(image.buffer[offset]<=4);
    }
    return {width,height};
}
