import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {extractUsage,readUsage} from '../src/usage.mjs';
import {sampleRepo,input} from '../examples/dashboard/demo.mjs';

const session_id='sensitive-session';
const counts={input_tokens:150,output_tokens:21,cache_read_input_tokens:200,cache_creation_input_tokens:3};
const response=(id,usage=counts)=>({session_id,type:'assistant',parent_tool_use_id:null,
    message:{id,usage,content:[{text:'private source',type:'text'}]}});
const result={session_id,type:'result',usage:counts,result:'private response',total_cost_usd:123};
const line=(...events)=>Buffer.from(events.map(e=>JSON.stringify(e)).join('\n'));
const first=[response('a'),response('a'),result];
const next=[response('b'),{...response('nested'),parent_tool_use_id:'child'},response('c'),{...result,usage:{
    ...counts,input_tokens:9200,output_tokens:1200}}];

test('a selected turn counts distinct responses once and leaves logs, agent text and other work out',()=>{
    const raw=line({type:'system',text:''},...first,...next);
    const totals=extractUsage(raw,{turn:2});
    assert.deepEqual(totals,{source:'Claude Code · ход 2 · основной агент, без субагентов',
        requests:2,input:300,output:42,cacheRead:400,cacheWrite:6});
    assert.equal(extractUsage(raw,{turn:1}).requests,1);
    assert.doesNotMatch(JSON.stringify(totals),/sensitive|private|123/);
    const full=extractUsage(raw,{session:true});
    assert.equal(full.input,9200);
    assert.equal(full.output,1200);
    assert(!('requests' in full));
    assert.equal(extractUsage(Buffer.from(JSON.stringify(result,null,2)),{session:true}).output,21);
});

test('missing cache information stays unknown and malformed or ambiguous counters are rejected',()=>{
    const incomplete=response('b',{input_tokens:10,output_tokens:5});
    const unknown=extractUsage(line(response('a'),incomplete,result),{turn:1});
    assert.equal(unknown.cacheRead,undefined);
    assert.equal(unknown.cacheWrite,undefined);
    assert.equal(unknown.input,160);
    for(const raw of [
        line(response('a')),line(result),line(response('x'),response('x',{...counts,output_tokens:2}),result),
        line(response('x'),{...result,session_id:'other'}),
        line(response('x',{input_tokens:-1}),result),
        line(response('x',{...counts,input_tokens:Number.MAX_SAFE_INTEGER}),response('y'),result),
        Buffer.from('{"type":"result","type":"result","secret":"confidential"}')
    ])assert.throws(()=>extractUsage(raw,{turn:1}));
    assert.throws(()=>extractUsage(line(...first),{turn:1,session:true}));
    assert.throws(()=>extractUsage(line(...first),{turn:2}));
    assert.throws(()=>extractUsage(line(...first,response('late')),{session:true}));
    assert.throws(()=>extractUsage(Buffer.from('{"sensitive":broken}'),{turn:1}),e=>!e.message.includes('sensitive'));
});

test('CLI projection works outside the checkout without a model or rendering',t=>{
    const dir=mkdtempSync(join(tmpdir(),'dash-review-counts-')),repo=sampleRepo();
    t.after(()=>{for(const path of [dir,repo])rmSync(path,{recursive:true,force:true})});
    const raw=join(dir,'export.jsonl'),summary=join(dir,'counts.json');
    const cli=(...args)=>execFileSync(process.execPath,['src/cli.mjs',...args],{encoding:'utf8',stdio:'pipe'});
    writeFileSync(raw,line(...first));
    writeFileSync(summary,cli('usage',raw,'--turn','1'));
    const projected=readUsage(summary);
    assert.equal(projected.input,150);
    assert.throws(()=>readUsage(raw));
    const output=cli('auto','--repo',repo,'--file','src/orders.js','--usage',summary,'--json');
    assert.deepEqual(JSON.parse(output).usage,projected);
    assert(!output.includes(session_id));
    assert.doesNotThrow(()=>cli('validate',input,'--repo',repo,'--usage',summary));
    const duplicate=join(dir,'story.json');
    writeFileSync(duplicate,output);
    assert.throws(()=>cli('validate',duplicate,'--repo',repo,'--usage',summary),/один источник/);
    writeFileSync(summary,JSON.stringify({...projected,transcript:'leak'}));
    assert.throws(()=>readUsage(summary));
});
