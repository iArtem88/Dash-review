import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {parseEvidence} from './evidence.mjs';
import {checkSecrets} from './git.mjs';
import {readInput} from './input.mjs';
import {dictionaries,t} from './messages.mjs';

const parser=fileURLToPath(new URL('./junit.py',import.meta.url));
const limit=2*1024*1024;
// The parser refuses with a code and parameters. Only its fixed vocabulary (element and attribute names,
// statuses), integers and the parser library's own error text may reach a message, never document content.
const word=value=>typeof value==='string' && /^[a-z][a-z-]{0,15}$/.test(value);
const safe=value=>value===null || Number.isSafeInteger(value) || word(value) || Array.isArray(value) && value.every(word);

function refusal(output) {
    try {
        const {code,line,column,...params}=JSON.parse(output);
        const key='refusal.'+code;
        if (!Object.hasOwn(dictionaries.en,key) || ![line,column].every(n=>n===undefined || Number.isSafeInteger(n)) ||
            !Object.entries(params).every(([name,value])=>name==='detail' ? /^[\w ,.:;()'-]{1,120}$/.test(value) : safe(value))) throw Error();
        if (params.allowed) params.list=params.allowed.join(', ');
        if (code==='misplaced') Object.assign(params,{
            what:params.element ? t('junit.element',params) : t('junit.unknownElement'),
            where:params.parent ? t('junit.inside',params) : t('junit.atRoot'),
            hint:params.list ? t('junit.allowed',params) : t('junit.noChildren')});
        const reason=t(key,params);
        return line===undefined ? reason : t('junit.at',{line,column,reason});
    } catch { return t('junit.failed'); }
}

export function importJUnit({path,revision,observedAt,run}) {
    const report={version:1,revision,observedAt,tests:[]};
    if (run!==undefined) report.run=run;
    const input=readInput(path,limit,'JUnit');
    // XML, names and diagnostics must never enter argv, the shell or error messages.
    // The parser answers a refusal with a code, a position and counters. The message is worded here.
    const result=spawnSync('/usr/bin/python3',['-I','-B','-S',parser],{
        input,timeout:5000,killSignal:'SIGKILL',maxBuffer:limit,env:{PATH:'/usr/bin:/bin'}
    });
    if (result.error || result.signal || result.stderr.length) throw Error(t('junit.python'));
    const output=result.stdout.toString('utf8');
    if (result.status!==0) throw Error(t('junit.refused',{reason:result.status===2 && output.length<=1024 ? refusal(output) : t('junit.failed')}));
    for (const [scope,status,line] of JSON.parse(output)) {
        try { checkSecrets(scope); }
        catch { throw Error(t('junit.secretName',{line})); }
        const id='junit-'+createHash('sha256').update(scope).digest('hex');
        report.tests.push({id,scope,status});
    }
    // Apply the same metadata, ID and secret checks as a native report.
    parseEvidence(Buffer.from(JSON.stringify(report)+'\n'));
    return report;
}
