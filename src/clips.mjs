import {createHash} from 'node:crypto';
import {readInput} from './input.mjs';
import {waveInfo,trackFingerprint} from './media-integrity.mjs';
import {dirname,join,resolve} from 'node:path';
import {lstatSync,mkdirSync,realpathSync} from 'node:fs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const limit = 64 * 1024 * 1024;

const stat=path=>lstatSync(path,{throwIfNoEntry:false});
export function directory(path) {
    const dir = resolve(path);
    let parent = dir;
    while (!stat(parent)) parent = dirname(parent);
    if (!stat(parent).isDirectory() || realpathSync(parent) !== parent) {
        throw Error('Укажите обычный каталог без символических ссылок');
    }
    mkdirSync(dir,{recursive:true,mode:0o700});
    return dir;
}

function readClip(dir,file) {
    let bytes;
    try { bytes=readInput(join(dir,file),limit,file); }
    catch (error) {
        if (error.code==='ENOENT') return;
        if (error.code) throw Error(file+' · не удалось прочитать запись');
        throw error;
    }
    const {format,rate,samples,data} = waveInfo(bytes,file,true);
    return {format,rate,samples,data:Buffer.from(data)};
}

export function prepare(story,voice,dir,provider) {
    const clips = new Map(), missing = [], phases = {};
    let format, remaining = limit;
    for (const phase of ['brief','result']) {
        if (!story[phase]) continue;
        remaining -= 44;
        let samples = 0;
        const ends = [], parts = [];
        for (const {text,check} of story[phase]) {
            const spoken=provider?.pronounce(text,Boolean(check));
            const key=provider ? [voice,text,provider.id,spoken] : [voice,text];
            const file='clip-' + sha256(JSON.stringify(key)) + '.wav';
            if (!clips.has(file)) {
                const clip = readClip(dir,file);
                if (!clip) missing.push(provider ? {file,text,spoken} : {file,text});
                else {
                    if (provider && (clip.rate!==provider.rate || clip.format.readUInt16LE(2)!==1))
                        throw Error(file + ' · кеш Piper не соответствует профилю');
                    format ??= clip.format;
                    if (!format.equals(clip.format)) throw Error(file + ' · частота и число каналов всех записей должны совпадать');
                }
                clips.set(file,clip);
            }
            const clip = clips.get(file);
            if (!clip) continue;
            samples += clip.samples;
            if (samples > 900*clip.rate) throw Error(phase + ' · длительность этапа превышает 15 минут');
            remaining -= clip.data.length;
            if (remaining < 0) throw Error('Дорожки превышают 64 МиБ');
            ends.push(samples/clip.rate);
            parts.push(clip.data);
        }
        phases[phase] = {ends,parts,texts:story[phase].map(ch=>ch.text)};
    }
    return {missing,format,phases,voice};
}

function concatenate(format,parts) {
    const size = parts.reduce((sum,part)=>sum+part.length,0);
    const header = Buffer.alloc(44);
    header.write('RIFF');
    header.writeUInt32LE(36+size,4);
    header.write('WAVEfmt ',8);
    header.writeUInt32LE(16,16);
    format.copy(header,20);
    header.write('data',36);
    header.writeUInt32LE(size,40);
    return Buffer.concat([header,...parts]);
}

export function mix({missing,format,phases,voice}) {
    if (missing.length) throw Error('Нет записей · ' + missing.length + '. Получите список командой plan');
    const recordings = new Map(), tracks = {};
    for (const [phase,{parts,ends,texts}] of Object.entries(phases)) {
        const bytes = concatenate(format,parts);
        const file = phase + '-' + sha256(bytes) + '.wav';
        recordings.set(file,bytes);
        tracks[phase] = {file,ends,fingerprint:trackFingerprint(voice,phase,texts,ends,bytes)};
    }
    return {recordings,tracks};
}
