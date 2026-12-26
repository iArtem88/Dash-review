#!/usr/bin/env node
import {randomUUID} from 'node:crypto';
import {readPiper,synthesize} from './piper.mjs';
import {prepare,mix,directory} from './clips.mjs';
import {linkSync,lstatSync,readFileSync,realpathSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {openMedia} from './media.mjs';
import {readInput} from './input.mjs';
import {bindChecks,readEvidence} from './evidence.mjs';
import {parseStory} from './story.mjs';
import {language,t,takeLanguage} from './messages.mjs';

const help = () => `Dash Review · ${t('narrate.title')}
  node src/narrate.mjs plan STORY.json (--voice LABEL | --piper PROFILE.json) --media DIR [--evidence REPORT.json]
  node src/narrate.mjs assemble STORY.json (--voice LABEL | --piper PROFILE.json) --media DIR --out NEW.json [--evidence REPORT.json] [--only-voice] [--replace]`;
const stat = path => lstatSync(path,{throwIfNoEntry:false});

function publish(path,bytes,replace=false) {
    const info = stat(path);
    if (info) {
        if (!info.isFile() || info.nlink !== 1) throw Error(t('narrate.badFile',{name:basename(path)}));
        if (info.size === bytes.length && readFileSync(path).equals(bytes)) return;
        if (!replace) throw Error(t('narrate.exists',{name:basename(path)}));
    }
    const tmp = join(dirname(path),'.'+randomUUID()+'.tmp');
    try {
        writeFileSync(tmp,bytes,{flag:'wx',mode:0o600});
        if (replace) renameSync(tmp,path);
        else linkSync(tmp,path);
    } finally {
        if (stat(tmp)) unlinkSync(tmp);
    }
}

async function run([command,...args]) {
    if (!command || ['-h','--help','help'].includes(command)) return console.log(help());
    if (!['plan','assemble'].includes(command)) throw Error(help());
    const options = {piper:{type:'string'},voice:{type:'string'},media:{type:'string'},evidence:{type:'string'}};
    if (command==='assemble') Object.assign(options,{out:{type:'string'},replace:{type:'boolean'},'only-voice':{type:'boolean'}});
    const {values:{voice:manual,piper,media,out,replace,evidence,'only-voice':only},positionals} = parseArgs({args,options,allowPositionals:true});
    if (positionals.length!==1 || Boolean(manual)===Boolean(piper) || !media || (command==='assemble' && !out)) throw Error(help());
    const profile = piper ? readPiper(piper) : undefined;
    const voice = profile?.label ?? manual;
    const [input] = positionals;
    const story = parseStory(readInput(input,512*1024,t('label.story')));
    const spokenChecks=story.result?.some(c=>c.check);
    if(spokenChecks && !/^(?:[a-f0-9]{40}|[a-f0-9]{64}|worktree-[a-f0-9]{64})$/.test(story.head))
        throw Error(t('narrate.pinHead'));
    // A spoken check sentence is recorded in one language: keep it in the story for later builds.
    if(spokenChecks)story.lang??=language();
    const {script}=bindChecks(story,story.head,spokenChecks?readEvidence(evidence):undefined);
    const voices = story.voices ??= [];
    const matches = voices.filter(v=>v.label===voice);
    if (matches.length>1) throw Error(t('narrate.ambiguousVoice'));
    const target = {label:voice,credit:profile?undefined:matches[0]?.credit};
    if (only) voices.splice(0,voices.length,target);
    else if (matches.length) voices[voices.indexOf(matches[0])] = target;
    else voices.push(target);
    parseStory(Buffer.from(JSON.stringify(story)));

    const dir = directory(media);
    if (command==='plan') {
        const {missing}=prepare(script,voice,dir,profile);
        return console.log(JSON.stringify({voice,clips:missing}));
    }
    const dest = resolve(out);
    const protectedPaths=[input,evidence,piper,profile && profile.request.model+'.json'].filter(Boolean);
    if (!dest.endsWith('.json') || protectedPaths.some(path=>dest===resolve(path)))
        throw Error(t('narrate.out'));
    if (spokenChecks && voices.some(v=>v!==target && !v.result?.fingerprint))
        throw Error(t('narrate.otherVoices'));
    directory(dirname(dest));
    const audio = profile ? await synthesize(script,profile,dir) : prepare(script,voice,dir);
    const {recordings,tracks} = mix(audio);
    Object.assign(target,tracks);
    const json = Buffer.from(JSON.stringify(story)+'\n');
    parseStory(json);
    const attachments = openMedia(dir);
    for (const phase of Object.keys(tracks)) {
        for (const chapter of story[phase]) {
            if (chapter.frames) attachments.frames(chapter.frames,phase);
        }
    }
    attachments.tracks(voices,{brief:script.brief??[],result:script.result??[]},recordings);
    for (const [file,bytes] of recordings) publish(join(dir,file),bytes);
    publish(dest,json,replace);
    console.log(dest);
}

process.umask(0o077);
try { await run(takeLanguage(process.argv.slice(2))); }
catch (error) {
    console.error('Dash Review · '+String(error.message).replace(/[\x00-\x09\x0b-\x1f\x7f]/g,''));
    process.exitCode = 1;
}
