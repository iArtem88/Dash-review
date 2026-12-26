import {randomUUID} from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {Questions} from '../src/questions.mjs';
import {serve} from '../src/server.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

function fixture(){
    const questions=new Questions();
    questions.register({id:'demo',steps:{result:[{label:'Смысл',target:{id:'f0'}}]},head:'h',
        files:[{id:'f0',path:'x'}],sources:{x:{previous:null,current:'code\n'}}});
    const ask={request:randomUUID(),story:'demo',thread:'t1',view:'f0',line:1,
        version:'after',chapter:0,second:1,phase:'result',question:'Что изменилось?'};
    return {questions,ask};
}
test('submission is idempotent and bound to the published story and side',async()=>{
    const {questions:q,ask}=fixture();
    for(const changes of [{story:'bad'},{version:'before'},{line:2},{chapter:-1},{view:'missing'},{phase:'brief'}])
        assert.throws(()=>q.submit({...ask,...changes}));
    assert.equal(q.submit(ask).state,'queued');
    assert.equal(q.submit(ask).state,'queued');
    assert.throws(()=>q.submit({...ask,question:'redirect'}));
    assert.throws(()=>q.answer(ask.request,'too early'));
    assert.equal((await q.next()).request,ask.request);
    assert.equal((await q.next()).state,'empty');
    q.answer(ask.request,'ответ');
    assert.equal(q.status(ask.request).answer,'ответ');
    assert.throws(()=>q.answer(ask.request,'duplicate'));
});
test('cancelling a wait does not consume questions',async()=>{
    const {questions:q,ask}=fixture();
    const c=new AbortController();
    const pending=q.next(45,c.signal);c.abort();
    assert.equal((await pending).state,'cancelled');
    q.submit(ask);assert.equal((await q.next()).state,'received');
});
test('HTTP queue accepts only same-origin JSON within a live review',async t=>{
    const {questions,ask}=fixture();
    const dir=mkdtempSync(join(tmpdir(),'questions-'));
    const {server,url}=await serve({dir,questions});
    t.after(()=>{server.close();rmSync(dir,{recursive:true,force:true})});
    const origin=new URL(url).origin;
    const send=(from=origin)=>fetch(url+'questions',{method:'POST',headers:{Origin:from,
        'Content-Type':'application/json','Sec-Fetch-Site':'same-origin'},body:JSON.stringify(ask)});
    assert.equal((await send('https://invalid.invalid')).status,404);
    assert.equal((await send()).status,200);
    assert.equal((await fetch(url+'questions/'+randomUUID())).status,404);
    assert.equal((await questions.next()).request,ask.request);
});

test('MCP rejects uncommitted files unless enabled by the host and requested by the caller',async()=>{
    const {createBridge}=await import('../src/bridge.mjs');
    const bridge=createBridge({});
    const ask=(method,params)=>bridge.handle({id:1,jsonrpc:'2.0',method,params});
    const list=await ask('tools/list');
    assert(list.result.tools.every(tool=>!('worktree' in tool.inputSchema.properties)));
    const request=await ask('tools/call',{name:'dash_review_auto',arguments:{paths:['file.js'],worktree:true}});
    assert.equal(request.result.isError,true);
    assert.match(request.result.content[0].text,/аргументы/);
    const result=await ask('tools/call',{name:'dash_review_publish',arguments:{story:{version:1,
        title:'Test',project:'Test',base:'HEAD',head:'WORKTREE',files:['file.js'],
        result:[{title:'Test',text:'Test',path:'file.js',line:1}]}}});
    assert.equal(result.result.isError,true);
    assert.match(result.result.content[0].text,/worktree/);
    await bridge.close();
});
