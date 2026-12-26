import {execFile} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {closeSync,openSync,linkSync,lstatSync,realpathSync,unlinkSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readInput,parseJson} from './input.mjs';
import {checkSecrets} from './git.mjs';
import {directory,prepare,mix} from './clips.mjs';
import {waveInfo} from './media-integrity.mjs';
import {openMedia} from './media.mjs';

const driver=fileURLToPath(new URL('./tts.py',import.meta.url));
const version='1.9.2';
const limit=64*1024*1024;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const object=value=>value!==null && typeof value==='object' && !Array.isArray(value);
const label=value=>typeof value==='string' && value.trim() && value.length<=150 && !/[\p{Cc}\p{Cf}]/u.test(value);

function pronunciation(dictionary) {
    if (!object(dictionary)||Object.keys(dictionary).length>256 ||
        Object.entries(dictionary).some(([key,value])=>!/^[\p{L}\p{N}_]{1,60}$/u.test(key)||!label(value)))
        throw Error('Проверьте словарь произношения Piper');
    return (text,check=false)=>{
        const pronounced=check ? text : text.replace(/[\p{L}\p{N}_]+/gu,word=>Object.hasOwn(dictionary,word)?dictionary[word]:word);
        const line=pronounced.replace(/\s+/gu,' ').trim();
        if (!line||line.length>4000||line.includes('[[')||/[\p{Cc}\p{Cf}]/u.test(line))
            throw Error('Для Piper нужна обычная реплика без фонемных команд до 4000 символов');
        return line;
    };
}

// Only the operator can choose this file. It names trusted executable Python libraries.
export function readPiper(path) {
    const profile=parseJson(readInput(path,64*1024,'Профиль Piper'),{onText:checkSecrets});
    if (!object(profile)||Object.keys(profile).some(k=>!['label','libs','model','dictionary'].includes(k))
        ||!label(profile.label)||typeof profile.libs!=='string'||typeof profile.model!=='string'||!profile.model.endsWith('.onnx'))
        throw Error('Проверьте label, libs и model в профиле Piper');
    const base=dirname(resolve(path));
    const model=resolve(base,profile.model),libs=resolve(base,profile.libs);
    if (realpathSync(libs)!==libs||!lstatSync(libs).isDirectory())
        throw Error('Для libs требуется доверенный каталог без ссылок');
    const config=readInput(model+'.json',1024*1024,'Конфигурация Piper');
    const info=parseJson(config,{checkText:false});
    if(info?.phoneme_type!=='espeak'||info.num_speakers!==1||!Number.isInteger(info.audio?.sample_rate)
        ||info.audio.sample_rate<8000||info.audio.sample_rate>48000)
        throw Error('Поддерживается одноголосая модель Piper с espeak и частотой 8–48 кГц');
    const weights=sha(readInput(model,256*1024*1024,'Модель Piper'));
    const request={version,model,libs,weights,config:sha(config)};
    const id=sha(JSON.stringify(['piper-pcm16-300ms-v1',version,weights,request.config]));
    return {label:profile.label,id,request,rate:info.audio.sample_rate,pronounce:pronunciation(profile.dictionary??{})};
}

function render(request,lines,signal) {
    if (lines.reduce((n,s)=>n+s.length,0)>32000) throw Error('Для одного запуска Piper допустимо до 32 000 символов');
    const errors={2:'Модель Piper изменилась',3:'Проверьте установку piper-tts '+version+' и зависимости',
        4:'Слишком большой объём звука Piper',5:'Пустая реплика Piper'};
    return new Promise((accept,reject)=>{
        const child=execFile('/usr/bin/python3',['-I','-B','-S',driver],{
            cwd:'/',env:{LANG:'C.UTF-8',OPENBLAS_NUM_THREADS:'1',MALLOC_ARENA_MAX:'2'},encoding:'buffer',
            timeout:120000,killSignal:'SIGKILL',maxBuffer:limit+4096,signal
        },(error,bytes)=>{
            if (!error) return accept(bytes);
            reject(Error(signal?.aborted?'Синтез отменён':errors[error.code]??'Не удалось выполнить локальный синтез Piper за 120 секунд'));
        });
        child.stdin.on('error',()=>{}); // A failed child may exit before reading the full request.
        child.stdin.end(JSON.stringify({...request,lines}));
    });
}

function cache(dir,file,bytes) {
    const dest=join(dir,file),temp=join(dir,'.'+randomUUID()+'.tmp');
    const fd=openSync(temp,'wx',0o600);
    try {
        try { writeFileSync(fd,bytes); }
        finally { closeSync(fd); }
        try { linkSync(temp,dest); }
        catch(error) {
            if (error.code!=='EEXIST') throw error;
            // A concurrent builder may have populated this key. prepare() rechecks its bytes.
        }
    } finally { unlinkSync(temp); }
}

export async function synthesize(script,profile,dir,signal) {
    if (!dir) throw Error('Укажите отдельный каталог для записей Piper через --media');
    dir=directory(dir);
    const plan=prepare(script,profile.label,dir,profile);
    if (!plan.missing.length) return plan;
    const lines=plan.missing.map(clip=>clip.spoken);
    const output=await render(profile.request,lines,signal);
    signal?.throwIfAborted();
    let offset=0;
    const clips=plan.missing.map(({file})=>{
        if (offset+4>output.length) throw Error('Неполный ответ Piper');
        const size=output.readUInt32LE(offset);
        offset+=4;
        if (offset+size>output.length) throw Error('Неполная запись Piper');
        const bytes=output.subarray(offset,offset+size);
        offset+=size;
        const {rate,format}=waveInfo(bytes,file,true);
        if(rate!==profile.rate||format.readUInt16LE(2)!==1) throw Error('Неожиданный формат WAV от Piper');
        return {file,bytes};
    });
    if (offset!==output.length) throw Error('Лишние данные Piper');
    for (const {file,bytes} of clips) cache(dir,file,bytes);
    return prepare(script,profile.label,dir,profile);
}

// Read the final captions after evidence binding, without rereading a mutable Git worktree.
export async function addSpeech(data,path,dir,signal) {
    if (Object.values(data.voices).some(v=>v.brief?.audio||v.result?.audio))
        throw Error('В сценарии уже есть дорожки. Добавьте другой голос через assemble');
    const profile=readPiper(path);
    const script={};
    for (const [phase,steps] of Object.entries(data.steps)) {
        if (steps.length) script[phase]=steps.map(({caption,check})=>({text:caption,check}));
    }
    const {tracks,recordings}=mix(await synthesize(script,profile,dir,signal));
    const media=openMedia(dir,data.screens);
    const voices=media.tracks([{label:profile.label,...tracks}],data.steps,recordings);
    const id=sha(JSON.stringify([data.id,profile.label,media.fingerprints]));
    return {...data,voices,id};
}
