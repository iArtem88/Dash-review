import {readFileSync} from 'node:fs';
import Ajv from 'ajv';
import {parseJson,readInput} from './input.mjs';
import {checkSecrets} from './git.mjs';
import {language,t} from './messages.mjs';

const schema=JSON.parse(readFileSync(new URL('../schema/evidence-v1.json',import.meta.url)));
const validate=new Ajv().compile(schema);
const limit=2*1024*1024;

export function parseEvidence(bytes) {
    if(bytes.byteLength>limit)throw Error(t('evidence.tooLarge'));
    const report=parseJson(bytes);
    if(!validate(report))throw Error(t('evidence.invalid',{path:validate.errors[0].instancePath || '/'}));
    const {observedAt,revision,run}=report;
    const time=new Date(observedAt);
    if(!Number.isFinite(time.valueOf()) || time.toISOString()!==observedAt.replace(/(T\d\d:\d\d:\d\d)Z$/,'$1.000Z'))
        throw Error(t('evidence.date'));
    if(run)checkSecrets(run);
    const tests=new Map();
    for(const {id,scope,status} of report.tests){
        if(tests.has(id))throw Error(t('evidence.duplicateTest'));
        checkSecrets(scope);
        checkSecrets(id);
        tests.set(id,{scope,status});
    }
    return {revision,observedAt,run,tests};
}

export function readEvidence(path) {
    if(path===undefined)return;
    let bytes;
    try { bytes=readInput(path,limit,t('label.report')); }
    catch(error) {
        if(error.code==='ENOENT')return;
        throw error;
    }
    return parseEvidence(bytes);
}

// The sentence shown and spoken for a check. It is built from the report alone, one fixed sentence per status
// (passed, failed, skipped, error, missing, invalid, stale), in the language of the walkthrough.
export function describeCheck(check,lang=language()) {
    return t('check.'+check.status,{scope:check.scope},lang);
}

// The names for the author of a story: read from the report again, quietly, outside the walkthrough.
export function unboundNames(story,head,path) {
    try { return unboundFailures(story,head,readEvidence(path)); } catch { return []; }
}

// Tests of the report for this very revision that failed and that the story binds to nothing. Their number goes into
// the summary; their names stay out of the walkthrough and are given only to the author, who can read the report anyway.
export function unboundFailures(story,head,evidence) {
    if(!evidence || evidence.revision!==head)return [];
    const bound=new Set((story.checks??[]).map(c=>c.ref));
    return [...evidence.tests].filter(([id,test])=>['failed','error'].includes(test.status) && !bound.has(id)).map(([,test])=>test.scope);
}

// Only caller-selected test IDs and matching scopes may enter a review.
export function bindChecks(story,head,evidence) {
    const byId=new Map();
    const checks=(story.checks??[]).map(c=>{
        if(!c.ref){
            const stale=c.revision!==head;
            return {...c,origin:'author',outcome:c.status,applicability:stale?'stale':'current',
                status:stale?'stale':c.status};
        }
        if(byId.has(c.ref))throw Error(t('evidence.duplicateRef'));
        checkSecrets(c.scope);
        const test=evidence?.tests.get(c.ref);
        const applicability=!test?'missing':test.scope!==c.scope?'invalid':evidence.revision===head?'current':'stale';
        const check={name:c.name,ref:c.ref,scope:c.scope,applicability,origin:test?'imported':null,status:applicability};
        if(applicability==='current'||applicability==='stale'){
            Object.assign(check,{outcome:test.status,observedAt:evidence.observedAt,revision:evidence.revision,run:evidence.run});
            if(applicability==='current')check.status=test.status;
        }
        byId.set(c.ref,check);
        return check;
    });
    if(story.brief?.some(c=>c.check))throw Error(t('evidence.checkInBrief'));
    if(!story.result?.some(c=>c.check))return {checks,script:story};
    const result=story.result.map((chapter,index)=>{
        if(!chapter.check)return chapter;
        const check=byId.get(chapter.check);
        if(!check){
            const refs=[...byId.keys()];
            const hint=refs.length?t(refs.length>10?'evidence.refsMore':'evidence.refs',{refs:refs.slice(0,10).join(', '),count:refs.length-10})
                :t(story.checks?.length?'evidence.noRefs':'evidence.noChecks');
            throw Error(t('evidence.unknownCheck',{index:index+1,check:chapter.check,hint}));
        }
        const text=describeCheck(check,story.lang);
        return {...chapter,text,detail:text};
    });
    return {checks,script:{...story,result}};
}

export function summarizeChecks(checks) {
    const count=state=>checks.filter(c=>c.applicability===state).length;
    return {stale:count('stale'),missing:count('missing'),invalid:count('invalid'),
        failed:checks.filter(c=>['failed','error'].includes(c.status)).length,
        imported:checks.filter(c=>c.origin==='imported'&&c.applicability==='current').length};
}
