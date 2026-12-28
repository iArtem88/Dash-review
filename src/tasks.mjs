// The engine's memory of a task: which criteria were shown before development and how the last result was judged.
// With it a result can be compared with the task as it was shown on its own, and with the previous result.
// One small JSON file per task lives in <data>/tasks. The comparison is pure. Only the store touches the disk,
// and nothing here can fail a build: whatever goes wrong with the memory becomes a note for the caller.
import {createHash, randomUUID} from 'node:crypto';
import {closeSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {dataRoot} from './home.mjs';
import {parseStory} from './story.mjs';
import {statuses} from './summary.mjs';
import {t} from './messages.mjs';

const format = 'dash-review-task-v1';
// A criterion text is compared as a digest of the whole and kept as its beginning.
export const limits = {showings: 10, briefBytes: 64 * 1024, text: 1000, was: 300, changes: 50, fileBytes: 2 * 1024 * 1024};

const squeeze = text => String(text ?? '').replace(/\s+/g, ' ').trim();
const cut = (text, limit) => {
    const chars = Array.from(text);
    return chars.length <= limit ? text : chars.slice(0, limit - 1).join('') + '…';
};

// The criteria of a task are its chapters that are not background. Titles and texts are compared with runs of
// whitespace collapsed and exactly otherwise.
export function criteriaOf(chapters = []) {
    return chapters.filter(chapter => !chapter.context).map(chapter => {
        const text = squeeze(chapter.text);
        return {title: squeeze(chapter.title), text: cut(text, limits.text), digest: createHash('sha256').update(text).digest('hex').slice(0, 32)};
    });
}

// `shown` are the criteria of the task as it was shown on its own, `current` the ones that come with the result.
// A criterion is found by its title; with several of the same title, in their order. The same title with another
// text is `reworded`, and `was` holds the text shown before. What is left on both sides is paired in order as
// `reworded` when the two lists are equally long (`was` is then the title shown before), and reported as `added`
// and `removed` otherwise. The order of the criteria alone is not a change.
export function compareCriteria(shown, current) {
    const left = [...shown];
    const found = current.map(item => {
        const at = left.findIndex(old => old.title === item.title);
        return at < 0 ? undefined : left.splice(at, 1)[0];
    });
    const paired = shown.length === current.length;
    let next = 0;
    const changes = current.flatMap((item, index) => {
        const old = found[index];
        if (old) return old.digest === item.digest ? [] : [{kind: 'reworded', title: item.title, was: cut(old.text, limits.was)}];
        return [paired ? {kind: 'reworded', title: item.title, was: left[next++].title} : {kind: 'added', title: item.title}];
    });
    if (!paired) for (const old of left) changes.push({kind: 'removed', title: old.title});
    return changes.length ? {state: 'changed', changes: changes.slice(0, limits.changes)} : {state: 'same'};
}

// The story as it is compiled. With remembered chapters: they stand where an author puts them, before `result`,
// and the whole passes the same validation as any story. With null the remembered chapters did not fit, so the
// links of the result chapters have nothing to point at and are dropped.
export class MissingTask extends Error {}
export function completeStory(story, brief) {
    if (brief === undefined) return story;
    // Without the remembered task a link to a criterion points at nothing. Building on without criteria would hand
    // the developer a walkthrough that silently lost them: the author gets a refusal to act on instead.
    if (brief === null) {
        if (story.result.some(chapter => Number.isInteger(chapter.criterion))) throw new MissingTask();
        return {...story, result: story.result.map(({criterion, ...chapter}) => chapter)};
    }
    // With a remembered task every link is the author's: a chapter that names no criterion stands outside them,
    // it is not tied to one by its position.
    const result = story.result.map(chapter => Object.hasOwn(chapter, 'criterion') ? chapter : {...chapter, criterion: null});
    const entries = Object.entries(story).flatMap(([key, value]) => key === 'result' ? [['brief', brief], [key, result]] : [[key, value]]);
    return parseStory(Buffer.from(JSON.stringify(Object.fromEntries(entries))));
}

// What a published walkthrough adds to the memory of its task, and what the memory adds to the summary of a result.
// Returns the next record, or the same one when there is nothing new. `data.outcome` gets `agreement`, `previousAt`
// and `was` on the criteria whose status moved. `data.id` is not touched.
export function advance(record, {story, data, reused = false}, at) {
    if (!data.outcome) {
        // The task on its own. Showing the very same thing again changes nothing: the first time stays.
        const brief = story.brief;
        const entry = {at, base: data.base, lang: data.lang, criteria: criteriaOf(brief),
            brief: Buffer.byteLength(JSON.stringify(brief)) <= limits.briefBytes ? brief : null};
        const last = record.showings.at(-1);
        if (last && JSON.stringify({...last, at}) === JSON.stringify(entry)) return record;
        return {...record, showings: [...record.showings, entry].slice(-limits.showings)};
    }
    const {outcome} = data;
    // What was agreed is the task as last shown before the first result was built. A task shown again after that is a
    // revision: it never becomes the baseline quietly, the summary names it instead.
    const started = record.started;
    const shown = started ? record.showings.findLast(entry => entry.at <= started) : record.showings.at(-1);
    const revised = started ? record.showings.findLast(entry => entry.at > started) : undefined;
    const compared = shown ? compareCriteria(shown.criteria, criteriaOf(story.brief)) : {state: 'none'};
    outcome.agreement = {state: compared.state, ...(shown && {shownAt: shown.at}), ...(revised && {revisedAt: revised.at}),
        ...(reused && {reused: true}), ...(compared.changes && {changes: compared.changes})};
    // The previous result is the latest one remembered under another walkthrough id: building the same walkthrough
    // again compares it with the same predecessor and leaves the record as it is.
    const previous = record.results.findLast(result => result.id !== data.id);
    const judged = [];
    outcome.criteria.forEach((item, index) => {
        if (item.status === 'context') return;
        const title = squeeze(data.steps.brief[index].label);
        judged.push({title, status: item.status});
        const before = previous?.criteria.find(old => old.title === title);
        if (before && before.status !== item.status && statuses.includes(before.status)) item.was = before.status;
    });
    if (previous) outcome.previousAt = previous.at;
    if (record.results.at(-1)?.id === data.id) return record;
    return {...record, started: started ?? at, results: [...(previous ? [previous] : []), {at, head: data.head, id: data.id, criteria: judged}]};
}

export const tasksDir = (env = process.env) => join(dataRoot(env), 'tasks');
// Never the raw strings: a project or a task named "../x" cannot leave the directory.
const fileOf = (project, task) => createHash('sha256').update(JSON.stringify([project, task])).digest('hex').slice(0, 32) + '.json';

function wellFormed(record) {
    const text = (value, max) => typeof value === 'string' && value.length <= max;
    const list = (value, max, check) => Array.isArray(value) && value.length <= max &&
        value.every(item => item && typeof item === 'object' && !Array.isArray(item) && check(item));
    return record && typeof record === 'object' && record.format === format && text(record.project, 300) && text(record.task, 300) &&
        (record.started === undefined || text(record.started, 40)) &&
        list(record.showings, limits.showings, shown => text(shown.at, 40) && text(shown.base, 80) && text(shown.lang, 8) &&
            (shown.brief === null || (Array.isArray(shown.brief) && shown.brief.length > 0)) &&
            list(shown.criteria, 100, item => text(item.title, 300) && text(item.text, limits.text * 2) && text(item.digest, 64))) &&
        list(record.results, 2, result => text(result.at, 40) && text(result.head, 80) && text(result.id, 64) &&
            list(result.criteria, 100, item => text(item.title, 300) && text(item.status, 20)));
}

// A file that is damaged, too large, not a plain file, or written for another task or by another version of the
// format is not memory: it is reported as unreadable and never changed or removed here.
function load(dir, file) {
    const path = join(dir, file);
    try {
        const stat = lstatSync(path);
        if (!stat.isFile() || stat.size > limits.fileBytes) return {unreadable: true};
        const record = JSON.parse(readFileSync(path, 'utf8'));
        return wellFormed(record) && fileOf(record.project, record.task) === file ? {record} : {unreadable: true};
    } catch (error) {
        return error.code === 'ENOENT' ? {} : {unreadable: true};
    }
}

function store(dir, file, record) {
    mkdirSync(dir, {recursive: true, mode: 0o700});
    if (!lstatSync(dir).isDirectory()) throw Error('ENOTDIR');
    const tmp = join(dir, '.' + randomUUID() + '.tmp');
    const fd = openSync(tmp, 'wx', 0o600);
    try {
        try { writeFileSync(fd, JSON.stringify(record, null, 1) + '\n'); }
        finally { closeSync(fd); }
        renameSync(tmp, join(dir, file));
    } catch (error) {
        try { unlinkSync(tmp); } catch { /* the temporary file is already gone */ }
        throw error;
    }
}

// The memory of one task around one build. Without a named task, or with `off`, every step does nothing.
//   build(reusable, run)  compiles: `run(brief)` gets the remembered task chapters when the story has a result
//                         and no task of its own, null when they did not fit, nothing otherwise
//   settle(data)          adds the comparison to the walkthrough that is about to be published
//   save()                remembers the published walkthrough
// `notes` are [message key, parameters] pairs about what the memory could not do.
export function taskMemory({project, task, off = false, dir = tasksDir(), now = () => new Date()}) {
    const notes = [], file = task && !off ? fileOf(project, task) : undefined;
    let record, next, story, reused = false;
    if (file) {
        const found = load(dir, file);
        if (found.unreadable) notes.push(['tasks.unreadable', {file}]);
        else record = found.record ?? {format, project, task, showings: [], results: []};
    }
    return {
        notes,
        // Whether what is built for this task is remembered at all.
        active: Boolean(record),
        build(reusable, run) {
            const shown = record?.showings.at(-1);
            let built;
            if (reusable && shown) {
                let note;
                if (!shown.brief) note = ['tasks.tooLarge', {}];
                else try {
                    built = run(shown.brief);
                    reused = true;
                } catch (error) {
                    // The story itself may be at fault. Then the build without the remembered chapters fails the same way.
                    note = ['tasks.notReused', {reason: String(error.message).slice(0, 400)}];
                }
                if (!built) {
                    try { built = run(null); }
                    catch (error) {
                        if (!(error instanceof MissingTask)) throw error;
                        throw Error(t('tasks.mustFit', {reason: note[0] === 'tasks.tooLarge' ? t('tasks.tooLargeShort') : note[1].reason}));
                    }
                    notes.push(note);
                }
            }
            built ??= run();
            story = built.story;
            return built;
        },
        settle(data) {
            if (record) next = advance(record, {story, data, reused}, now().toISOString());
            return data;
        },
        save() {
            if (!next || next === record) return;
            try { store(dir, file, next); }
            catch (error) { notes.push(['tasks.notSaved', {reason: error.code ?? String(error.message).slice(0, 200)}]); }
        }
    };
}

export const wordNotes = (notes, lang) => notes.map(([key, params]) => t(key, params, lang));

// For the operator: what is remembered, without any chapter text.
export function listTasks(dir = tasksDir()) {
    let files;
    try { files = readdirSync(dir).filter(name => /^[0-9a-f]{32}\.json$/.test(name)).sort(); }
    catch { return []; }
    const name = item => item.unreadable ? '' : JSON.stringify([item.project, item.task]);
    return files.map(file => {
        const {record} = load(dir, file);
        if (!record) return {file, unreadable: true};
        const shown = record.showings.at(-1), result = record.results.at(-1);
        return {file, project: record.project, task: record.task, showings: record.showings.length, criteria: shown?.criteria.length ?? 0,
            shownAt: shown?.at, results: record.results.length, resultAt: result?.at};
    }).sort((a, b) => Number(Boolean(a.unreadable)) - Number(Boolean(b.unreadable)) || (name(a) < name(b) ? -1 : Number(name(a) > name(b))));
}

// Removes the record of one task, readable or not. Returns false when there was none.
export function forgetTask(project, task, dir = tasksDir()) {
    try {
        unlinkSync(join(dir, fileOf(project, task)));
        return true;
    } catch (error) {
        if (error.code === 'ENOENT') return false;
        throw error;
    }
}
