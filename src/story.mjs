import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import Ajv from 'ajv';
import {parseJson} from './input.mjs';
import {checkSecrets} from './git.mjs';
import {createResolver} from './symbols.mjs';
import {bindChecks} from './evidence.mjs';
import {summarize} from './summary.mjs';
import {openMedia} from './media.mjs';
import {prepare,mix} from './clips.mjs';
import {language,t} from './messages.mjs';
import {version} from './home.mjs';

const schema = JSON.parse(readFileSync(new URL('../schema/dashboard-v1.json', import.meta.url)));
const valid = new Ajv({strictRequired:false}).compile(schema);
// The message is a function, so that only a failed check words it.
const requireValue = (condition, message) => { if (!condition) throw Error(message()); };

export function parseStory(bytes) {
    requireValue(bytes.byteLength <= 512 * 1024, () => t('story.tooLarge'));
    const story = parseJson(bytes,{onText:checkSecrets});
    if (!valid(story)) {
        const error = valid.errors[0];
        const field = error.params.missingProperty || error.params.additionalProperty || error.keyword;
        throw Error(t('story.invalid', {path:error.instancePath || '/', field:field.slice(0,80).replace(/[\x00-\x1f]/g,'')}));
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
    // Text that the engine writes into the walkthrough is in the language of the story, not of the operator.
    const lang = story.lang ?? language();
    const {checks,script} = bindChecks(story,head,evidence);
    if(script!==story && story.voices?.some(v=>!v.result?.fingerprint))
        throw Error(t('story.checkNeedsTrack'));
    const resolve = createResolver();
    const {project,title,task,source,usage} = story;
    const files = [], media = openMedia(mediaDir);
    const defaultView = file => file.previous === null ? 'after' : file.current === null ? 'before'
        : file.edits.length ? 'diff' : 'after';

    function anchor(ref, phase, requested, where) {
        const {path,label,note,symbol} = ref;
        requireValue(Object.hasOwn(sources,path), () => t('story.addPath',{where}));
        const file = sources[path];
        const view = requested ?? (phase === 'brief' ? 'before' : defaultView(file));
        const old = view === 'before';
        requireValue(phase !== 'brief' || old, () => t('story.briefBefore',{where}));
        requireValue(view !== 'diff' || file.edits.length, () => t('story.noDiff',{where}));
        const bytes = old ? file.previous : file.current;
        requireValue(bytes !== null, () => t('story.fileAbsent',{where}));
        let line=ref.line;
        if(symbol){
            try { line=resolve({path,text:bytes,symbol}); }
            catch(error) { throw Error(t('story.symbol',{where,side:t(old?'story.before':'story.after'),message:error.message})); }
        }
        const before = lines(file.previous), after = lines(file.current);
        requireValue(line <= Math.max(1,old ? before : after), () => t('story.lineOutside',{where}));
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
            // A task chapter marked `context` is background, not a criterion: nothing in the result can answer it.
            const background = n => Boolean(story.brief?.[n]?.context);
            let criterion = phase === 'result' && story.brief
                ? (ch.criterion === null ? null : (ch.criterion ?? i+1) - 1) : i;
            requireValue(!ch.context || phase === 'brief', () => t('story.contextInBrief',{where}));
            requireValue(phase !== 'result' || ch.criterion == null || !background(criterion), () => t('story.criterionIsContext',{where}));
            if (phase === 'result' && ch.criterion === undefined && background(criterion)) criterion = null;
            requireValue(ch.criterion===undefined || (phase === 'result' && story.brief), () => t('story.criterionNeedsBrief',{where}));
            requireValue(!story.brief || criterion < story.brief.length, () => t('story.noCriterion',{where}));
            // The verdict is the author's claim about a result chapter. A check chapter speaks through its report.
            requireValue(ch.verdict===undefined || phase === 'result', () => t('story.verdictInResult',{where}));
            requireValue(ch.verdict===undefined || !ch.check, () => t('story.verdictOnCheck',{where}));
            const id = anchor(ch, phase, ch.view, where);
            const main = files.at(-1);
            const tabs = [id,...(ch.tabs || []).map((t,j) => anchor(t,phase,t.view,where+'.tabs['+(j+1)+']'))];
            const target = {id,view:main.view};
            if (ch.frames) Object.assign(target, media.frames(ch.frames,where));
            return {criterion,context:ch.context||undefined,check:ch.check,verdict:ch.verdict==='done'?undefined:ch.verdict,label:ch.title,caption:ch.text,detail:ch.detail || ch.note || ch.text,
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
    const voices = media.tracks(tracks,steps,recordings,lang);
    const id = createHash('sha256').update(JSON.stringify({base,head,story,checks:checks.some(c=>c.ref)?checks:undefined,media:media.fingerprints,
        narrator:recordings ? narration.label : undefined})).digest('hex');
    // `summary` holds the line totals. The summary of criteria is `outcome`: absent while only the task is shown.
    // `engine` says which version built the file. It is not part of the id: the same story stays the same walkthrough.
    return {id,engine:version,lang,project,title,task:task || project,source:source || t('story.noSource',{},lang),usage,
        base,head,worktree:snapshot.worktree,paths,sources,changes,checks,files,steps,summary,
        outcome:summarize({steps,files,changes,checks}),voices,screens:media.screens};
}
