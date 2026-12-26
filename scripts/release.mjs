import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {
    linkSync,lstatSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,realpathSync,
    renameSync,rmSync,unlinkSync,writeFileSync
} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve,normalize} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {gzipSync} from 'node:zlib';

const root=fileURLToPath(new URL('../',import.meta.url));
const fixed=[
    'README.md','CHANGELOG.md','package.json','package-lock.json','.gitignore','.dockerignore','Dockerfile','compose.yaml',
    'Dockerfile.engine','Dockerfile.engine.dockerignore','examples/agent-integrations/codex.md',
    'bin/dash-review-claude','scripts/release.mjs','src/vosk.py','src/junit.py','src/tts.py',
    'integrations/claude/.claude-plugin/plugin.json','integrations/claude/skills/demo/SKILL.md',
    'examples/agent.md','examples/dashboard/demo.mjs','examples/dashboard/story.json',
    'examples/capture/parcel.html','examples/capture/steps.json'
];
const docs=['quickstart','deployment','claude-code','narration','capture','automatic','symbols','junit','evidence','usage','release'];
const extensions={src:['mjs'],test:['mjs'],schema:['json'],web:['js','html','css']};
const sbomName='sbom.cdx.json';
const stat=path=>lstatSync(path,{throwIfNoEntry:false});
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const MiB=1024*1024;

function collect(){
    const names=new Set(fixed);
    for(const [dir,types] of Object.entries(extensions)){
        const path=join(root,dir);
        if(!stat(path)?.isDirectory())throw Error('Нужен обычный каталог '+dir);
        for(const file of readdirSync(path)){
            if(!/^[a-z0-9][a-z0-9_.-]*$/i.test(file)||!types.some(type=>file.endsWith('.'+type)))continue;
            if(/(?:^|[-._])(?:dump|env|secrets?|credentials?|backup|tokens?|private|passwords?)[-._]/i.test(file))continue;
            names.add(dir+'/'+file);
        }
    }
    for(const doc of docs){
        const name='docs/'+doc+'.md';
        if(stat(join(root,name)))names.add(name);
    }
    const files=new Map();
    let total=0;
    for(const name of [...names].sort()){
        const path=join(root,name);
        const info=stat(path);
        if(!info?.isFile()||info.nlink!==1||realpathSync(path)!==path)
            throw Error('Нет обычного файла без ссылок · '+name);
        if(info.size>2*MiB||(total+=info.size)>32*MiB)throw Error('Превышен размер исходников · '+name);
        let text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(readFileSync(path));
        // Project status, history and research stay in the repository and are not shipped.
        if(name==='README.md')text=text.replace(' [Что работает и что нет](docs/status.md) · [история версий](CHANGELOG.md) · [реестр исследования](RESEARCH_STATUS.md).','');
        files.set(name,text);
    }
    return files;
}

function scan(name,text,checkSecrets){
    // Exempt only the scanner declaration and exact inert strings in the negative tests.
    if(name==='src/git.mjs')text=text.replace(/^const sensitiveToken = \/PRIVATE KEY-{5}\|/m,'');
    if(name==='test/usage.test.mjs')text=text.replace(/"secret"\s*:\s*"confidential"/,'');
    if(['test/git.test.mjs','test/auto.test.mjs','test/worktree.test.mjs'].includes(name))
        text=text.replace(/'(?:const )?(?:password|apiKey) = "fixture";?'/g,'')
            .replace(/'-{5}BEGIN PRIVATE KEY-{5}'/g,'');
    try{checkSecrets(text)}catch{throw Error('Возможен секрет · '+name)}
    if(/\0|\/(?:home|Users)\/[^/\s]+\/|[\w.+-]+@(?![\w.-]+\.invalid\b)[\w.-]+\.[a-z]{2,}\b/i.test(text))
        throw Error('Проверьте локальные данные и формат · '+name);
}

function checkLinks(files){
    const markdown=text=>text.replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm,'');
    for(const [name,text] of files){
        if(!name.endsWith('.md'))continue;
        for(const [,link] of markdown(text).matchAll(/\]\(([^)\n]*)\)/g)){
            if(/^https?:\/\//i.test(link))continue;
            const [target,anchor]=decodeURIComponent(link).split('#');
            const path=target?normalize(dirname(name)+'/'+target):name;
            if(target.startsWith('/')||!files.has(path))throw Error('Ссылка вне поставки · '+name);
            if(!anchor)continue;
            const headings=[...markdown(files.get(path)).matchAll(/^#{1,6} +(.+)$/gm)];
            const slug=s=>s.trim().toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu,'').replaceAll(' ','-');
            if(!headings.some(([,title])=>slug(title)===anchor))throw Error('Не найден заголовок ссылки · '+name);
        }
    }
}

function pack(files,scratch,checkSecrets){
    const pkg=JSON.parse(files.get('package.json'));
    const lock=JSON.parse(files.get('package-lock.json'));
    const plugin=JSON.parse(files.get('integrations/claude/.claude-plugin/plugin.json'));
    const version=pkg.version;
    if(pkg.name!=='dash-review'||typeof version!=='string'||!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version)||
       lock.version!==version||lock.packages?.['']?.version!==version||plugin.version!==version)
        throw Error('Проверьте версии package.json, package-lock.json и плагина');
    const prefix='dash-review-'+version;
    const folder=join(scratch,prefix);
    const env={HOME:scratch,LC_ALL:'C',PATH:dirname(process.execPath)+':/usr/bin:/bin'};
    const exec=(cmd,args,cwd)=>execFileSync(cmd,args,{cwd,env,timeout:30000,maxBuffer:40*MiB,stdio:'pipe'});
    for(const [name,text] of files){
        const path=join(folder,name);
        mkdirSync(dirname(path),{recursive:true});
        const mode=['src/cli.mjs','bin/dash-review-claude'].includes(name)?0o755:0o644;
        writeFileSync(path,text,{mode,flag:'wx'});
    }
    const bom=JSON.parse(exec('npm',['sbom','--offline','--omit','dev','--package-lock-only',
        '--sbom-format','cyclonedx','--sbom-type','application'],folder));
    if(bom.bomFormat!=='CycloneDX'||bom.metadata?.component?.version!==version||!bom.components?.length)
        throw Error('npm не вернул SBOM для текущего выпуска');
    delete bom.serialNumber;
    delete bom.metadata.timestamp;
    const json=JSON.stringify(bom,null,2)+'\n';
    scan(sbomName,json,checkSecrets);
    files.set(sbomName,json);
    checkLinks(files);
    writeFileSync(join(folder,sbomName),json,{flag:'wx'});
    const tar=exec('/usr/bin/tar',['--format=ustar','--sort=name','--mtime=@0','--owner=0',
        '--group=0','--numeric-owner','--create','--file=-','--',prefix],scratch);
    return {name:prefix+'.tar.gz',bytes:gzipSync(tar,{level:9})};
}

function publish(dir,{name,bytes},replace){
    let parent=dir;
    while(!stat(parent))parent=dirname(parent);
    if(!stat(parent).isDirectory()||realpathSync(parent)!==parent)throw Error('Нужен каталог без ссылок');
    mkdirSync(dir,{recursive:true,mode:0o700});
    const dest=join(dir,name), existing=stat(dest);
    if(existing){
        if(!existing.isFile()||existing.nlink!==1)throw Error('Недопустимый путь назначения');
        if(existing.size===bytes.length&&readFileSync(dest).equals(bytes))return dest;
        if(!replace)throw Error('Архив отличается. Для замены укажите --replace');
    }
    const temp=join(dir,'.'+randomUUID()+'.tmp');
    try{
        writeFileSync(temp,bytes,{mode:0o600,flag:'wx'});
        if(replace)renameSync(temp,dest);
        else linkSync(temp,dest);
    }finally{if(stat(temp))unlinkSync(temp)}
    return dest;
}

async function run(){
    process.umask(0o022);
    const {values:{dir,replace}}=parseArgs({options:{dir:{type:'string'},replace:{type:'boolean'}}});
    const files=collect();
    const {checkSecrets}=await import('../src/git.mjs');
    for(const [name,text] of files)scan(name,text,checkSecrets);
    const scratch=mkdtempSync(join(tmpdir(),'dash-review-release-'));
    try{
        const archive=pack(files,scratch,checkSecrets);
        const dest=publish(resolve(dir??join(root,'artifacts/releases')),archive,replace);
        console.log(sha(archive.bytes)+'  '+dest);
    }finally{rmSync(scratch,{recursive:true,force:true})}
}
try{await run()}catch(error){
    const message=error instanceof SyntaxError?'Некорректный JSON':String(error.code||error.message).split('\n')[0];
    console.error('Dash Review · '+message);
    process.exitCode=1;
}
