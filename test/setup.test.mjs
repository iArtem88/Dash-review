// CI runs this file on its own on Windows, without the npm script: take the Russian default here as well.
import './setup-env.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {chmodSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter,join,resolve} from 'node:path';
import {dataRoot,installedVoice,packageRoot} from '../src/home.mjs';
import {doctor,personalSkill} from '../src/setup.mjs';

const cli=join(packageRoot,'src/cli.mjs');
const sandbox=t=>{
    const dir=mkdtempSync(join(tmpdir(),'dash-review-setup-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    return dir;
};
// Stand-ins for the agent CLIs: they only record how they were called.
const fakeTools=(dir,names)=>{
    const bin=join(dir,'bin'),log=join(dir,'calls.log');
    mkdirSync(bin);
    // On Windows a command is a .cmd file; the recording itself is done by Node on every system.
    writeFileSync(join(bin,'record.mjs'),'import {appendFileSync} from "node:fs";\nappendFileSync('+JSON.stringify(log)+',process.argv.slice(2).join(" ")+"\\n");\n');
    for(const name of names){
        if(process.platform==='win32')writeFileSync(join(bin,name+'.cmd'),'@"'+process.execPath+'" "%~dp0record.mjs" '+name+' %*\r\n');
        else{
            writeFileSync(join(bin,name),'#!/bin/sh\nexec "'+process.execPath+'" "'+join(bin,'record.mjs')+'" '+name+' "$@"\n');
            chmodSync(join(bin,name),0o755);
        }
    }
    return {env:{...process.env,PATH:bin+delimiter+process.env.PATH},calls:()=>existsSync(log)?readFileSync(log,'utf8').trim().split('\n'):[]};
};
const run=(args,env)=>spawnSync(process.execPath,[cli,...args],{env,encoding:'utf8'});

test('keeps data in the checkout for development and honours DASH_REVIEW_HOME',t=>{
    const dir=sandbox(t);
    assert.equal(dataRoot({DASH_REVIEW_HOME:dir}),dir);
    assert.equal(dataRoot({}),join(packageRoot,existsSync(join(packageRoot,'.git'))?'artifacts':''));
    assert.equal(installedVoice('ru',{DASH_REVIEW_HOME:dir}),null);
    mkdirSync(join(dir,'voice'));
    writeFileSync(join(dir,'voice','voice.json'),'{}');
    // The voice of an installation made before there were several languages is the Russian one. See voice.test.mjs.
    assert.deepEqual(installedVoice('ru',{DASH_REVIEW_HOME:dir}),{profile:join(dir,'voice','voice.json'),media:join(dir,'media')});
});

test('connects Claude Code: user-scope server with absolute paths and a personal skill',t=>{
    const dir=sandbox(t),tools=fakeTools(dir,['claude']);
    const env={...tools.env,CLAUDE_CONFIG_DIR:join(dir,'claude')};
    const done=run(['setup','claude'],env);
    assert.equal(done.status,0,done.stderr);
    const calls=tools.calls();
    assert.equal(calls.at(-2),'claude mcp remove --scope user dash-review');
    assert.equal(calls.at(-1),'claude mcp add --scope user dash-review -- '+process.execPath+' '+cli+' mcp');
    const skill=readFileSync(join(dir,'claude','skills','dash-review','SKILL.md'),'utf8');
    assert.match(skill,/^---\nname: dash-review\n/);
    assert.ok(skill.includes(join(packageRoot,'examples/agent.md')));
    assert.doesNotMatch(skill,/DASH_REVIEW_ROOT/);
    assert.equal(skill,personalSkill());
    // Running it again replaces its own skill, but never somebody else's file.
    assert.equal(run(['setup','claude'],env).status,0);
    writeFileSync(join(dir,'claude','skills','dash-review','SKILL.md'),'mine');
    const refused=run(['setup','claude'],env);
    assert.equal(refused.status,1);
    assert.match(refused.stderr,/--force/);
    assert.equal(readFileSync(join(dir,'claude','skills','dash-review','SKILL.md'),'utf8'),'mine');
    assert.equal(run(['setup','claude','--force'],env).status,0);
});

test('connects Codex and can pin a project',t=>{
    const dir=sandbox(t),tools=fakeTools(dir,['codex']);
    const repo=join(dir,'repo');
    mkdirSync(join(repo,'.git'),{recursive:true});
    assert.equal(run(['setup','codex','--project',repo],tools.env).status,0);
    assert.equal(tools.calls().at(-1),'codex mcp add dash-review --env DASH_REVIEW_PROJECT='+repo+' -- '+process.execPath+' '+cli+' mcp');
    const wrong=run(['setup','codex','--project',dir],tools.env);
    assert.equal(wrong.status,1);
    assert.match(wrong.stderr,/корень локального Git/);
});

test('prints the plan without touching anything and explains a missing agent',t=>{
    const dir=sandbox(t),tools=fakeTools(dir,[]);
    const env={...tools.env,CLAUDE_CONFIG_DIR:join(dir,'claude'),DASH_REVIEW_HOME:join(dir,'home')};
    for(const target of ['claude','codex','voice']){
        const printed=run(['setup',target,'--print'],env);
        assert.equal(printed.status,0,printed.stderr);
        assert.ok(printed.stdout.length>40);
    }
    assert.equal(existsSync(join(dir,'claude')),false);
    assert.equal(existsSync(join(dir,'home')),false);
    assert.equal(tools.calls().length,0);
    assert.equal(run(['setup','nothing'],env).status,1);
    // A PATH without the agent: the command is shown for manual use.
    const bare={...env,PATH:join(dir,'bin')};
    const missing=spawnSync(process.execPath,[cli,'setup','claude'],{env:bare,encoding:'utf8'});
    assert.equal(missing.status,1);
    assert.match(missing.stderr,/claude не найдена[\s\S]*claude mcp add --scope user dash-review/);
});

test('doctor reports the required parts',async()=>{
    const {ok,lines}=await doctor({DASH_REVIEW_HOME:'/nonexistent/dash-review-home'},'linux');
    assert.equal(typeof ok,'boolean');
    assert.ok(lines.some(line=>line.includes('Node.js '+process.versions.node)));
    assert.ok(lines.some(line=>line.includes('dash-review setup voice')));
    assert.ok(lines.at(-1).endsWith(resolve('/nonexistent/dash-review-home')));
    // On Windows the engine runs in the container, so Docker and the image are what is required.
    const windows=await doctor({DASH_REVIEW_HOME:'/nonexistent/dash-review-home'},'win32');
    assert.ok(windows.lines[0].includes('движок работает в Docker'));
    assert.ok(windows.lines.some(line=>/Образ dash-review-engine:/.test(line)));
});

test('plans the container run: read-only project, data on the host, loopback port, paths inside the current directory',async()=>{
    const {dockerPlan,saveSettings,wantsDocker,image}=await import('../src/docker.mjs');
    const home=mkdtempSync(join(tmpdir(),'dash-review-settings-')),own={DASH_REVIEW_HOME:home};
    try{
        assert.equal(wantsDocker('auto',own,'linux'),false);
        assert.equal(wantsDocker('auto',own,'win32'),true);
        assert.equal(wantsDocker('auto',{...own,DASH_REVIEW_DOCKER:'1'},'linux'),true);
        assert.equal(wantsDocker('auto',{...own,DASH_REVIEW_DOCKER:'0'},'win32'),false);
        assert.equal(wantsDocker('auto',{...own,DASH_REVIEW_CONTAINER:'1',DASH_REVIEW_DOCKER:'1'},'linux'),false);
        assert.equal(wantsDocker('setup',own,'win32'),false);
        // `setup docker` remembers the choice in the data directory; the variable still overrides it.
        saveSettings({engine:'docker'},own);
        assert.equal(wantsDocker('auto',own,'linux'),true);
        assert.equal(wantsDocker('demo',own,'linux'),true);
        assert.equal(wantsDocker('auto',{...own,DASH_REVIEW_DOCKER:'0'},'linux'),false);
        saveSettings({engine:undefined},own);
        assert.equal(wantsDocker('auto',own,'linux'),false);
    }finally{rmSync(home,{recursive:true,force:true})}
    const posix={cwd:'/srv/dev/shop',env:{},platform:'linux',data:'/srv/dev/.dash-review',user:'1000:1000'};
    const auto=dockerPlan('auto',['--file','src/a.php','--markdown','docs/task.md','--task','T-1'],posix);
    assert.deepEqual(auto.slice(0,4),['run','--rm','-i','--init']);
    for(const pair of [['-v','/srv/dev/shop:/repo:ro'],['-v','/srv/dev/shop:/work:ro'],['-v','/srv/dev/.dash-review:/data'],['--user','1000:1000']])
        assert.ok(auto.join(' ').includes(pair.join(' ')),pair.join(' '));
    assert.deepEqual(auto.slice(auto.indexOf(image)),[image,'auto','--file','src/a.php','--markdown','docs/task.md','--task','T-1','--repo','/repo','--project','shop']);
    assert.ok(!auto.includes('-p'));
    // Another repository is mounted as the project; files next to the caller stay reachable.
    const other=dockerPlan('build',['story.json','--repo','../api','--replace'],posix);
    assert.ok(other.join(' ').includes('-v /srv/dev/api:/repo:ro'));
    assert.deepEqual(other.slice(other.indexOf(image)),[image,'build','story.json','--repo','/repo','--replace']);
    assert.throws(()=>dockerPlan('build',['/etc/story.json'],posix),/внутри текущего каталога/);
    assert.throws(()=>dockerPlan('auto',['--file','a','--markdown','../task.md'],posix),/внутри текущего каталога/);
    assert.throws(()=>dockerPlan('auto',['--file','a','--dir','out'],posix),/--dir в режиме Docker/);
    const mcp=dockerPlan('mcp',[],{...posix,port:40123,env:{DASH_REVIEW_WORKTREE:'1'}});
    for(const part of ['-p 127.0.0.1:40123:40123','-e DASH_REVIEW_PORT=40123','-e DASH_REVIEW_PROJECT=/repo','-e DASH_REVIEW_WORKTREE=1'])
        assert.ok(mcp.join(' ').includes(part),part);
    // The bridge sees the project as /repo. The host's path goes in next to it for the viewer's "open in my editor" links.
    assert.ok(mcp.includes('DASH_REVIEW_HOST_PROJECT=/srv/dev/shop'));
    assert.ok(dockerPlan('mcp',[],{...posix,port:40123,env:{DASH_REVIEW_PROJECT:'../My Api'}}).includes('DASH_REVIEW_HOST_PROJECT=/srv/dev/My Api'));
    assert.ok(dockerPlan('mcp',[],{cwd:'C:\\Users\\me\\shop',env:{},platform:'win32',data:'C:\\Users\\me\\.dash-review',port:40123})
        .includes('DASH_REVIEW_HOST_PROJECT=C:\\Users\\me\\shop'));
    // Only the bridge serves a viewer that knows its project. The other commands do not get the path.
    assert.ok(!auto.join(' ').includes('DASH_REVIEW_HOST_PROJECT'));
    assert.throws(()=>dockerPlan('serve',[],posix),/порт/);
    // The sample walkthrough needs the data directory only: no project is mounted.
    const demo=dockerPlan('demo',['--no-open'],posix);
    assert.ok(!demo.join(' ').includes('/repo')&&!demo.join(' ').includes('/work'));
    assert.deepEqual(demo.slice(demo.indexOf(image)),[image,'demo','--no-open']);
    // Windows paths go to Docker as they are; no user mapping there.
    const windows=dockerPlan('auto',['--file','src\\a.php','--markdown','docs\\task.md'],{cwd:'C:\\Users\\me\\shop',env:{},platform:'win32',data:'C:\\Users\\me\\.dash-review'});
    assert.ok(windows.includes('C:\\Users\\me\\shop:/repo:ro'));
    assert.ok(!windows.includes('--user'));
    assert.deepEqual(windows.slice(windows.indexOf(image)+1),['auto','--file','src/a.php','--markdown','docs/task.md','--repo','/repo','--project','shop']);
});

// On Windows the bridge always runs in the container, so there is nothing to start on the host.
test('the mcp command serves the bridge over stdio',{skip:process.platform==='win32'},async t=>{
    const dir=sandbox(t);
    const child=spawn(process.execPath,[cli,'mcp'],{cwd:dir,env:{...process.env,DASH_REVIEW_HOME:join(dir,'home'),DASH_REVIEW_DOCKER:'0'},stdio:['pipe','pipe','pipe']});
    t.after(()=>child.kill());
    const reply=new Promise((resolve,reject)=>{
        let text='';
        child.stdout.on('data',chunk=>{text+=chunk;if(text.includes('\n'))resolve(JSON.parse(text.split('\n')[0]))});
        child.on('exit',code=>reject(Error('exited '+code)));
    });
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'t',version:'0'}}})+'\n');
    const {result}=await reply;
    assert.equal(result.serverInfo.name,'dash-review');
    assert.equal(existsSync(join(dir,'home','sessions')),true);
});

test('setup docker downloads the published image, builds only on request or as a fallback, and remembers the mode',{skip:process.platform==='win32'},async t=>{
    const {image,publishedImage,settings}=await import('../src/docker.mjs');
    assert.match(publishedImage,/^ghcr\.io\/[a-z0-9-]+\/dash-review-engine:\d+\.\d+\.\d+$/);
    const dir=sandbox(t),tools=fakeTools(dir,['docker']);
    const env={...tools.env,DASH_REVIEW_HOME:join(dir,'home')};
    const plan=run(['setup','docker','--print'],env);
    assert.equal(plan.status,0,plan.stderr);
    assert.deepEqual(plan.stdout.trim().split('\n').slice(0,2),['docker pull '+publishedImage,'docker tag '+publishedImage+' '+image]);
    assert.deepEqual(tools.calls(),[]);
    assert.equal(run(['setup','docker'],env).status,0);
    assert.deepEqual(tools.calls().filter(call=>!call.includes('--version')),['docker pull '+publishedImage,'docker tag '+publishedImage+' '+image]);
    assert.equal(settings({DASH_REVIEW_HOME:join(dir,'home')}).engine,'docker');
    // Asked to build, or to leave the voice out, it never downloads.
    assert.equal(run(['setup','docker','--build'],env).status,0);
    assert.match(tools.calls().at(-1),/^docker build -f .*Dockerfile\.engine -t dash-review-engine:\S+ --build-arg VOICE=1 /);
    assert.equal(run(['setup','docker','--no-voice'],env).status,0);
    assert.match(tools.calls().at(-1),/--build-arg VOICE=0 /);
    assert.equal(run(['setup','docker','--off'],env).status,0);
    assert.equal(settings({DASH_REVIEW_HOME:join(dir,'home')}).engine,undefined);
});

test('the example in the skill is a valid story and shows every field the skill explains',async()=>{
    const {parseStory}=await import('../src/story.mjs');
    const text=personalSkill();
    const [,json]=/```json\n([\s\S]+?)\n```/.exec(text);
    const {story}=JSON.parse(json);
    const parsed=parseStory(Buffer.from(JSON.stringify(story)));
    assert.equal(parsed.brief.filter(chapter=>chapter.context).length,1);
    assert.deepEqual(parsed.result.map(chapter=>chapter.criterion),[1,1,2,null]);
    assert.ok(parsed.result.some(chapter=>chapter.check===parsed.checks[0].ref));
    assert.ok(parsed.result.some(chapter=>chapter.verdict==='partial'&&chapter.detail));
    assert.ok(parsed.result.some(chapter=>chapter.tabs?.length)&&parsed.result.some(chapter=>chapter.symbol));
    // The installed skill is self-contained: no variable to resolve, one absolute path to the guide.
    assert.doesNotMatch(text,/DASH_REVIEW_ROOT/);
});
