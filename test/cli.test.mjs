import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {writeFileSync,mkdtempSync,rmSync,readFileSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {delimiter,join} from 'node:path';
import {sampleRepo} from '../examples/dashboard/demo.mjs';

test('an external agent can draft, validate and build from another directory',t=>{
    const repo=sampleRepo();
    const dir=mkdtempSync(join(tmpdir(),'dash-review-agent-'));
    t.after(()=>{for(const root of [dir,repo])rmSync(root,{recursive:true,force:true})});
    const script=fileURLToPath(new URL('../src/cli.mjs',import.meta.url));
    const call=(...args)=>execFileSync(process.execPath,[script,...args,'--repo',repo],{cwd:dir,encoding:'utf8',stdio:'pipe'}).trim();
    const story=JSON.parse(call('draft','--file','src/orders.js','--title','Проверка'));
    story.result[0].text='Разрешена отмена до передачи заказа курьеру.';
    writeFileSync(join(dir,'story.json'),JSON.stringify(story));
    const summary=JSON.parse(call('validate','story.json'));
    assert.equal(summary.result,1);
    const path=call('build','story.json','--dir','library','--name','sample');
    assert.equal(path,join(dir,'library/sample.html'));
    assert.match(readFileSync(path,'utf8'),/id="chapterList"/);
    assert.throws(()=>call('build','story.json','--dir','library','--name','sample'));
});

test('auto builds a task before work and a linked review from a local Markdown checklist',t=>{
    const repo=sampleRepo();
    const dir=mkdtempSync(join(tmpdir(),'dash-review-task-'));
    t.after(()=>{for(const root of [dir,repo])rmSync(root,{recursive:true,force:true})});
    const script=fileURLToPath(new URL('../src/cli.mjs',import.meta.url));
    const call=(...args)=>execFileSync(process.execPath,[script,'auto','--repo',repo,'--file','src/orders.js',
        '--task','WEB-42','--markdown','task.md',...args],{cwd:dir,encoding:'utf8',stdio:'pipe'}).trim();
    writeFileSync(join(dir,'task.md'),'# Заказ\n- [ ] Отмена в `src/orders.js`\n');
    const before=JSON.parse(call('--phase','brief','--json'));
    assert.equal(before.head,before.base);
    assert.equal(before.result,undefined);
    assert.equal(before.task,'WEB-42');
    const both=JSON.parse(call('--json'));
    assert.notEqual(both.base,both.head);
    assert.equal(both.head,before.head);
    assert.equal(both.result[0].criterion,1);
    assert.equal(call('--dir','reports','--name','order'),join(dir,'reports/order.html'));
    assert.throws(()=>call('--dir','reports','--name','order'));
});

test('the CLI requires explicit worktree access and detects stale snapshots',{skip:process.platform!=='linux'&&'the working copy is read on Linux only'},t=>{
    const repo=sampleRepo();
    const dir=mkdtempSync(join(tmpdir(),'dash-review-local-'));
    t.after(()=>{for(const root of [dir,repo])rmSync(root,{recursive:true,force:true})});
    const script=fileURLToPath(new URL('../src/cli.mjs',import.meta.url));
    const call=(...args)=>execFileSync(process.execPath,[script,...args,'--repo',repo],{cwd:dir,encoding:'utf8',stdio:'pipe'}).trim();
    const rule=join(repo,'src/orders.js');
    writeFileSync(rule,'export function changed() {}\n');
    const options=['--worktree','--file','src/orders.js'];
    const auto=JSON.parse(call('auto',...options,'--json'));
    assert.match(auto.head,/^worktree-[a-f0-9]{64}$/);
    assert.match(auto.source,/Рабочая копия/);
    const draft=JSON.parse(call('draft',...options));
    assert.equal(draft.head,auto.head);
    assert.throws(()=>call('auto',...options,'--head','HEAD','--json'));
    writeFileSync(join(dir,'story.json'),JSON.stringify(auto));
    assert.throws(()=>call('validate','story.json'),/worktree/);
    assert.equal(JSON.parse(call('validate','story.json','--worktree')).head,auto.head);
    assert.equal(call('build','story.json','--worktree','--dir','lib','--name','draft'),join(dir,'lib/draft.html'));
    writeFileSync(rule,'export function later() {}\n');
    assert.throws(()=>call('validate','story.json','--worktree'),/изменились/);
});

// A repository with one ordinary change, one credential-like value, one known token format and one key-like name.
function guarded(t){
    const repo=sampleRepo();
    const dir=mkdtempSync(join(tmpdir(),'dash-review-filter-'));
    t.after(()=>{for(const root of [dir,repo])rmSync(root,{recursive:true,force:true})});
    const git=(...args)=>execFileSync('/usr/bin/git',['-c','core.hooksPath=/dev/null','-c','user.name=Fixture',
        '-c','user.email=test@example.invalid',...args],{cwd:repo,env:{PATH:'/usr/bin:/bin',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}});
    writeFileSync(join(repo,'seed.php'),"<?php\nreturn [\n    '@p' => 'S3cr3tPassw0rd!',\n];\n".replace('@p','password'));
    writeFileSync(join(repo,'hub.js'),'const hub = "'+'ghp_'+'a1B2'.repeat(9)+'"\n');
    writeFileSync(join(repo,'secrets.json'),'{}\n');
    git('add','-A');git('commit','-qm','Fixture');
    return {repo,dir};
}

test('auto skips refused files with a reason on stderr, explicit stories fail with the path, and only the operator flag lifts the heuristic',t=>{
    const {repo,dir}=guarded(t);
    const script=fileURLToPath(new URL('../src/cli.mjs',import.meta.url));
    const call=(...args)=>spawnSync(process.execPath,[script,...args,'--repo',repo],{cwd:dir,encoding:'utf8'});
    const files=['src/orders.js','seed.php','hub.js','secrets.json'].flatMap(path=>['--file',path]);
    const from=['--json','--base','HEAD~2'];
    const auto=call('auto',...files,...from);
    assert.equal(auto.status,0);
    assert.deepEqual(JSON.parse(auto.stdout).files,['src/orders.js']);
    assert.match(auto.stderr,/пропущен файл «seed\.php»: возможен секрет в строке 3 \(значение похоже/);
    assert.match(auto.stderr,/пропущен файл «hub\.js»: возможен секрет в строке 1 \(известный формат/);
    assert.match(auto.stderr,/пропущен файл «secrets\.json»: имя похоже на хранилище/);
    assert.doesNotMatch(auto.stdout+auto.stderr,/S3cr3t|ghp_/);
    const none=call('auto',...files.slice(4),...from);
    assert.equal(none.status,1);
    assert.equal(none.stdout,'');
    assert.match(none.stderr,/^Dash Review · Ни один выбранный файл нельзя показать\.\nФайл «secrets\.json» отклонён: имя похоже[^\n]*\nФайл «hub\.js» отклонён: возможен секрет в строке 1/);
    assert.match(call('auto',...Array.from({length:401},(_,i)=>['--file','f'+i]).flat(),'--json').stderr,/Выбрано файлов — 401, допустимо не больше 400/);
    assert.match(call('draft',...Array.from({length:21},(_,i)=>['--file','f'+i]).flat()).stderr,/Выбрано файлов — 21, допустимо не больше 20/);

    const allow=['--allow-secret-like','seed.php','--allow-secret-like','hub.js','--allow-secret-like','secrets.json'];
    const lifted=call('auto',...files,...from,...allow);
    assert.deepEqual(JSON.parse(lifted.stdout).files,['src/orders.js','seed.php']);
    assert.match(lifted.stderr,/проверка значений, похожих на учётные данные, отключена оператором · путей — 3/);
    assert.match(lifted.stderr,/«hub\.js»: возможен секрет в строке 1 \(известный формат/);
    assert.match(lifted.stderr,/«secrets\.json»: имя похоже/);
    assert.doesNotMatch(lifted.stderr,/seed\.php/);

    writeFileSync(join(dir,'story.json'),lifted.stdout);
    for(const refused of [call('validate','story.json'),call('build','story.json','--dir','out','--name','guarded')]){
        assert.equal(refused.status,1);
        assert.match(refused.stderr,/^Dash Review · Файл «seed\.php» отклонён: возможен секрет в строке 3 \(значение похоже/);
    }
    assert.equal(existsSync(join(dir,'out/guarded.html')),false);
    assert.equal(JSON.parse(call('validate','story.json','--allow-secret-like','seed.php').stdout).files,2);
    assert.equal(call('build','story.json','--dir','out','--name','guarded','--allow-secret-like','seed.php').stdout.trim(),join(dir,'out/guarded.html'));
    assert.match(call('draft','--file','seed.php').stderr,/«seed\.php» отклонён: возможен секрет в строке 3/);
    assert.deepEqual(JSON.parse(call('draft','--file','seed.php','--allow-secret-like','seed.php').stdout).files,['seed.php']);
    assert.match(call('draft','--file','hub.js','--allow-secret-like','hub.js').stderr,/«hub\.js» отклонён: возможен секрет в строке 1 \(известный формат/);
    assert.equal(call('serve','--allow-secret-like','seed.php').status,1);
});

test('MCP reports skipped files and takes the override only from the host',async t=>{
    const {repo,dir}=guarded(t);
    const {createBridge}=await import('../src/bridge.mjs');
    const paths=['src/orders.js','seed.php','secrets.json'];
    const ask=async(bridge,name,args)=>{
        const {result}=await bridge.handle({id:1,jsonrpc:'2.0',method:'tools/call',params:{name,arguments:args}});
        return result.isError?result.content[0].text:JSON.parse(result.content[0].text);
    };
    const plain=createBridge({repo,dir});
    t.after(()=>plain.close());
    const auto=await ask(plain,'dash_review_auto',{paths,base:'HEAD~2'});
    assert.equal(auto.files,1);
    assert.deepEqual(auto.skipped.map(item=>item.path),['secrets.json','seed.php']);
    assert.match(auto.skipped[1].reason,/секрет в строке 3 \(значение похоже/);
    assert.match(await ask(plain,'dash_review_auto',{paths,base:'HEAD~2',allowSecretLike:['seed.php']}),/аргументы/);
    assert.match(await ask(plain,'dash_review_auto',{paths:paths.slice(1),base:'HEAD~2'}),/^Ни один выбранный файл[^\n]*\nФайл «secrets\.json» отклонён: имя похоже[^\n]*\nФайл «seed\.php» отклонён: возможен секрет в строке 3/);
    const {base,head}=auto;
    const story={version:1,project:'Sample',title:'Seed',base,head,files:['seed.php'],result:[{title:'Seed',text:'Начальные данные.',path:'seed.php',line:1}]};
    assert.match(await ask(plain,'dash_review_publish',{story}),/^Файл «seed\.php» отклонён: возможен секрет в строке 3/);
    assert.match(await ask(plain,'dash_review_publish',{story,allowSecretLike:['seed.php']}),/аргументы/);
    assert.match(await ask(plain,'dash_review_publish',{story:{...story,allowSecretLike:['seed.php']}}),/allowSecretLike/);

    const host=createBridge({repo,dir,allowSecretLike:['seed.php','secrets.json']});
    t.after(()=>host.close());
    assert.equal((await ask(host,'dash_review_publish',{story})).files,1);
    const lifted=await ask(host,'dash_review_auto',{paths,base:'HEAD~2'});
    assert.equal(lifted.files,2);
    assert.deepEqual(lifted.skipped.map(item=>item.path),['secrets.json']);

    // The stdio server reads the list from its environment.
    const request=JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'dash_review_auto',arguments:{paths,base:'HEAD~2'}}})+'\n';
    const server=spawnSync(process.execPath,[fileURLToPath(new URL('../src/bridge.mjs',import.meta.url))],{input:request,encoding:'utf8',
        env:{PATH:process.env.PATH,DASH_REVIEW_LANG:process.env.DASH_REVIEW_LANG,DASH_REVIEW_HOME:process.env.DASH_REVIEW_HOME,DASH_REVIEW_PROJECT:repo,DASH_REVIEW_SESSIONS:dir,
            DASH_REVIEW_ALLOW_SECRET_LIKE:['seed.php','secrets.json'].join(delimiter)}});
    const reply=JSON.parse(JSON.parse(server.stdout).result.content[0].text);
    assert.equal(reply.files,2);
    assert.deepEqual(reply.skipped.map(item=>item.path),['secrets.json']);
    assert.match(server.stderr,/отключена оператором · путей — 2/);
});

test('Claude launcher forwards the chosen project, paths, permissions and user arguments for one session',t=>{
    const cwd=mkdtempSync(join(tmpdir(),'dash-review project '));
    t.after(()=>rmSync(cwd,{recursive:true,force:true}));
    const root=fileURLToPath(new URL('../',import.meta.url));
    const plugin=join(root,'integrations/claude');
    const manifest=JSON.parse(readFileSync(join(plugin,'.claude-plugin/plugin.json')));
    const stub='#!/usr/bin/env node\nconsole.log(JSON.stringify({args:process.argv.slice(2),env:process.env}));\n';
    writeFileSync(join(cwd,'claude'),stub,{mode:0o700});
    const run=extra=>JSON.parse(execFileSync(join(root,'bin/dash-review-claude'),['--resume','example session'],{
        cwd,env:{PATH:cwd+':'+process.env.PATH,...extra},encoding:'utf8'
    }));
    const {args,env}=run({});
    assert.deepEqual(args,['--plugin-dir',plugin,'--resume','example session']);
    assert.equal(env.DASH_REVIEW_WORKTREE,'0');
    assert.equal(env.DASH_REVIEW_PROJECT,cwd);
    // Empty: the bridge then picks the sessions directory in the data root.
    assert.equal(env.DASH_REVIEW_SESSIONS,'');
    assert.equal(env.DASH_REVIEW_ROOT+'/src/bridge.mjs',join(root,'src/bridge.mjs'));
    const mcp=manifest.mcpServers['dash-review'];
    assert.equal(mcp.command,'node');
    assert.equal(mcp.args[0].replace('${DASH_REVIEW_ROOT}',env.DASH_REVIEW_ROOT),join(root,'src/bridge.mjs'));
    for(const [key,value] of Object.entries(mcp.env)){
        assert.equal(value,'${'+key+'}');
        assert(Object.hasOwn(env,key));
    }
    const options={DASH_REVIEW_MEDIA:cwd,DASH_REVIEW_VOICE:'Fixture',DASH_REVIEW_WORKTREE:'1'};
    const explicit=run(options).env;
    for(const [key,value] of Object.entries(options))assert.equal(explicit[key],value);
});
