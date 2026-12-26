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
import {dataRoot,hostPath,installedVoice} from './home.mjs';

const library=join(dataRoot(),'library');
const help=`Dash Review · рабочее место для разбора изменений

  dash-review draft --repo PATH --file FILE [--file FILE] [--base HEAD~1] [--head HEAD|--worktree] [--title TITLE]
  dash-review auto --repo PATH --file FILE [--base REF] [--head REF|--worktree] [--markdown FILE] [--task ID] [--title TITLE]
                 [--phase brief|result|both] [--name NAME] [--dir DIR] [--replace] [--json] [--usage COUNTS.json] [--piper PROFILE.json --media DIR]
  dash-review usage EXPORT --turn N | --session
  dash-review junit REPORT.xml --revision HASH --observed-at ISO [--run ID]
  dash-review validate STORY.json --repo PATH [--worktree] [--media DIR] [--evidence REPORT.json] [--usage COUNTS.json]
  dash-review build STORY.json --repo PATH [--worktree] [--media DIR] [--piper PROFILE.json] [--evidence REPORT.json] [--usage COUNTS.json] [--dir DIR] [--name NAME] [--replace]
  dash-review serve [--dir DIR] [--port PORT] [--vosk DIR]

draft выводит JSON в стандартный вывод. По умолчанию берутся только локальные коммиты.
--worktree сравнивает выбранные файлы на диске с --base (по умолчанию HEAD).
auto пропускает файлы, отклонённые фильтрами, и перечисляет их в stderr. Остальные команды останавливаются с путём и причиной.
--allow-secret-like FILE (draft, auto, validate, build; можно повторять) после ручной проверки отключает для этого пути
проверку значений, похожих на учётные данные. Известные форматы ключей и имена файлов-ключей остаются под запретом.
Библиотека по умолчанию — каталог library в данных Dash Review (dash-review doctor покажет путь). Укажите имя без расширения.

  dash-review setup claude|codex [--project PATH] [--print]   подключить агента: инструменты и навык
  dash-review setup voice [--print]                           установить локальный голос, около 330 МБ
  dash-review setup docker [--no-voice]                       собрать образ с движком и голосом; в Windows он используется сам
  dash-review doctor                                          проверить, что нужно для работы
  dash-review mcp                                             сервер MCP для агента, запускается самим агентом
После setup voice команды auto и build озвучивают разбор сами. Отключить для одной сборки: --no-voice.`;
process.umask(0o077);
const clean=text=>String(text).replace(/[\x00-\x09\x0b-\x1f\x7f]/g,'');
async function run(args) {
    const command=args.shift();
    if(!command||['-h','--help','help'].includes(command)){console.log(help);return}
    const {wantsDocker,runInDocker}=await import('./docker.mjs');
    if(wantsDocker(command)){await runInDocker(command,args);return}
    if(command==='mcp'){
        if(args.length)throw Error(help);
        await (await import('./bridge.mjs')).main();
        return;
    }
    if(command==='doctor'){
        if(args.length)throw Error(help);
        const {ok,lines}=await (await import('./setup.mjs')).doctor();
        console.log(lines.join('\n'));
        if(!ok)process.exitCode=1;
        return;
    }
    if(command==='setup'){
        const {values,positionals}=parseArgs({args,allowPositionals:true,
            options:{print:{type:'boolean'},force:{type:'boolean'},project:{type:'string'},'no-voice':{type:'boolean'}}});
        if(positionals.length!==1)throw Error('Укажите, что настроить: dash-review setup claude | codex | voice | docker');
        await (await import('./setup.mjs')).setup(positionals[0],values);
        return;
    }
    const flags={draft:['repo','base','head','title','file'],validate:['repo','media','evidence'],
        junit:['revision','observed-at','run'],
        usage:['turn','session'],
        auto:['repo','piper','media','base','head','title','file','markdown','phase','dir','name','task','json','replace'],
        build:['repo','piper','media','evidence','dir','name','replace'],serve:['dir','port','vosk']};
    if(!Object.hasOwn(flags,command))throw Error(help);
    if(['draft','auto','build','validate'].includes(command))flags[command].push('worktree','allow-secret-like');
    if(['auto','build','validate'].includes(command))flags[command].push('usage');
    if(['auto','build'].includes(command))flags[command].push('no-voice');
    const options=Object.fromEntries(flags[command].map(k=>[k,{type:['replace','json','worktree','session','no-voice'].includes(k)?'boolean':'string',multiple:k==='file'||k==='allow-secret-like'}]));
    const {values:v,positionals}=parseArgs({args,options,allowPositionals:true});
    const needsInput=['build','validate','junit','usage'].includes(command);
    if(positionals.length!==Number(needsInput)) throw Error(help);
    const dir=resolve(v.dir??library);
    if(command==='usage'){
        console.log(JSON.stringify(exportUsage(positionals[0],{session:v.session,turn:v.turn===undefined?undefined:Number(v.turn)})));
        return;
    }
    if(command==='junit'){
        if(!v.revision||!v['observed-at'])throw Error('Нужны --revision и --observed-at');
        const {importJUnit}=await import('./junit.mjs');
        console.log(JSON.stringify(importJUnit({path:positionals[0],revision:v.revision,observedAt:v['observed-at'],run:v.run})));
        return;
    }
    if(command==='serve'){
        mkdirSync(dir,{recursive:true,mode:0o700});
        const contained=process.env.DASH_REVIEW_CONTAINER==='1';
        const {url}=await serve({dir,port:Number(v.port??process.env.DASH_REVIEW_PORT??0),host:contained?'0.0.0.0':undefined,
            transcribe:v.vosk?vosk(v.vosk):undefined});
        console.log(url+'library');
        return;
    }
    if(!v.repo)throw Error('Укажите --repo с путём к локальному Git');
    if(v.worktree && v.head!==undefined)throw Error('Выберите --worktree или --head');
    if (v.piper!==undefined && (!v.piper || !v.media || v.json))
        throw Error('Для --piper нужны профиль и --media без --json');
    if (command==='auto' && v.media!==undefined && !v.piper)
        throw Error('В auto каталог --media используется только с --piper');
    // The voice installed by `setup voice` is used unless a profile, ready tracks or --no-voice say otherwise.
    const installed=v.piper===undefined && !v['no-voice'] && !v.json ? installedVoice() : null;
    const allowSecretLike=v['allow-secret-like'];
    if(allowSecretLike)console.error('Dash Review · проверка значений, похожих на учётные данные, отключена оператором · путей — '+allowSecretLike.length);
    const output=async data=>{
        const spoken=Object.values(data.voices).some(voice=>voice.brief?.audio||voice.result?.audio);
        const result=v.piper?await addSpeech(data,v.piper,v.media)
            :installed&&!spoken?await addSpeech(data,installed.profile,v.media??installed.media):data;
        console.log(hostPath(await publish(result,{dir,name:v.name,replace:v.replace})));
    };
    if(command==='auto'){
        const {story,data,skipped}=autoReview({repo:v.repo,base:v.base,head:v.head,paths:v.file,title:v.title,
            task:v.task,phase:v.phase,worktree:v.worktree,usage:readUsage(v.usage),markdown:v.markdown?readTaskMarkdown(v.markdown):undefined},
            {allowSecretLike});
        for(const {path,reason} of skipped)console.error(clean('Dash Review · пропущен файл «'+path+'»: '+reason));
        if(v.json){console.log(JSON.stringify(story,null,2));return}
        await output(data);
        return;
    }
    if(command==='draft'){
        const input=draft({repo:v.repo,base:v.base??(v.worktree?'HEAD':'HEAD~1'),head:v.head??'HEAD',worktree:v.worktree,
            paths:v.file,title:v.title??'Изменения в проекте',project:basename(resolve(v.repo)),allowSecretLike});
        console.log(JSON.stringify(input,null,2));
        return;
    }
    const data=loadStory({input:positionals[0],repo:v.repo,media:v.media,worktree:v.worktree,evidence:v.evidence,usage:readUsage(v.usage),allowSecretLike});
    if(command==='validate'){
        console.log(JSON.stringify({base:data.base,head:data.head,brief:data.steps.brief.length,
            result:data.steps.result.length,files:Object.keys(data.sources).length,...summarizeChecks(data.checks)}));
        return;
    }
    await output(data);
}
try { await run(process.argv.slice(2)); }
catch(error) {
    console.error('Dash Review · '+clean(error.message));
    process.exitCode=1;
}
