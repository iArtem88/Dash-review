import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import Ajv from 'ajv';
import {parseJson} from './input.mjs';
import {checkSecrets} from './git.mjs';
import {createResolver} from './symbols.mjs';
import {bindChecks} from './evidence.mjs';
import {openMedia} from './media.mjs';
import {prepare,mix} from './clips.mjs';

const schema = JSON.parse(readFileSync(new URL('../schema/dashboard-v1.json', import.meta.url)));
const valid = new Ajv({strictRequired:false}).compile(schema);
const requireValue = (condition, message) => { if (!condition) throw Error(message); };

export function parseStory(bytes) {
    requireValue(bytes.byteLength <= 512 * 1024, 'Сценарий больше 512 КиБ');
    const story = parseJson(bytes,{onText:checkSecrets});
    if (!valid(story)) {
        const error = valid.errors[0];
        const field = error.params.missingProperty || error.params.additionalProperty || error.keyword;
        throw Error('Некорректный сценарий v1 · ' + (error.instancePath || '/') + ' · ' + field.slice(0,80).replace(/[\x00-\x1f]/g,''));
    }
    return story;
}

function lines(text) {
    return text ? text.split('\n').length - Number(text.endsWith('\n')) : 0;
}

// Map a one-based anchor through the zero-based edit ranges.
function counterpart(line, edits, reverse, total) {
    if (!total) return 1;
    let delta = 0;
    for (const [a,b,c,d] of edits) {
        const [start,count,dest,size] = reverse ? [c,d,a,b] : [a,b,c,d];
        if (line <= start) break;
        if (line <= start + count) return Math.min(total, dest + Math.max(1, Math.min(line - start, size)));
        delta += size - count;
    }
    return Math.max(1, Math.min(line + delta, total));
}

export function compileStory(story, snapshot, mediaDir, narration, evidence) {
    const {base,head,paths,sources,changes} = snapshot;
    const {checks,script} = bindChecks(story,head,evidence);
    if(script!==story && story.voices?.some(v=>!v.result?.fingerprint))
        throw Error('Для главы проверки соберите привязанную к тексту дорожку результата через assemble');
    const resolve = createResolver();
    const {project,title,task,source,usage} = story;
    const files = [], media = openMedia(mediaDir);
    const defaultView = file => file.previous === null ? 'after' : file.current === null ? 'before'
        : file.edits.length ? 'diff' : 'after';

    function anchor(ref, phase, requested, where) {
        const {path,label,note,symbol} = ref;
        requireValue(Object.hasOwn(sources,path), where + ' · добавьте путь в files');
        const file = sources[path];
        const view = requested ?? (phase === 'brief' ? 'before' : defaultView(file));
        const old = view === 'before';
        requireValue(phase !== 'brief' || old, where + ' · задача привязывается к исходному снимку');
        requireValue(view !== 'diff' || file.edits.length, where + ' · у файла нет сравнимых изменений');
        const bytes = old ? file.previous : file.current;
        requireValue(bytes !== null, where + ' · файл отсутствует в выбранной ревизии');
        let line=ref.line;
        if(symbol){
            try { line=resolve({path,text:bytes,symbol}); }
            catch(error) { throw Error(where+' · '+(old?'до':'после')+' · '+error.message); }
        }
        const before = lines(file.previous), after = lines(file.current);
        requireValue(line <= Math.max(1,old ? before : after), where + ' · строка за пределами файла');
        const start = file.current === null ? null : old ? counterpart(line,file.edits,false,after) : line;
        const oldStart = file.previous === null ? null : old ? line : counterpart(line,file.edits,true,before);
        const id = 'f' + files.length;
        const name = label || path.split('/').at(-1);
        files.push({id,path,start,oldStart,view,name,note:note || symbol || path});
        return id;
    }

    const steps = {};
    for (const phase of ['brief','result']) {
        steps[phase] = (script[phase] || []).map((ch,i) => {
            const where = phase + '[' + (i+1) + ']';
            const criterion = phase === 'result' && story.brief
                ? (ch.criterion === null ? null : (ch.criterion ?? i+1) - 1) : i;
            requireValue(ch.criterion===undefined || (phase === 'result' && story.brief), where + ' · criterion требует связанной задачи');
            requireValue(!story.brief || criterion < story.brief.length, where + ' · нет такого критерия задачи');
            const id = anchor(ch, phase, ch.view, where);
            const main = files.at(-1);
            const tabs = [id,...(ch.tabs || []).map((t,j) => anchor(t,phase,t.view,where+'.tabs['+(j+1)+']'))];
            const target = {id,view:main.view};
            if (ch.frames) Object.assign(target, media.frames(ch.frames,where));
            return {criterion,check:ch.check,label:ch.title,caption:ch.text,detail:ch.detail || ch.note || ch.text,
                target,tabs,seconds:ch.seconds ?? Math.max(3, Math.min(90,ch.text.length/13))};
        });
    }
    for (const path of story.files) {
        if (!files.some(f => f.path === path)) {
            const file = sources[path];
            const line = Math.max(1,Math.min((file.edits[0]?.[2] ?? 0)+1,lines(file.current)));
            anchor({path,line},'result',undefined,'files');
        }
    }
    const summary = {added:0,deleted:0};
    for (const f of Object.values(sources)) {
        if (f.previous === null) summary.added += lines(f.current);
        if (f.current === null) summary.deleted += lines(f.previous);
        for (const [,minus,,plus] of f.edits) {
            summary.added += plus;
            summary.deleted += minus;
        }
    }
    let tracks = story.voices, recordings;
    if (narration && !tracks?.length) {
        const {label,onMissing} = narration;
        const audio = prepare(script,label,mediaDir);
        if (audio.missing.length) onMissing(audio.missing);
        else {
            const mixed = mix(audio);
            recordings = mixed.recordings;
            tracks = [{label,...mixed.tracks}];
        }
    }
    const voices = media.tracks(tracks,steps,recordings);
    const id = createHash('sha256').update(JSON.stringify({base,head,story,checks:checks.some(c=>c.ref)?checks:undefined,media:media.fingerprints,
        narrator:recordings ? narration.label : undefined})).digest('hex');
    return {id,project,title,task:task || project,source:source || 'Источник не указан',usage,
        base,head,worktree:snapshot.worktree,paths,sources,changes,checks,files,steps,summary,voices,screens:media.screens};
}
