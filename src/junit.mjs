import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {parseEvidence} from './evidence.mjs';
import {checkSecrets} from './git.mjs';
import {readInput} from './input.mjs';

const parser=fileURLToPath(new URL('./junit.py',import.meta.url));
const limit=2*1024*1024;

export function importJUnit({path,revision,observedAt,run}) {
    const report={version:1,revision,observedAt,tests:[]};
    if (run!==undefined) report.run=run;
    const input=readInput(path,limit,'JUnit');
    // XML, names and diagnostics must never enter argv, the shell or error messages.
    // The parser words a refusal itself from fixed vocabulary, a position and counters.
    const result=spawnSync('/usr/bin/python3',['-I','-B','-S',parser],{
        input,timeout:5000,killSignal:'SIGKILL',maxBuffer:limit,env:{PATH:'/usr/bin:/bin'}
    });
    if (result.error || result.signal || result.stderr.length) throw Error('Не удалось прочитать JUnit с помощью Python 3');
    const output=result.stdout.toString('utf8');
    if (result.status!==0) throw Error('JUnit · '+(result.status===2 && /^[^\p{Cc}]{1,400}$/u.test(output)?output:'не удалось импортировать отчёт'));
    for (const [scope,status,line] of JSON.parse(output)) {
        try { checkSecrets(scope); }
        catch { throw Error('JUnit · строка '+line+' · имя теста из атрибутов testcase похоже на секрет'); }
        const id='junit-'+createHash('sha256').update(scope).digest('hex');
        report.tests.push({id,scope,status});
    }
    // Apply the same metadata, ID and secret checks as a native report.
    parseEvidence(Buffer.from(JSON.stringify(report)+'\n'));
    return report;
}
