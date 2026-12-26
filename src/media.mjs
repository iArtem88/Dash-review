import {join,normalize} from 'node:path';
import {createHash} from 'node:crypto';
import {readInput} from './input.mjs';
import {audioType, pngSize, trackFingerprint} from './media-integrity.mjs';
import {language,t} from './messages.mjs';

export function openMedia(dir,existingScreens={}) {
    const screens = {}, images = new Map();
    const fingerprints = [];
    let remaining = 64 * 1024 * 1024;
    for (const image of Object.values(existingScreens)) {
        remaining -= Buffer.byteLength(image.slice(image.indexOf(',')+1),'base64');
    }
    function read(name, where) {
        if (!dir) throw Error(t('media.needDir',{where}));
        if (name !== normalize(name) || /[\\:\p{Cc}]/u.test(name) || name.split('/').some(p => p.startsWith('.') || !p)) {
            throw Error(t('media.badPath',{where}));
        }
        try {
            return account(readInput(join(dir,name),remaining,where),where);
        } catch (error) {
            if (error.code) throw Error(t('media.unreadable',{where}));
            throw error;
        }
    }
    function account(bytes,where) {
        if (bytes.length>remaining) throw Error(t('media.tooLarge',{where}));
        remaining -= bytes.length;
        fingerprints.push(createHash('sha256').update(bytes).digest('hex'));
        return bytes;
    }
    function frames(items, where) {
        let width, height, last = -1;
        const frames = items.map(({at,image,x,y},i) => {
            const point = x!==undefined || y!==undefined;
            if (!Number.isFinite(at) || (!i && at !== 0) || at <= last || at>=1 ||
                (point && [x,y].some(v=>!Number.isFinite(v) || v<0 || v>1))) {
                throw Error(t('media.frames',{where}));
            }
            last = at;
            if (!images.has(image)) {
                const bytes = read(image,where);
                const key = 's' + images.size;
                images.set(image,{key,...pngSize(bytes,where)});
                screens[key] = 'data:image/png;base64,' + bytes.toString('base64');
            }
            const frame = images.get(image);
            width ??= frame.width;
            height ??= frame.height;
            if (width !== frame.width || height !== frame.height) {
                throw Error(t('media.frameSize',{where}));
            }
            return [at,frame.key,x,y];
        });
        return {screen:true,frames,width,height};
    }
    // `lang` is the language of the walkthrough: it names the silent track.
    function tracks(voices,steps,recordings,lang=language()) {
        const result = {};
        for (const [i,voice] of (voices?.length ? voices : [null]).entries()) {
            const item = {label:voice?.label || t('media.subtitles',{},lang),credit:voice?.credit};
            for (const [phase,chapters] of Object.entries(steps)) {
                if (!chapters.length) {
                    if (voice?.[phase]) throw Error(t('media.trackNoChapters',{phase}));
                    continue;
                }
                let elapsed = 0;
                if (!voice) {
                    item[phase] = {ends:chapters.map(ch => elapsed += ch.seconds)};
                    if (elapsed > 900) throw Error(t('media.phaseTooLong'));
                    continue;
                }
                const track = voice[phase];
                const where = 'voices[' + (i+1) + '].' + phase;
                if (!track || track.ends.length !== chapters.length ||
                    track.ends.some((v,j,a) => !Number.isFinite(v) || v>900 || v <= (a[j-1] ?? 0))) {
                    throw Error(t('media.ends',{where}));
                }
                const buf = recordings?.has(track.file) ? account(recordings.get(track.file),where) : read(track.file,where);
                const mime = audioType(buf,track.ends,where);
                if (track.fingerprint!==undefined) {
                    const texts = chapters.map(ch=>ch.caption ?? ch.text);
                    if (track.fingerprint!==trackFingerprint(voice.label,phase,texts,track.ends,buf)) {
                        throw Error(t('media.changed',{where}));
                    }
                }
                item[phase] = {ends:track.ends,audio:'data:'+mime+';base64,'+buf.toString('base64')};
            }
            result['v'+i] = item;
        }
        return result;
    }
    return {screens,frames,tracks,fingerprints};
}
