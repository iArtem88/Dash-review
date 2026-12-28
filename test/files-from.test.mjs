import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {appendFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {packageRoot} from '../src/home.mjs';
import {dockerPlan,image} from '../src/docker.mjs';
import {sampleRepo} from '../examples/dashboard/demo.mjs';

const cli=join(packageRoot,'src/cli.mjs');
const run=(repo,args,input)=>spawnSync(process.execPath,[cli,'--lang','en',...args],{cwd:repo,input,encoding:'utf8',
    env:{...process.env,DASH_REVIEW_DOCKER:'0'}});

test('auto takes its files from a list on standard input or in a file, through the same filters',{skip:process.platform==='win32'},t=>{
    const repo=sampleRepo();
    t.after(()=>rmSync(repo,{recursive:true,force:true}));
    const files=text=>JSON.parse(text).files;
    // Lines, with or without a carriage return, and NUL-separated lists.
    assert.deepEqual(files(run(repo,['auto','--files-from','-','--json'],'src/orders.js\r\ntest/orders.test.js\n').stdout),['src/orders.js','test/orders.test.js']);
    assert.deepEqual(files(run(repo,['auto','--files-from','-','--json'],'test/orders.test.js\0src/orders.js\0').stdout),['test/orders.test.js','src/orders.js']);
    // Together with --file, and from a file next to the caller.
    writeFileSync(join(repo,'list.txt'),'test/orders.test.js\n');
    assert.deepEqual(files(run(repo,['auto','--file','src/orders.js','--files-from','list.txt','--json']).stdout),['src/orders.js','test/orders.test.js']);
    // A refused path is skipped with its reason, like one given by --file.
    const mixed=run(repo,['auto','--files-from','-','--json'],'src/orders.js\n.env\n');
    assert.deepEqual(files(mixed.stdout),['src/orders.js']);
    assert.match(mixed.stderr,/skipped file "\.env"/);
    const empty=run(repo,['auto','--files-from','-'],'\n');
    assert.equal(empty.status,1);
    assert.match(empty.stderr,/file list is empty/);
});

test('the list of uncommitted files can be piped in for a working copy',{skip:process.platform!=='linux'&&'the working copy is read on Linux only'},t=>{
    const repo=sampleRepo();
    t.after(()=>rmSync(repo,{recursive:true,force:true}));
    appendFileSync(join(repo,'src/orders.js'),'// local edit\n');
    writeFileSync(join(repo,'notes.txt'),'new file\n');
    const hint=run(repo,['auto','--worktree']);
    assert.equal(hint.status,1);
    assert.match(hint.stderr,/git ls-files -m -o --exclude-standard \| dash-review auto --worktree --files-from -/);
    const done=run(repo,['auto','--worktree','--files-from','-','--json'],'notes.txt\nsrc/orders.js\n');
    assert.equal(done.status,0,done.stderr);
    const story=JSON.parse(done.stdout);
    assert.deepEqual(story.files,['notes.txt','src/orders.js']);
    assert.match(story.head,/^worktree-/);
});

test('in container mode the list reaches the engine: standard input as it is, a file by its path inside the project',()=>{
    const options={cwd:'/srv/dev/shop',env:{},platform:'linux',data:'/srv/dev/.dash-review'};
    const piped=dockerPlan('auto',['--worktree','--files-from','-'],options);
    assert.deepEqual(piped.slice(piped.indexOf(image)+1),['auto','--worktree','--files-from','-','--repo','/repo','--project','shop']);
    assert.ok(piped.includes('-i'));
    const listed=dockerPlan('auto',['--files-from','lists/changed.txt'],options);
    assert.deepEqual(listed.slice(listed.indexOf(image)+1),['auto','--files-from','lists/changed.txt','--repo','/repo','--project','shop']);
    assert.throws(()=>dockerPlan('auto',['--files-from','/etc/passwd'],options));
});

test('in container mode a quick summary is named after the project directory on the host, not after the mount',()=>{
    const plan=dockerPlan('auto',['--task','T-1'],{cwd:'/srv/dev/shop',env:{},platform:'linux',data:'/srv/dev/.dash-review'});
    assert.deepEqual(plan.slice(plan.indexOf(image)+1),['auto','--task','T-1','--repo','/repo','--project','shop']);
    const named=dockerPlan('auto',['--project','../Odd name'],{cwd:'/srv/dev/shop',env:{},platform:'linux',data:'/srv/dev/.dash-review'});
    assert.deepEqual(named.slice(named.indexOf(image)+1),['auto','--project','../Odd name','--repo','/repo']);
    const windows=dockerPlan('auto',[],{cwd:'C:\\Users\\me\\shop',env:{},platform:'win32',data:'C:\\Users\\me\\.dash-review'});
    assert.deepEqual(windows.slice(windows.indexOf(image)+1),['auto','--repo','/repo','--project','shop']);
});
