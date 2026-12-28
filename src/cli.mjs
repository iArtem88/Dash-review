#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {resolve,basename,join} from 'node:path';
import {existsSync,mkdirSync,readFileSync} from 'node:fs';
import {readStory,buildStory,publish,draft} from './build.mjs';
import {vosk} from './transcribe.mjs';
import {serve} from './server.mjs';
import {addSpeech} from './piper.mjs';
import {autoReview,phaseOf,projectName,readTaskMarkdown} from './auto.mjs';
import {completeStory,forgetTask,listTasks,taskMemory,tasksDir,wordNotes} from './tasks.mjs';
import {when} from './summary.mjs';
import {summarizeChecks} from './evidence.mjs';
import {exportUsage,readUsage} from './usage.mjs';
import {dataRoot,hostPath,installedVoice,voiceHintDue} from './home.mjs';
import {language,t,takeLanguage} from './messages.mjs';
import {readInput} from './input.mjs';

const library=join(dataRoot(),'library');
// The command syntax is the same in every language. The prose around it comes from the catalogue.
const help=()=>{
    const setup=[['setup claude|codex [--project PATH] [--print]','cli.helpAgent'],['setup voice [--lang en|ru|uk] [--print]','cli.helpVoice'],
        ['setup docker [--build] [--no-voice] [--off]','cli.helpDocker'],['doctor','cli.helpDoctor'],['mcp','cli.helpMcp'],
        ['task list','cli.helpTaskList'],['task forget --project NAME --task ID','cli.helpTaskForget']];
    return `Dash Review · ${t('cli.helpTitle')}

  dash-review draft --repo PATH --file FILE [--file FILE] [--base HEAD~1] [--head HEAD|--worktree] [--title TITLE]
  dash-review auto [--repo PATH] [--file FILE] [--files-from LIST|-] [--base REF] [--head REF|--worktree] [--markdown FILE] [--project NAME] [--task ID] [--title TITLE]
                 [--phase brief|result|both] [--name NAME] [--dir DIR] [--replace] [--json] [--usage COUNTS.json] [--piper PROFILE.json --media DIR] [--no-memory]
  dash-review usage EXPORT --turn N | --session
  dash-review junit REPORT.xml --revision HASH --observed-at ISO [--run ID]
  dash-review validate STORY.json --repo PATH [--worktree] [--media DIR] [--evidence REPORT.json] [--usage COUNTS.json] [--no-memory]
  dash-review build STORY.json --repo PATH [--worktree] [--media DIR] [--piper PROFILE.json] [--evidence REPORT.json] [--usage COUNTS.json] [--dir DIR] [--name NAME] [--replace] [--no-memory]
  dash-review serve [--dir DIR] [--port PORT] [--vosk DIR]
  dash-review demo [--no-open] [--no-voice]
  dash-review summary WALKTHROUGH.html

${t('cli.helpNotes')}

${setup.map(([usage,key])=>('  dash-review '+usage).padEnd(62)+t(key)).join('\n')}
${t('cli.helpAfter')}
${t('cli.helpMemory')}`;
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
    if(command==='summary'){
        // The summary of a built walkthrough as Markdown, for a merge request or a task comment. No code, no local paths.
        const {positionals}=parseArgs({args,allowPositionals:true,options:{}});
        if(positionals.length!==1)throw Error(help());
        const given=positionals[0],inLibrary=join(library,given.endsWith('.html')?given:given+'.html');
        const path=!existsSync(given)&&!/[\\/]/.test(given)&&existsSync(inLibrary)?inLibrary:given;
        const {readSpec}=await import('./render.mjs');
        const data=readSpec(readInput(path,192*1024*1024,t('label.walkthrough')).toString('utf8'));
        if(!data.outcome)throw Error(t('cli.noSummary'));
        const {summaryMarkdown,emptyDecisions}=await import('../web/decisions.js');
        const {translator}=await import('../web/i18n.js');
        console.log(summaryMarkdown(data,emptyDecisions(),translator(data.lang),{lang:data.lang}));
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
    if(command==='task'){
        // What the engine remembers about tasks. Only the operator can look at it or delete a record: there is no such tool.
        const {values,positionals}=parseArgs({args,allowPositionals:true,options:{project:{type:'string'},task:{type:'string'}}});
        const named=Boolean(values.project)&&Boolean(values.task);
        if(positionals.length!==1||!(positionals[0]==='list'?values.project===undefined&&values.task===undefined:positionals[0]==='forget'&&named))
            throw Error(t('cli.taskArgs'));
        if(positionals[0]==='forget'){
            if(!forgetTask(values.project,values.task))throw Error(t('tasks.unknown',values));
            console.log(clean(t('tasks.forgotten',values)));
            return;
        }
        const records=listTasks(),path=hostPath(tasksDir());
        console.log(t(records.length?'tasks.listHead':'tasks.listEmpty',{path}));
        for(const item of records)console.log(clean(item.unreadable?t('tasks.listUnreadable',{file:item.file}):[item.project,item.task,
            item.showings?t('tasks.shown',{count:item.showings,date:when(item.shownAt),criteria:item.criteria}):t('tasks.notShown'),
            ...(item.results?[t('tasks.results',{count:item.results,date:when(item.resultAt)})]:[])].join(' · ')));
        return;
    }
    const flags={draft:['repo','base','head','title','file','files-from'],validate:['repo','media','evidence'],
        junit:['revision','observed-at','run'],
        usage:['turn','session'],
        auto:['repo','piper','media','base','head','title','file','files-from','markdown','phase','dir','name','task','json','replace'],
        build:['repo','piper','media','evidence','dir','name','replace'],serve:['dir','port','vosk']};
    if(!Object.hasOwn(flags,command))throw Error(help());
    if(['draft','auto','build','validate'].includes(command))flags[command].push('worktree','allow-secret-like');
    if(['auto','build','validate'].includes(command))flags[command].push('usage','no-memory');
    if(command==='auto')flags.auto.push('project');
    if(['auto','build'].includes(command))flags[command].push('no-voice','open');
    const options=Object.fromEntries(flags[command].map(k=>[k,{type:['replace','json','worktree','session','no-voice','open','no-memory'].includes(k)?'boolean':'string',multiple:k==='file'||k==='allow-secret-like'}]));
    const {values:v,positionals}=parseArgs({args,options,allowPositionals:true});
    // A list of files from another command, one per line or NUL-separated: `git ls-files -m -o --exclude-standard | …`.
    // Every path still goes through the same filters as --file.
    if(v['files-from']!==undefined){
        const limit=1024*1024,label=t('label.fileList');
        const bytes=v['files-from']==='-'?readFileSync(0):readInput(v['files-from'],limit,label);
        if(bytes.length>limit)throw Error(t('cli.fileListTooLong'));
        const text=bytes.toString('utf8');
        const listed=text.split(text.includes('\0')?'\0':/\r?\n/).filter(Boolean);
        if(!listed.length)throw Error(t('cli.fileListEmpty'));
        v.file=[...v.file??[],...listed];
    }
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
    // The engine's memory of the task (tasks.mjs). A walkthrough that names a task is compared with the task shown
    // before and with the previous result, and is remembered once it is written. --no-memory is the operator's switch.
    const tell=memory=>{for(const note of wordNotes(memory.notes))console.error(clean('Dash Review · '+note))};
    const output=async(data,memory)=>{
        const spoken=Object.values(data.voices).some(voice=>voice.brief?.audio||voice.result?.audio);
        const installed=narrate&&!spoken?installedVoice(data.lang):null;
        if(narrate&&!spoken&&!installed&&voiceHintDue(data.lang))console.error('Dash Review · '+t('cli.voiceMissing',{lang:data.lang}));
        const result=v.piper?await addSpeech(data,v.piper,v.media)
            :installed?await addSpeech(data,installed.profile,v.media??installed.media):data;
        memory.settle(result);
        const path=hostPath(await publish(result,{dir,name:v.name,replace:v.replace}));
        memory.save();
        tell(memory);
        console.log(path);
        if(v.open)(await import('./demo.mjs')).openInBrowser(path);
    };
    if(command==='auto'){
        const markdown=v.markdown?readTaskMarkdown(v.markdown):undefined,phase=phaseOf({phase:v.phase,markdown}),usage=readUsage(v.usage);
        // The memory needs a task named by the caller: the one made up from the revisions names nothing.
        const memory=taskMemory({project:projectName(v.repo,v.project),task:v.task,off:v['no-memory']});
        const {story,data,skipped}=memory.build(phase==='result',brief=>autoReview({repo:v.repo,base:v.base,head:v.head,paths:v.file,
            title:v.title,project:v.project,task:v.task,phase,worktree:v.worktree,usage,markdown},{allowSecretLike,brief:brief??undefined}));
        for(const {path,reason} of skipped)console.error(clean('Dash Review · '+t('cli.skipped',{path,reason})));
        if(v.json){tell(memory);console.log(JSON.stringify(story,null,2));return}
        await output(data,memory);
        return;
    }
    if(command==='draft'){
        const input=draft({repo:v.repo,base:v.base??(v.worktree?'HEAD':'HEAD~1'),head:v.head??'HEAD',worktree:v.worktree,
            paths:v.file,title:v.title??t('story.defaultTitle'),project:basename(resolve(v.repo)),allowSecretLike});
        console.log(JSON.stringify(input,null,2));
        return;
    }
    const story=readStory({input:positionals[0],usage:readUsage(v.usage)});
    const memory=taskMemory({project:story.project,task:story.task,off:v['no-memory']});
    const {data}=memory.build(Boolean(story.result&&!story.brief),brief=>{
        const completed=completeStory(story,brief);
        return {story:completed,data:buildStory(completed,{repo:v.repo,media:v.media,worktree:v.worktree,evidence:v.evidence,allowSecretLike})};
    });
    if(command==='validate'){
        // The check reads the memory like the build does, and remembers nothing: no walkthrough is written.
        memory.settle(data);
        tell(memory);
        console.log(JSON.stringify({base:data.base,head:data.head,brief:data.steps.brief.length,
            result:data.steps.result.length,files:Object.keys(data.sources).length,...summarizeChecks(data.checks),
            outcome:data.outcome?.counts,advice:(await import('./advice.mjs')).advise(data,
                {unbound:(await import('./evidence.mjs')).unboundNames(story,data.head,v.evidence)})}));
        return;
    }
    await output(data,memory);
}
try { await run(process.argv.slice(2)); }
catch(error) {
    // A missing file is the commonest slip: say it in words instead of the system's code.
    console.error('Dash Review · '+clean(error.code==='ENOENT'&&error.path?t('cli.notFound',{path:error.path}):error.message));
    process.exitCode=1;
}
