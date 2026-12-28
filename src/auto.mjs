import {readInput} from './input.mjs';
import {basename, resolve} from 'node:path';
import {checkSecrets, snapshot} from './git.mjs';
import {compileStory, parseStory} from './story.mjs';
import {listDeclarations} from './symbols.mjs';
import {language,speaker,t} from './messages.mjs';

const maxMarkdown = 64 * 1024;

export function readTaskMarkdown(path) {
    if (typeof path !== 'string' || /^(?:\/\/|[^/]*:)|[\0\r\n]/.test(path)) throw Error(t('auto.taskFile'));
    const bytes = readInput(path,maxMarkdown,t('label.task'));
    try { return new TextDecoder('utf-8', {fatal:true}).decode(bytes); }
    catch { throw Error(t('auto.utf8')); }
}

function label(text, limit = 150) {
    const chars = Array.from(text);
    return chars.length <= limit ? text : chars.slice(0, limit - 1).join('') + '…';
}

// A small, text-only subset. Never interpret a link or read a path from the task.
// `say` words the text of the story in its language. Errors go to the operator through t().
function taskDescription(markdown, paths, say) {
    if (typeof markdown !== 'string' || !markdown.isWellFormed() || Buffer.byteLength(markdown) > maxMarkdown)
        throw Error(t('auto.taskText'));
    checkSecrets(markdown);
    const body = [], items = [], listed = [];
    // `under` tells what the line follows: a heading, or a list that started right below one.
    let heading, fence, under;
    for (const raw of markdown.split(/\r?\n/)) {
        const line = raw.trim();
        if (fence) {
            if (line.length >= fence.length && !line.replaceAll(fence[0], '')) fence = undefined;
            continue;
        }
        fence = /^(\x60{3,}|~{3,})/.exec(line)?.[1];
        if (fence || !line || /^(?:    |\t)/.test(raw)) continue;
        const text = line.replace(/\x60([^\x60]+)\x60/g, (_, value) =>
            paths.includes(value) || /^[\p{L}\p{N}_$.#/-]+$/u.test(value) ? value : say('auto.codeFragment'));
        if (/^#\s+/.test(text)) heading ??= text.replace(/^#\s+/, '');
        if (/^#{1,6}\s+/.test(text)) under = 'heading';
        else {
            const item = /^(?:[-*+]|\d+[.)])\s+\[[ xX]\](?:\s+(.*))?$/.exec(text);
            if (item && !item[1]) throw Error(t('auto.emptyItem'));
            // An ordinary list that starts right below a heading is a list of criteria too: one item, one criterion.
            // A list after running text is not, and neither are the nested lines of an item.
            const nested = raw !== raw.trimStart();
            const plain = !item && under && !nested ? /^(?:[-*+]|\d+[.)])\s+(\S.*)$/.exec(text) : null;
            if (item) items.push(item[1]);
            else {
                if (plain) listed.push({text:plain[1], at:body.length});
                body.push(text);
            }
            under = item || plain || (under === 'list' && nested) ? 'list' : undefined;
        }
    }
    if (fence) throw Error(t('auto.openFence'));
    if (!heading && !body.length && !items.length) throw Error(t('auto.emptyTask'));
    if (items.length > 100) throw Error(t('auto.tooManyItems'));
    // Checkbox items come first: with them, or with a list too long to be criteria, ordinary items stay in the description.
    if (!items.length && listed.length && listed.length <= 100) {
        const taken = new Set(listed.map(item => item.at));
        return {heading, summary:body.filter((_, index) => !taken.has(index)).join(' '), items:listed.map(item => item.text)};
    }
    return {heading, summary:body.join(' '), items};
}

function references(text, paths) {
    return paths.filter(path => {
        const literal = path.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&');
        return new RegExp('(?:^|[\\s([«“"\'])(?:\\./)?' + literal +
            '(?=$|[\\s)\\]»”"\',;]|[.!?:](?:\\s|$))', 'u').test(text);
    });
}

function briefChapters(criteria, git, paths, say) {
    const available = paths.filter(path => git.sources[path].previous !== null);
    if (!available.length) throw Error(t('auto.noBaseFile'));
    return criteria.map(({text, mentioned}) => {
        const files = mentioned.filter(path => available.includes(path));
        const note = say(files.length ? 'auto.notePath' : 'auto.noteFirst');
        const chapter = {title:label(text, 72), text, path:files[0] ?? available[0], line:1, view:'before', note, detail:text};
        if (files.length > 1) chapter.tabs = files.slice(1, 13).map(path => ({path, line:1}));
        return chapter;
    });
}

// The names come from the same index that resolves `symbol`, so every listed name can be used there.
function changedNames(path, file) {
    let before, after;
    try {
        before = file.previous ? listDeclarations({path, text:file.previous}) : [];
        after = file.current ? listDeclarations({path, text:file.current}) : [];
    } catch { return []; }
    // Exclude identical declarations even when another symbol on the same line changed.
    const unique = (a,b) => {
        const seen = new Set(b.map(record => record.symbol + '\n' + record.source));
        return a.filter(record => record.symbol.length <= 200 && !seen.has(record.symbol + '\n' + record.source));
    };
    const affected = [...unique(after,before), ...unique(before,after)];
    const functions = affected.filter(record => !record.container);
    // Spoken and shown without the namespace. The full name for `symbol` is the same text with it.
    return [...new Set((functions.length ? functions : affected).map(record => record.symbol.replace(/^.*\\/, '')))];
}

const lineCount = text => text ? text.split('\n').length - Number(text.endsWith('\n')) : 0;

function resultChapter(path, file, criteria, say) {
    const {previous,current,edits} = file;
    const added = previous === null, removed = current === null;
    const count = lineCount(current ?? previous);
    const name = basename(path);
    const status = say(added ? 'status.added' : removed ? 'status.deleted' : 'status.modified');
    const view = removed ? 'before' : edits.length ? 'diff' : 'after';
    const chapter = {title:label(status + ' · ' + name), path, view, line:1};
    const names = changedNames(path, file);
    let detail;
    if (added || removed) {
        chapter.text = say(added ? 'auto.fileAdded' : 'auto.fileDeleted', {name}) + ' ' + (count ? say('auto.lines', {count}) : say('auto.empty'));
        detail = say(added ? 'auto.detailAdded' : 'auto.detailDeleted');
    } else if (!edits.length) {
        chapter.text = say('auto.sameText', {name});
        detail = say('auto.noDiff');
    } else {
        let plus = 0, minus = 0, focus = edits[0];
        for (const edit of edits) {
            minus += edit[1];
            plus += edit[3];
            if (edit[1] + edit[3] > focus[1] + focus[3]) focus = edit;
        }
        chapter.line = Math.max(1, Math.min(focus[2] + 1, count));
        chapter.text = say('auto.changed', {name, added:plus, deleted:minus});
        detail = say('auto.hunks', {count:edits.length});
        chapter.note = say('auto.focus', {added:focus[3], deleted:focus[1]});
    }
    if (names.length) chapter.text += ' ' + say(names.length > 3 ? 'auto.namesMore' : 'auto.names',
        {names:names.slice(0,3).join(', '), count:names.length - 3});
    if (criteria) {
        const matches = criteria.filter(item => item.mentioned.includes(path));
        chapter.criterion = matches.length === 1 ? criteria.indexOf(matches[0]) + 1 : null;
        detail += ' ' + say(chapter.criterion ? 'auto.criterionOne' : matches.length ? 'auto.criterionMany' : 'auto.criterionNone',
            {number:chapter.criterion});
    }
    chapter.detail = detail;
    return chapter;
}

export function autoStory(options, operator) {
    return autoReview(options, operator).story;
}

// The project as the walkthrough names it: the given one, otherwise the name of the folder.
export const projectName = (repo, project) => project ?? label(basename(resolve(repo)) || 'Git');
// Without an explicit phase a task description means both parts, and no description means the result alone.
export const phaseOf = ({phase, markdown}) => phase ?? (markdown === undefined ? 'result' : 'both');

// The second argument belongs to the operator. Files rejected by a filter are left out and returned in `skipped`.
// `lang` is the language of the generated story: an explicit value wins, otherwise the engine language.
// `brief` holds the chapters of the task as it was shown on its own before (see tasks.mjs). It comes from the
// engine's memory, never from the caller, and stands in for the task when only the result is asked for.
export function autoReview({repo,base,head,paths:requested,title,project,task,markdown,usage,worktree=false,
    lang=language(),phase=phaseOf({markdown})}, {media,narration,allowSecretLike,brief:remembered}={}) {
    const say = speaker(lang);
    if (!['brief','result','both'].includes(phase)) throw Error(t('auto.phase'));
    if (worktree && head !== undefined) throw Error(t('auto.worktreeOrHead'));
    if (worktree && phase==='brief') throw Error(t('auto.briefWorktree'));
    head ??= 'HEAD';
    const git = snapshot({repo, base:base ?? (worktree ? 'HEAD' : phase === 'brief' ? head : 'HEAD~1'), head,
        paths:requested, worktree, allowSecretLike, skip:true});
    // Without a list of files the snapshot has taken every file changed between the two commits.
    const paths = (requested ?? Object.keys(git.sources)).filter(path => Object.hasOwn(git.sources, path));
    const description = markdown === undefined ? {} : taskDescription(markdown, paths, say);
    const story = {
        version:1, lang, project:projectName(repo, project),
        title:title ?? label(description.heading ?? say('story.defaultTitle')),
        base:git.base, head:git.head, files:paths
    };
    // Without a task the header shows the revisions instead of repeating the project name.
    const short = id => id.slice(0, 7);
    story.task = task ?? (worktree || git.base === git.head ? short(git.base) : short(git.base) + '..' + short(git.head));
    if (usage !== undefined) story.usage = usage;
    const source = [say(markdown === undefined ? 'auto.sourceGit' : 'auto.sourceTask')];
    if (description.summary) source.push(description.summary);
    let criteria;
    if (phase !== 'result') {
        const texts = description.items?.length ? description.items : [description.summary || description.heading || title];
        if (!texts[0]) throw Error(t('auto.needTask'));
        criteria = texts.map(text => ({text, mentioned:references(text, paths)}));
        story.brief = briefChapters(criteria, git, paths, say);
    } else if (remembered) {
        // A changed file is linked to a remembered criterion by the same rule: its path is named in the text.
        criteria = remembered.map(chapter => ({text:chapter.text, mentioned:chapter.context ? [] : references(chapter.text ?? '', paths)}));
        story.brief = remembered;
    }
    if (phase !== 'brief') {
        const changed = new Set(git.changes.map(item => item.path));
        story.result = paths.filter(path => changed.has(path)).map(path => resultChapter(path, git.sources[path], criteria, say));
        if (!story.result.length) throw Error(t('auto.noChanges'));
        source.push(say(worktree ? 'auto.sourceWorktree' : 'auto.sourceChanged',
            {count:story.result.length, total:worktree ? paths.length : changed.size}));
    }
    if (git.skipped.length) source.push(say('auto.sourceSkipped', {count:git.skipped.length}));
    story.source = source.join(' ');
    const validated = parseStory(Buffer.from(JSON.stringify(story,null,2) + '\n'));
    const data = compileStory(validated, git, media, narration);
    // The links come from path mentions alone, so the summary says that nobody judged the criteria.
    if (data.outcome) data.outcome.automatic = true;
    return {story:validated, data, skipped:git.skipped};
}
