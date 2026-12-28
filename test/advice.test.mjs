import {test} from 'node:test';
import assert from 'node:assert/strict';
import {advise} from '../src/advice.mjs';

const data=(outcome,checks=[])=>({outcome,checks,steps:{brief:[{label:'First'},{label:'Second "quoted"\nline'},{label:'Third'}]}});
const counts=fields=>({criteria:3,failed:0,differs:0,partial:0,missing:0,unverified:0,confirmed:0,outside:0,outsideFailed:0,unexplained:0,...fields});
const criteria=statuses=>statuses.map(status=>({status,chapters:status==='missing'?[]:[0]}));

test('advice names missing criteria, unexplained files and the lack of test evidence, and nothing else',()=>{
    const lines=advise(data({criteria:criteria(['unverified','missing','missing']),outside:[],
        unexplained:{total:7,paths:['a.js','b.js','c.js','d.js','e.js','f.js','g.js']},counts:counts({missing:2,unverified:1,unexplained:7})}));
    assert.equal(lines.length,3);
    assert.match(lines[0],/criteria 2 "Second  quoted  line", 3 "Third"/);
    assert.match(lines[1],/^7 changed files are not shown.*a\.js, b\.js, c\.js, d\.js, e\.js and 2 more/);
    assert.match(lines[2],/Nothing is confirmed by a test/);
    // A complete, verified walkthrough gets no advice.
    assert.deepEqual(advise(data({criteria:criteria(['confirmed','confirmed','confirmed']),outside:[],unexplained:{total:0,paths:[]},
        counts:counts({confirmed:3})},[{origin:'imported',status:'passed'}])),[]);
});

test('advice follows the agreement state, stays short and is silent without an author or a summary',()=>{
    const base={criteria:criteria(['confirmed','confirmed','confirmed']),outside:[],unexplained:{total:0,paths:[]},counts:counts({confirmed:3})};
    const imported=[{origin:'imported',status:'passed'}];
    assert.match(advise(data({...base,agreement:{state:'changed',changes:[]}},imported))[0],/differ from the ones shown/);
    assert.match(advise(data({...base,agreement:{state:'none'}},imported))[0],/not shown on its own before development/);
    assert.deepEqual(advise(data({...base,agreement:{state:'same'}},imported)),[]);
    assert.deepEqual(advise(data({...base,automatic:true,unexplained:{total:3,paths:['a','b','c']}})),[]);
    assert.deepEqual(advise({checks:[],steps:{brief:[]}}),[]);
    assert.ok(advise(data({criteria:criteria(['missing','missing','missing']),outside:[],unexplained:{total:9,paths:['a']},
        counts:counts({missing:3,unexplained:9}),agreement:{state:'changed'}})).length<=6);
});

test('with a report in play, criteria that no passing test confirms are named',()=>{
    const outcome={criteria:criteria(['confirmed','unverified','unverified']),outside:[],unexplained:{total:0,paths:[]},
        counts:counts({confirmed:1,unverified:2})};
    const lines=advise(data(outcome,[{origin:'imported',status:'passed'}]));
    assert.equal(lines.length,1);
    assert.match(lines[0],/^Criteria 2, 3 have no passing test bound\. .*not covered by tests\.$/);
    assert.match(advise(data({...outcome,criteria:criteria(['confirmed','confirmed','unverified']),counts:counts({confirmed:2,unverified:1})},
        [{origin:'imported',status:'passed'}]))[0],/^Criterion 3 has no passing test bound/);
});

test('failing tests of the report that the story shows nowhere are named to the author',()=>{
    const outcome={criteria:criteria(['confirmed','confirmed','confirmed']),outside:[],unexplained:{total:0,paths:[]},counts:counts({confirmed:3})};
    const lines=advise(data(outcome,[{origin:'imported',status:'passed'}]),{unbound:['Suite::a','Suite::b']});
    assert.deepEqual(lines,['2 failing tests of the report are bound to no chapter: "Suite::a", "Suite::b". Bind the ones that belong to a criterion; show the rest with `check` and `criterion: null`, or tell the user why they fail.']);
});
