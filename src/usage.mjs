import {parseJson,readInput} from './input.mjs';
import {checkSecrets} from './git.mjs';

const counters={input:'input_tokens',output:'output_tokens',cacheRead:'cache_read_input_tokens',cacheWrite:'cache_creation_input_tokens'};
const keys=Object.keys(counters);
const limit=16*1024*1024;
const ensure=(condition,message)=>{if(!condition)throw Error(message)};
const validCount=n=>Number.isSafeInteger(n) && n>=0;
const measures=usage=>{
    const counts={};
    for(const [key,field] of Object.entries(counters)){
        const value=usage?.[field];
        if(value==null && key.startsWith('cache'))continue;
        ensure(validCount(value),'Неполные или некорректные измерения токенов');
        counts[key]=value;
    }
    return counts;
};

// A structured export may contain private prompts and source text. Only retain IDs
// for grouping in memory. Never include messages or parser diagnostics in the output.
export function extractUsage(bytes,{session=false,turn}={}) {
    ensure(bytes.length<=limit,'Экспорт превышает 16 МиБ');
    ensure(session?turn===undefined:Number.isSafeInteger(turn)&&turn>0,'Выберите --session или --turn с единицы');
    let records;
    try {
        const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes).trim();
        const lines=text.split('\n');
        if(!text || lines.length>100000)throw Error();
        const decode=line=>parseJson(Buffer.from(line),{checkText:false,maxDepth:48});
        try { records=lines.filter(l=>l.trim()).map(decode); }
        catch { records=[decode(text)]; }
    } catch { throw Error('Нужен завершённый экспорт JSON или JSONL'); }

    const messages=new Map();
    let id,number=1,last,open=false;
    for(const event of records){
        ensure(typeof event?.type==='string','Неизвестная структура экспорта');
        if(!['assistant','result'].includes(event.type))continue;
        if(event.type==='assistant' && typeof event.parent_tool_use_id==='string' && event.parent_tool_use_id)continue;
        ensure(typeof event.session_id==='string' && event.session_id.trim(),'Нет идентификатора сессии');
        id??=event.session_id;
        ensure(id===event.session_id,'В экспорте смешаны разные сессии');
        if(event.type==='result'){
            if(!session && number===turn){
                ensure(messages.size>0,'В этом ходе нет измерений основного агента');
                const totals={};
                for(const key of keys){
                    let sum=0;
                    for(const counts of messages.values()){
                        if(counts[key]===undefined){sum=undefined;break}
                        sum+=counts[key];
                        ensure(validCount(sum),'Сумма токенов вне допустимого диапазона');
                    }
                    if(sum!==undefined)totals[key]=sum;
                }
                last={source:'Claude Code · ход '+turn+' · основной агент, без субагентов',requests:messages.size,...totals};
            } else if(session)last={source:'Claude Code · итоговый счётчик сессии из экспорта',...measures(event.usage)};
            number++;
            open=false;
            continue;
        }
        open=true;
        if(session||number!==turn)continue;
        ensure(event.parent_tool_use_id===null || event.parent_tool_use_id===undefined,'Некорректное поле родительского вызова');
        const key=event.message?.id;
        ensure(typeof key==='string' && key.trim() && key.length<=256,'Неизвестный идентификатор ответа');
        const counts=measures(event.message.usage);
        const previous=messages.get(key);
        ensure(!previous||keys.every(k=>counts[k]===previous[k]),'У одного ответа разные измерения');
        messages.set(key,counts);
    }
    ensure(last && (!session||!open),'Нет завершённого результата для выбранной области');
    return last;
}

export function exportUsage(path,options) {
    return extractUsage(readInput(path,limit,'Экспорт'),options);
}

// This is the only input format accepted by the builder. It cannot open a session log.
export function readUsage(path) {
    if(path===undefined)return;
    const usage=parseJson(readInput(path,16384,'Статистика'));
    ensure(usage && typeof usage.source==='string' && usage.source.length<=3000 &&
        Object.keys(usage).every(key=>key==='source'||keys.includes(key)||key==='requests') &&
        validCount(usage.input) && validCount(usage.output) &&
        [...keys,'requests'].every(k=>!(k in usage)||validCount(usage[k])),'Укажите только подготовленные счётчики usage');
    checkSecrets(usage.source);
    return usage;
}
