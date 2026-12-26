import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {statSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {t} from './messages.mjs';

export function vosk(path) {
    // Only the operator can select native libraries. A story cannot enable dictation.
    const dir=realpathSync(path);
    if(!statSync(join(dir,'vosk/libvosk.so')).isFile() ||
       !statSync(join(dir,'vosk-model-small-ru-0.22')).isDirectory()){
        throw Error(t('vosk.install'));
    }
    const file=fileURLToPath(new URL('./vosk.py',import.meta.url));
    return pcm=>new Promise((resolve,reject)=>{
        const child=execFile('/usr/bin/python3',['-I','-B',file,dir],{
            timeout:25000,maxBuffer:65536,env:{PATH:'/usr/bin:/bin',OPENBLAS_NUM_THREADS:'1'}
        },(error,out)=>{
            if(error)return reject(error);
            try{resolve(JSON.parse(out).text)}catch(e){reject(e)}
        });
        child.stdin.on('error',reject);
        child.stdin.end(pcm);
    });
}
