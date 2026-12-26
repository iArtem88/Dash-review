#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {resolve,basename,join} from 'node:path';
import {mkdirSync} from 'node:fs';
import {loadStory,publish,draft} from './build.mjs';
import {vosk} from './transcribe.mjs';
import {serve} from './server.mjs';
import {addSpeech} from './piper.mjs';
import {autoReview,readTaskMarkdown} from './auto.mjs';
import {summarizeChecks} from './evidence.mjs';
import {exportUsage,readUsage} from './usage.mjs';
import {dataRoot,hostPath,installedVoice,voiceHintDue} from './home.mjs';
import {language,t,takeLanguage} from './messages.mjs';

const library=join(dataRoot(),'library');
// The command syntax is the same in every language. The prose around it comes from the catalogue.
const help=()=>{
    const setup=[['setup claude|codex [--project PATH] [--print]','cli.helpAgent'],['setup voice [--lang en|ru|uk] [--print]','cli.helpVoice'],
        ['setup docker [--build] [--no-voice] [--off]','cli.helpDocker'],['doctor','cli.helpDoctor'],['mcp','cli.helpMcp']];
    return `Dash Review · ${t('cli.helpTitle')}

  dash-review draft --repo PATH --file FILE [--file FILE] [--base HEAD~1] [--head HEAD|--worktree] [--title TITLE]
  dash-review auto [--repo PATH] [--file FILE] [--base REF] [--head REF|--worktree] [--markdown FILE] [--task ID] [--title TITLE]
                 [--phase brief|result|both] [--name NAME] [--dir DIR] [--replace] [--json] [--usage COUNTS.json] [--piper PROFILE.json --media DIR]
  dash-review usage EXPORT --turn N | --session
  dash-review junit REPORT.xml --revision HASH --observed-at ISO [--run ID]
  dash-review validate STORY.json --repo PATH [--worktree] [--media DIR] [--evidence REPORT.json] [--usage COUNTS.json]
  dash-review build STORY.json --repo PATH [--worktree] [--media DIR] [--piper PROFILE.json] [--evidence REPORT.json] [--usage COUNTS.json] [--dir DIR] [--name NAME] [--replace]
  dash-review serve [--dir DIR] [--port PORT] [--vosk DIR]
  dash-review demo [--no-open] [--no-voice]

${t('cli.helpNotes')}

${setup.map(([usage,key])=>('  dash-review '+usage).padEnd(62)+t(key)).join('\n')}
${t('cli.helpAfter')}`;
};
process.umask(0o077);
const clean=text=>String(text).replace(/[\x00-\x09\x0b-\x1f\x7f]/g,'');
async function run(args) {
    takeLanguage(args);
    const command=args.shift();
    if(!command){console.log(t('cli.welcome'));return}
    if(['-h','--help','help'].includes(command)){console.log(help());return}
    const {wantsDocker,runInDocker}=await import('./docker.mjs');
    if(wantsDocker(command)){
        // The container cannot open a browser: the launcher does it with the path the engine printed.
        const opens=command==='demo'?!args.includes('--no-open'):args.includes('--open');
        const printed=await runInDocker(command,args,{capture:opens});
        if(opens&&process.exitCode===0)(await import('./demo.mjs')).openInBrowser(printed.trim().split('\n').at(-1));
        return;
    }
    if(command==='demo'){
        const {values}=parseArgs({args,options:{'no-open':{type:'boolean'},'no-voice':{type:'boolean'},dir:{type:'string'}}});
        const {buildDemo,openInBrowser}=await import('./demo.mjs');
        const lang=language(),voice=values['no-voice']?null:installedVoice(lang);
        const path=hostPath(await buildDemo({dir:resolve(values.dir??library),lang,
            speech:voice&&(data=>addSpeech(data,voice.profile,voice.media))}));
        console.log(path);
        const opened=!values['no-open']&&openInBrowser(path);
        console.error(t(opened?'cli.demoOpened':'cli.demoBuilt')+'\n'+t('cli.next'));
        if(!values['no-voice']&&!voice)console.error(t('cli.voiceMissing',{lang}));
        return;
    }
    if(command==='mcp'){
        if(args.length)throw Error(help());
        await (await import('./bridge.mjs')).main();
        return;
    }
    if(command==='doctor'){
        if(args.length)throw Error(help());
        const {ok,lines}=await (await import('./setup.mjs')).doctor();
        console.log(lines.join('\n'));
        if(!ok)process.exitCode=1;
        return;
    }
    if(command==='setup'){
        const {values,positionals}=parseArgs({args,allowPositionals:true,
            options:{print:{type:'boolean'},force:{type:'boolean'},project:{type:'string'},'no-voice':{type:'boolean'},off:{type:'boolean'},build:{type:'boolean'}}});
        if(positionals.length!==1)throw Error(t('cli.setupTarget'));
        // With the engine in a container the voice is installed there: its files land in the mounted data directory.
        if(positionals[0]==='voice'&&!values.print&&wantsDocker('auto')){await runInDocker('setup',['voice']);return}
        await (await import('./setup.mjs')).setup(positionals[0],values);
        return;
    }
    const flags={draft:['repo','base','head','title','file'],validate:['repo','media','evidence'],
        junit:['revision','observed-at','run'],
        usage:['turn','session'],
        auto:['repo','piper','media','base','head','title','file','markdown','phase','dir','name','task','json','replace'],
        build:['repo','piper','media','evidence','dir','name','replace'],serve:['dir','port','vosk']};
    if(!Object.hasOwn(flags,command))throw Error(help());
    if(['draft','auto','build','validate'].includes(command))flags[command].push('worktree','allow-secret-like');
    if(['auto','build','validate'].includes(command))flags[command].push('usage');
    if(['auto','build'].includes(command))flags[command].push('no-voice','open');
    const options=Object.fromEntries(flags[command].map(k=>[k,{type:['replace','json','worktree','session','no-voice','open'].includes(k)?'boolean':'string',multiple:k==='file'||k==='allow-secret-like'}]));
    const {values:v,positionals}=parseArgs({args,options,allowPositionals:true});
    const needsInput=['build','validate','junit','usage'].includes(command);
    if(positionals.length!==Number(needsInput)) throw Error(help());
    const dir=resolve(v.dir??library);
    if(command==='usage'){
        console.log(JSON.stringify(exportUsage(positionals[0],{session:v.session,turn:v.turn===undefined?undefined:Number(v.turn)})));
        return;
    }
    if(command==='junit'){
        if(!v.revision||!v['observed-at'])throw Error(t('cli.junitArgs'));
        const {importJUnit}=await import('./junit.mjs');
        console.log(JSON.stringify(importJUnit({path:positionals[0],revision:v.revision,observedAt:v['observed-at'],run:v.run})));
        return;
    }
    if(command==='serve'){
        mkdirSync(dir,{recursive:true,mode:0o700});
        const contained=process.env.DASH_REVIEW_CONTAINER==='1';
        const {url}=await serve({dir,usual:true,port:Number(v.port??process.env.DASH_REVIEW_PORT??0),host:contained?'0.0.0.0':undefined,
            transcribe:v.vosk?vosk(v.vosk):undefined});
        console.log(url+'library');
        return;
    }
    // Like Git itself: without --repo the project is the current directory.
    v.repo??='.';
    if(v.worktree && v.head!==undefined)throw Error(t('cli.worktreeOrHead'));
    if (v.piper!==undefined && (!v.piper || !v.media || v.json))
        throw Error(t('cli.piperArgs'));
    if (command==='auto' && v.media!==undefined && !v.piper)
        throw Error(t('cli.autoMedia'));
    // The voice installed by `setup voice` for the language of the walkthrough is used unless a profile, ready tracks
    // or --no-voice say otherwise. A voice of another language is never used: the operator gets the command instead.
    const narrate=v.piper===undefined && !v['no-voice'] && !v.json;
    const allowSecretLike=v['allow-secret-like'];
    if(allowSecretLike)console.error('Dash Review · '+t('cli.checkOff',{count:allowSecretLike.length}));
    const output=async data=>{
        const spoken=Object.values(data.voices).some(voice=>voice.brief?.audio||voice.result?.audio);
        const installed=narrate&&!spoken?installedVoice(data.lang):null;
        if(narrate&&!spoken&&!installed&&voiceHintDue(data.lang))console.error('Dash Review · '+t('cli.voiceMissing',{lang:data.lang}));
        const result=v.piper?await addSpeech(data,v.piper,v.media)
            :installed?await addSpeech(data,installed.profile,v.media??installed.media):data;
        const path=hostPath(await publish(result,{dir,name:v.name,replace:v.replace}));
        console.log(path);
        if(v.open)(await import('./demo.mjs')).openInBrowser(path);
    };
    if(command==='auto'){
        const {story,data,skipped}=autoReview({repo:v.repo,base:v.base,head:v.head,paths:v.file,title:v.title,
            task:v.task,phase:v.phase,worktree:v.worktree,usage:readUsage(v.usage),markdown:v.markdown?readTaskMarkdown(v.markdown):undefined},
            {allowSecretLike});
        for(const {path,reason} of skipped)console.error(clean('Dash Review · '+t('cli.skipped',{path,reason})));
        if(v.json){console.log(JSON.stringify(story,null,2));return}
        await output(data);
        return;
    }
    if(command==='draft'){
        const input=draft({repo:v.repo,base:v.base??(v.worktree?'HEAD':'HEAD~1'),head:v.head??'HEAD',worktree:v.worktree,
            paths:v.file,title:v.title??t('story.defaultTitle'),project:basename(resolve(v.repo)),allowSecretLike});
        console.log(JSON.stringify(input,null,2));
        return;
    }
    const data=loadStory({input:positionals[0],repo:v.repo,media:v.media,worktree:v.worktree,evidence:v.evidence,usage:readUsage(v.usage),allowSecretLike});
    if(command==='validate'){
        console.log(JSON.stringify({base:data.base,head:data.head,brief:data.steps.brief.length,
            result:data.steps.result.length,files:Object.keys(data.sources).length,...summarizeChecks(data.checks),
            outcome:data.outcome?.counts}));
        return;
    }
    await output(data);
}
try { await run(process.argv.slice(2)); }
catch(error) {
    console.error('Dash Review · '+clean(error.message));
    process.exitCode=1;
}
