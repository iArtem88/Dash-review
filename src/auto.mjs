import {readInput} from './input.mjs';
import {basename, resolve} from 'node:path';
import {checkSecrets, snapshot} from './git.mjs';
import {compileStory, parseStory} from './story.mjs';
import {listDeclarations} from './symbols.mjs';

const maxMarkdown = 64 * 1024;

export function readTaskMarkdown(path) {
    const message = 'Нужен обычный локальный файл задачи до 64 КиБ';
    if (typeof path !== 'string' || /^(?:\/\/|[^/]*:)|[\0\r\n]/.test(path)) throw Error(message);
    const bytes = readInput(path,maxMarkdown,'Задача');
    try { return new TextDecoder('utf-8', {fatal:true}).decode(bytes); }
    catch { throw Error('Описание задачи должно быть в UTF-8'); }
}

function label(text, limit = 150) {
    const chars = Array.from(text);
    return chars.length <= limit ? text : chars.slice(0, limit - 1).join('') + '…';
}

// A small, text-only subset. Never interpret a link or read a path from the task.
function taskDescription(markdown, paths) {
    if (typeof markdown !== 'string' || !markdown.isWellFormed() || Buffer.byteLength(markdown) > maxMarkdown)
        throw Error('Нужен текст задачи до 64 КиБ');
    checkSecrets(markdown);
    const body = [], items = [];
    let heading, fence;
    for (const raw of markdown.split(/\r?\n/)) {
        const line = raw.trim();
        if (fence) {
            if (line.length >= fence.length && !line.replaceAll(fence[0], '')) fence = undefined;
            continue;
        }
        fence = /^(\x60{3,}|~{3,})/.exec(line)?.[1];
        if (fence || !line || /^(?:    |\t)/.test(raw)) continue;
        const text = line.replace(/\x60([^\x60]+)\x60/g, (_, value) =>
            paths.includes(value) || /^[\p{L}\p{N}_$.#/-]+$/u.test(value) ? value : '[фрагмент кода]');
        if (/^#\s+/.test(text)) heading ??= text.replace(/^#\s+/, '');
        else if (!/^#{2,6}\s+/.test(text)) {
            const item = /^(?:[-*+]|\d+[.)])\s+\[[ xX]\](?:\s+(.*))?$/.exec(text);
            if (item && !item[1]) throw Error('Пустой пункт задачи');
            if (item) items.push(item[1]);
            else body.push(text);
        }
    }
    if (fence) throw Error('Закройте блок кода в описании задачи');
    if (!heading && !body.length && !items.length) throw Error('Пустое описание задачи');
    if (items.length > 100) throw Error('Допустимо до 100 пунктов задачи');
    return {heading, summary:body.join(' '), items};
}

function references(text, paths) {
    return paths.filter(path => {
        const literal = path.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&');
        return new RegExp('(?:^|[\\s([«“"\'])(?:\\./)?' + literal +
            '(?=$|[\\s)\\]»”"\',;]|[.!?:](?:\\s|$))', 'u').test(text);
    });
}

function briefChapters(criteria, git, paths) {
    const available = paths.filter(path => git.sources[path].previous !== null);
    if (!available.length) throw Error('Для задачи выберите хотя бы один файл из исходной ревизии');
    return criteria.map(({text, mentioned}) => {
        const files = mentioned.filter(path => available.includes(path));
        const note = files.length ? 'Путь указан в задаче. Открыта исходная версия.'
            : 'Для ориентира открыт первый доступный файл. В пункте нет явного пути к выбранному исходному файлу.';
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

function resultChapter(path, file, criteria) {
    const {previous,current,edits} = file;
    const added = previous === null, removed = current === null;
    const count = lineCount(current ?? previous);
    const name = basename(path);
    const status = added ? 'Добавлен' : removed ? 'Удалён' : 'Изменён';
    const view = removed ? 'before' : edits.length ? 'diff' : 'after';
    const chapter = {title:label(status + ' · ' + name), path, view, line:1};
    const names = changedNames(path, file);
    let detail;
    if (added || removed) {
        chapter.text = status + ' файл ' + name + '. ' + (count ? 'Строк в файле — ' + count + '.' : 'Файл пуст.');
        detail = added ? 'Файл появился в итоговой ревизии.' : 'Показана последняя выбранная версия до удаления.';
    } else if (!edits.length) {
        chapter.text = 'Файл ' + name + ' изменён. После нормализации переносов строк текст совпадает.';
        detail = 'Текстовых различий для сравнения нет.';
    } else {
        let plus = 0, minus = 0, focus = edits[0];
        for (const edit of edits) {
            minus += edit[1];
            plus += edit[3];
            if (edit[1] + edit[3] > focus[1] + focus[3]) focus = edit;
        }
        chapter.line = Math.max(1, Math.min(focus[2] + 1, count));
        chapter.text = 'В файле ' + name + ' добавлено строк — ' + plus + ', удалено — ' + minus + '.';
        detail = 'Участков изменений — ' + edits.length + '.';
        chapter.note = 'Показан участок с наибольшим числом правок. Добавлено строк — ' + focus[3] + ', удалено — ' + focus[1] + '.';
    }
    if (names.length) chapter.text += ' Затронутые объявления — ' + names.slice(0,3).join(', ') +
        (names.length > 3 ? ' и ещё ' + (names.length - 3) : '') + '.';
    if (criteria) {
        const matches = criteria.filter(item => item.mentioned.includes(path));
        chapter.criterion = matches.length === 1 ? criteria.indexOf(matches[0]) + 1 : null;
        detail += chapter.criterion ? ' Путь указан в пункте ' + chapter.criterion + '. Выполнение требования нужно проверить.'
            : matches.length ? ' Путь указан в нескольких пунктах. Связь требует уточнения.'
            : ' В пунктах задачи нет явной ссылки на этот путь.';
    }
    chapter.detail = detail;
    return chapter;
}

export function autoStory(options, operator) {
    return autoReview(options, operator).story;
}

// The second argument belongs to the operator. Files rejected by a filter are left out and returned in `skipped`.
export function autoReview({repo,base,head,paths:requested,title,project,task,markdown,usage,worktree=false,
    phase=markdown === undefined ? 'result' : 'both'}, {media,narration,allowSecretLike}={}) {
    if (!['brief','result','both'].includes(phase)) throw Error('Выберите этап brief, result или both');
    if (worktree && head !== undefined) throw Error('Выберите рабочую копию или head');
    if (worktree && phase==='brief') throw Error('Для задачи достаточно исходного коммита');
    head ??= 'HEAD';
    const git = snapshot({repo, base:base ?? (worktree ? 'HEAD' : phase === 'brief' ? head : 'HEAD~1'), head,
        paths:requested, worktree, allowSecretLike, skip:true});
    const paths = requested.filter(path => Object.hasOwn(git.sources, path));
    const description = markdown === undefined ? {} : taskDescription(markdown, paths);
    const story = {
        version:1, project:project ?? label(basename(resolve(repo)) || 'Git'),
        title:title ?? label(description.heading ?? 'Изменения в проекте'),
        base:git.base, head:git.head, files:paths
    };
    // Without a task the header shows the revisions instead of repeating the project name.
    const short = id => id.slice(0, 7);
    story.task = task ?? (worktree || git.base === git.head ? short(git.base) : short(git.base) + '..' + short(git.head));
    if (usage !== undefined) story.usage = usage;
    const source = [markdown === undefined ? 'Локальный Git.' : 'Локальная задача в Markdown и Git.'];
    if (description.summary) source.push(description.summary);
    let criteria;
    if (phase !== 'result') {
        const texts = description.items?.length ? description.items : [description.summary || description.heading || title];
        if (!texts[0]) throw Error('Для задачи нужен Markdown или заголовок');
        criteria = texts.map(text => ({text, mentioned:references(text, paths)}));
        story.brief = briefChapters(criteria, git, paths);
    }
    if (phase !== 'brief') {
        const changed = new Set(git.changes.map(item => item.path));
        story.result = paths.filter(path => changed.has(path)).map(path => resultChapter(path, git.sources[path], criteria));
        if (!story.result.length) throw Error('В выбранных файлах нет изменений');
        source.push(worktree ? 'Рабочая копия. Изменено выбранных файлов — ' + story.result.length + ' из ' + paths.length + '.'
            : 'Разобрано файлов с изменениями — ' + story.result.length + ' из ' + changed.size + ' в доступном индексе Git.');
    }
    if (git.skipped.length) source.push('Не показано из-за фильтров файлов — ' + git.skipped.length + '.');
    story.source = source.join(' ');
    const validated = parseStory(Buffer.from(JSON.stringify(story,null,2) + '\n'));
    return {story:validated, data:compileStory(validated, git, media, narration), skipped:git.skipped};
}
