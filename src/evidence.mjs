import {readFileSync} from 'node:fs';
import Ajv from 'ajv';
import {parseJson,readInput} from './input.mjs';
import {checkSecrets} from './git.mjs';

const schema=JSON.parse(readFileSync(new URL('../schema/evidence-v1.json',import.meta.url)));
const validate=new Ajv().compile(schema);
const limit=2*1024*1024;

export function parseEvidence(bytes) {
    if(bytes.byteLength>limit)throw Error('Отчёт больше 2 МиБ');
    const report=parseJson(bytes);
    if(!validate(report))throw Error('Некорректный отчёт v1 · '+(validate.errors[0].instancePath || '/'));
    const {observedAt,revision,run}=report;
    const time=new Date(observedAt);
    if(!Number.isFinite(time.valueOf()) || time.toISOString()!==observedAt.replace(/(T\d\d:\d\d:\d\d)Z$/,'$1.000Z'))
        throw Error('Некорректная дата отчёта');
    if(run)checkSecrets(run);
    const tests=new Map();
    for(const {id,scope,status} of report.tests){
        if(tests.has(id))throw Error('Повторяющийся идентификатор теста');
        checkSecrets(scope);
        checkSecrets(id);
        tests.set(id,{scope,status});
    }
    return {revision,observedAt,run,tests};
}

export function readEvidence(path) {
    if(path===undefined)return;
    let bytes;
    try { bytes=readInput(path,limit,'Отчёт'); }
    catch(error) {
        if(error.code==='ENOENT')return;
        throw error;
    }
    return parseEvidence(bytes);
}

const outcomes={
    passed:'тест прошёл',failed:'тест не прошёл',skipped:'тест пропущен',error:'ошибка выполнения теста',
    missing:'результат отсутствует',invalid:'в отчёте указан другой тест',stale:'отчёт относится к другой версии кода'
};

export function describeCheck(check) {
    return 'Проверка «'+check.scope+'». '+(check.applicability==='current'?'По импортированному отчёту ':'Для выбранной версии ')+outcomes[check.status]+'.';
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
        if(byId.has(c.ref))throw Error('Повторяющаяся ссылка на тест');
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
    if(story.brief?.some(c=>c.check))throw Error('Глава проверки доступна только в результате');
    if(!story.result?.some(c=>c.check))return {checks,script:story};
    const result=story.result.map((chapter,index)=>{
        if(!chapter.check)return chapter;
        const check=byId.get(chapter.check);
        if(!check){
            const refs=[...byId.keys()];
            throw Error('result['+(index+1)+'] · check «'+chapter.check+'» не совпадает ни с одним ref в checks · '+(refs.length
                ?'доступные ref: '+refs.slice(0,10).join(', ')+(refs.length>10?' и ещё '+(refs.length-10):'')
                :story.checks?.length?'в checks нет записей с ref и scope':'массив checks пуст или отсутствует'));
        }
        const text=describeCheck(check);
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
