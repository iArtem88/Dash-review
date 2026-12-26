import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {loadStory,publish} from '../../src/build.mjs';

export const input=fileURLToPath(new URL('story.json',import.meta.url));

export function sampleRepo() {
    const repo=mkdtempSync(join(tmpdir(),'dash-review-example-'));
    const git=(...args)=>execFileSync('/usr/bin/git',['-c','core.hooksPath=/dev/null',...args],{
        cwd:repo,stdio:'pipe',
        env:{PATH:'/usr/bin:/bin',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',
            GIT_AUTHOR_NAME:'Dash Review',GIT_AUTHOR_EMAIL:'demo@example.invalid',
            GIT_COMMITTER_NAME:'Dash Review',GIT_COMMITTER_EMAIL:'demo@example.invalid',
            GIT_AUTHOR_DATE:'2025-01-01T00:00:00Z',GIT_COMMITTER_DATE:'2025-01-01T00:00:00Z'}
    });
    git('init','--template=','-b','main');
    mkdirSync(join(repo,'src'));
    mkdirSync(join(repo,'test'));
    const write=(path,lines)=>writeFileSync(join(repo,path),lines.join('\n')+'\n');
    const rule=body=>write('src/orders.js',['export function canCancel(status) {','  return '+body+';','}']);
    rule("status !== 'delivered'");
    git('add','.');git('commit','-m','Add cancellation rule');
    rule("status === 'created' || status === 'packing'");
    write('test/orders.test.js',[
        "import assert from 'node:assert/strict';",
        "import {canCancel} from '../src/orders.js';",'',
        "assert.equal(canCancel('packing'), true);",
        "assert.equal(canCancel('shipped'), false);",
        "assert.equal(canCancel('unknown'), false);"
    ]);
    git('add','.');git('commit','-m','Restrict cancellation to known early states');
    return repo;
}
if(import.meta.filename===process.argv[1]){
    process.umask(0o077);
    const {values}=parseArgs({options:{story:{type:'string'},media:{type:'string'},name:{type:'string'},replace:{type:'boolean'}}});
    const repo=sampleRepo();
    try{
        const dir=fileURLToPath(new URL('../../artifacts/library',import.meta.url));
        const data=loadStory({repo,input:values.story??input,media:values.media});
        console.log(await publish(data,{dir,name:values.name??'parcel',replace:values.replace??!values.name}));
    }finally{rmSync(repo,{recursive:true,force:true})}
}
