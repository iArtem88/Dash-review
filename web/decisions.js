// The developer's own decision on every agreed criterion and on every chapter outside the criteria, and the texts
// that hand it on: Markdown for a merge request or a task comment and a plain message for the agent session.
// Everything here is pure. A function takes the data of a walkthrough, the decisions and a translate function
// `t(key, params)` over the catalogue of web/i18n.js. Nothing reads the page or the storage, so the engine can
// call the same functions.
//
// Decisions are kept as {criteria: {[index]: {state, note}}, outside: {[chapter]: {state, note}}}, where `index`
// is the zero-based number of a task chapter, `chapter` the zero-based number of a result chapter and `state` is
// 'accepted' or 'rework'. No entry means no decision yet.

export const noteLimit = 300;
// The question channel of the local server takes this much text and no more.
export const messageLimit = 6000;
// The first line of the message to the agent. It is the same in every language, so that an agent can recognise it.
export const messageMarker = 'Dash Review decision v1';
// The order of the verdict sentence and of the counters: what holds first, then from the most severe.
export const statuses = ['confirmed', 'failed', 'differs', 'partial', 'missing', 'unverified'];
// A computed status that stays visible next to an acceptance.
export const problems = ['failed', 'differs', 'partial', 'missing'];
export const choices = ['accepted', 'rework'];
const titleLimit = 200, listLimit = 20;

// Text from the story or from the developer as one line: no line breaks, no control characters, no characters
// that reorder the text around them. A longer text is cut at `limit` characters.
function oneLine(text, limit, cut = '…') {
    const clean = String(text ?? '').replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ').trim();
    const letters = Array.from(clean);
    return letters.length > limit ? letters.slice(0, limit - cut.length).join('').trimEnd() + cut : clean;
}
export const cleanNote = text => oneLine(text, noteLimit, '');

export const emptyDecisions = () => ({criteria: {}, outside: {}});

// What was read from the storage, reduced to decisions on what this walkthrough has: a criterion that is judged
// or a chapter outside the criteria. Anything else is dropped.
export function cleanDecisions(raw, outcome) {
    const clean = emptyDecisions();
    if (!outcome || !raw || typeof raw !== 'object') return clean;
    const has = {
        criteria: index => !!outcome.criteria[index] && outcome.criteria[index].status !== 'context',
        outside: index => outcome.outside.some(item => item.chapter === index)
    };
    for (const kind of Object.keys(clean)) {
        const items = raw[kind];
        if (!items || typeof items !== 'object' || Array.isArray(items)) continue;
        for (const [key, value] of Object.entries(items)) {
            if (!/^\d{1,4}$/.test(key) || !has[kind](Number(key)) || !value || !choices.includes(value.state)) continue;
            clean[kind][Number(key)] = {state: value.state, note: cleanNote(typeof value.note === 'string' ? value.note : '')};
        }
    }
    return clean;
}

// A copy with one decision set, or removed when `state` is not a decision.
export function decide(decisions, kind, index, state, note = '') {
    const next = {criteria: {...decisions.criteria}, outside: {...decisions.outside}};
    if (choices.includes(state)) next[kind][index] = {state, note: cleanNote(note)};
    else delete next[kind][index];
    return next;
}

// One row per judged criterion and per chapter outside the criteria: the computed status next to the decision.
// `despite` marks an acceptance of something whose computed status is a problem.
// The number of a criterion as the task counts it: background chapters of the task are not numbered.
export const ordinal = (brief, index) => brief.slice(0, index + 1).filter(step => !step.context).length;

export function decisionRows(data, decisions) {
    const {outcome, steps} = data;
    const known = status => statuses.includes(status) ? status : 'unverified';
    const row = (kind, index, status, title, more) => {
        const own = decisions?.[kind]?.[index];
        const state = choices.includes(own?.state) ? own.state : null;
        return {kind, index, number: kind === 'criteria' ? ordinal(steps.brief, index) : index + 1, title, status: known(status), state, note: state ? cleanNote(own.note) : '',
            despite: state === 'accepted' && problems.includes(status), ...more};
    };
    return {
        criteria: outcome.criteria.flatMap((item, index) => item.status === 'context' ? [] : [row('criteria', index, item.status,
            steps.brief[index].label, {was: statuses.includes(item.was) && item.was !== item.status ? item.was : undefined,
                chapters: item.chapters.map(chapter => steps.result[chapter].label),
                // What the author wrote next to a verdict. The engine fills an absent detail with other text of the
                // chapter, which is not a caveat.
                caveats: item.chapters.map(chapter => steps.result[chapter]).filter(step => step.verdict && step.detail &&
                    step.detail !== step.caption && step.detail !== data.files?.find(file => file.id === step.target?.id)?.note)
                    .map(step => step.detail)})]),
        outside: outcome.outside.map(item => row('outside', item.chapter, item.status, steps.result[item.chapter].label))
    };
}

// What is remembered about the decisions on a task, so that the next build of the same task can start from them:
// every decided row by its title, with the status it had when the developer decided.
export function rememberDecisions(data, decisions) {
    const rows = decisionRows(data, decisions);
    const kept = list => list.filter(row => row.state).map(({title, status, state, note}) => ({title, status, state, note}));
    return {criteria: kept(rows.criteria), outside: kept(rows.outside)};
}

// The decisions a new build of the same task starts with. A decision is carried over only to a row with the same
// title whose computed status has not changed: when the status moved, the developer has to look again.
// `dropped` counts remembered decisions whose row is still there with another status.
export function carryDecisions(data, remembered) {
    let decisions = emptyDecisions(), carried = 0, dropped = 0;
    if (!data.outcome || !remembered || typeof remembered !== 'object') return {decisions, carried, dropped};
    const rows = decisionRows(data, decisions);
    for (const kind of Object.keys(decisions)) {
        const list = Array.isArray(remembered[kind]) ? remembered[kind] : [], used = new Set();
        for (const row of rows[kind]) {
            const at = list.findIndex((item, index) => !used.has(index) && item && item.title === row.title && choices.includes(item.state));
            if (at < 0) continue;
            used.add(at);
            if (list[at].status !== row.status) { dropped++; continue; }
            decisions = decide(decisions, kind, row.index, list[at].state, typeof list[at].note === 'string' ? list[at].note : '');
            carried++;
        }
    }
    return {decisions, carried, dropped};
}

export function decisionCounts(data, decisions) {
    const rows = decisionRows(data, decisions);
    const count = list => ({total: list.length, accepted: list.filter(row => row.state === 'accepted').length,
        rework: list.filter(row => row.state === 'rework').length, despite: list.filter(row => row.despite).length});
    const criteria = count(rows.criteria), outside = count(rows.outside);
    return {criteria, outside, decided: criteria.accepted + criteria.rework + outside.accepted + outside.rework};
}

// "Accepted 2 of 3 · 1 needs work · 1 accepted despite a problem". Empty while no decision is made.
// The criteria come first. Chapters outside them are named only once one of them is decided.
export function decisionLine(data, decisions, t) {
    const {criteria, outside, decided} = decisionCounts(data, decisions);
    if (!decided) return '';
    const parts = group => [t('accept.line', {accepted: group.accepted, total: group.total}),
        ...(group.rework ? [t('accept.line.rework', {count: group.rework})] : []),
        ...(group.despite ? [t('accept.line.despite', {count: group.despite})] : [])];
    if (!criteria.total) return parts(outside).join(' · ');
    const beyond = [t('accept.line.outside', {accepted: outside.accepted, total: outside.total}), ...parts(outside).slice(1)].join(', ');
    return [...parts(criteria), ...(outside.accepted + outside.rework ? [beyond] : [])].join(' · ');
}

// The one-line verdict, built from the counters alone.
export function verdict(counts, t) {
    const parts = statuses.filter(status => counts[status]).map(status => t('summary.part.' + status, {count: counts[status]}));
    const line = [counts.criteria ? t('summary.criteria', {count: counts.criteria}) + ': ' + parts.join(', ') : t('summary.noCriteria')];
    if (counts.outside) line.push(t('summary.outside', {count: counts.outside}));
    if (counts.outsideFailed) line.push(t('summary.outsideFailed', {count: counts.outsideFailed}));
    if (counts.unexplained) line.push(t('summary.unexplained', {count: counts.unexplained}));
    if (counts.unboundFailed) line.push(t('summary.unbound', {count: counts.unboundFailed}));
    return line.join(' · ');
}

// A moment the engine recorded, in the words of the interface language. Empty when it is not a date.
export function formatDate(iso, lang, timeZone) {
    if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(iso)) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    try {
        return new Intl.DateTimeFormat(lang, {dateStyle: 'medium', timeStyle: 'short', timeZone}).format(date);
    } catch {
        return '';
    }
}

// Whether the criteria are the ones the developer saw before development. The engine compares, this only words it:
// {state, text, changes: [{kind, label, title, was}]}, or null when the file says nothing about it.
export function agreementNote(outcome, t, {lang, timeZone} = {}) {
    const agreement = outcome?.agreement;
    if (!agreement || !['none', 'same', 'changed'].includes(agreement.state)) return null;
    const {state} = agreement;
    // A task shown again after the first result never becomes the agreed one: the note says when that happened.
    const again = formatDate(agreement.revisedAt, lang, timeZone);
    const revised = again ? t('agreement.revised', {date: again}) : '';
    if (state === 'none') return {state, text: t('agreement.none'), changes: [], ...(revised && {revised})};
    const date = formatDate(agreement.shownAt, lang, timeZone);
    if (state === 'same') return {state, text: date ? t('agreement.same', {date}) : t('agreement.same.undated'), changes: [], ...(revised && {revised})};
    const changes = (Array.isArray(agreement.changes) ? agreement.changes : [])
        .filter(change => change && ['added', 'removed', 'reworded'].includes(change.kind) && typeof change.title === 'string')
        .map(({kind, title, was}) => ({kind, label: t('agreement.kind.' + kind), title: oneLine(title, titleLimit),
            was: kind === 'reworded' && typeof was === 'string' ? oneLine(was, titleLimit) : ''}));
    return {state, text: date ? t('agreement.changed', {date}) : t('agreement.changed.undated'), changes, ...(revised && {revised})};
}

// One line about what changed since the previous build of the same task. Empty when nothing did.
export function previousNote(outcome, t, {lang, timeZone} = {}) {
    const count = (outcome?.criteria ?? []).filter(item => item.status !== 'context' && statuses.includes(item.was) && item.was !== item.status).length;
    if (!count) return '';
    const date = formatDate(outcome.previousAt, lang, timeZone);
    return date ? t('previous.changed', {count, date}) : t('previous.changed.undated', {count});
}

// A revision as a reader of a merge request knows it: seven characters of a commit, or the words for a working copy.
function revision(value, t) {
    const text = String(value ?? '');
    return /^[0-9a-f]{40,64}$/.test(text) ? text.slice(0, 7) : text.startsWith('worktree-') ? t('worktree') : oneLine(text, 40);
}
const markdownSigns = /[\\`*_[\]<>|~#@&]/g;
// Story text inside a Markdown line: it can neither format the text around it nor mention a person or an issue.
const inline = (text, limit = titleLimit) => oneLine(text, limit).replace(markdownSigns, '\\$&');
// A file or test name as inline code, whatever backticks it holds.
function code(text) {
    const clean = oneLine(text, 300);
    const fence = '`'.repeat(Math.max(0, ...(clean.match(/`+/g) ?? []).map(run => run.length)) + 1);
    return fence.length > 1 ? fence + ' ' + clean + ' ' + fence : fence + clean + fence;
}
const rowState = row => row.despite ? 'despite' : row.state ?? 'none';

// The Summary as Markdown for a merge request or a task comment, in the language of `t`. It names titles, statuses,
// decisions and file names inside the repository. It holds no code and no path of this computer.
export function summaryMarkdown(data, decisions, t, options = {}) {
    const {outcome} = data;
    if (!outcome) return '';
    const rows = decisionRows(data, decisions), line = decisionLine(data, decisions, t);
    const more = (total, shown) => total > shown ? ['', t('summary.unexplained.more', {count: total - shown})] : [];
    const item = (row, head) => [
        '- **' + head + '** — ' + t('summary.status.' + row.status) +
            (row.was ? ' (' + t('previous.was', {status: t('summary.status.' + row.was)}) + ')' : '') +
            // Without a single decision the list is the plain summary: nothing is called undecided.
            (line ? ' · ' + (row.state ? '**' + t('accept.state.' + rowState(row)) + '**' : t('accept.state.none')) : ''),
        ...(row.caveats ?? []).map(text => '  - ' + t('accept.md.caveat') + ': ' + inline(text, noteLimit)),
        ...(row.note ? ['  - ' + t('accept.note') + ': ' + inline(row.note, noteLimit)] : []),
        ...(row.chapters?.length ? ['  - ' + t('summary.col.result') + ': ' + row.chapters.map(title => inline(title)).join('; ')] : [])
    ];
    const blocks = [['## ' + t('summary.title') + ': ' + inline(data.title)],
        [[data.project, data.task].filter(Boolean).map(text => inline(text)).join(' · ') + ' · ' +
            t('accept.revisions', {base: code(revision(data.base, t)), head: code(revision(data.head, t))})],
        ['**' + verdict(outcome.counts, t) + '**']];
    if (outcome.automatic && outcome.criteria.length) blocks.push([t('summary.automatic')]);
    const agreement = agreementNote(outcome, t, options);
    if (agreement) blocks.push([agreement.state === 'changed' ? '**' + agreement.text + '**' : agreement.text,
        ...(agreement.revised ? [agreement.revised] : []),
        ...(agreement.changes.length ? [''] : []),
        ...agreement.changes.map(change => '- ' + change.label + ': ' + inline(change.title) +
            (change.was ? ' (' + t('agreement.was', {text: inline(change.was)}) + ')' : ''))]);
    const previous = previousNote(outcome, t, options);
    if (previous) blocks.push([previous]);
    if (line) blocks.push([t('accept.md.line', {line})]);
    if (rows.criteria.length) blocks.push(['### ' + t('summary.agreed'), '',
        ...rows.criteria.flatMap(row => item(row, row.number + '. ' + inline(row.title)))]);
    if (rows.outside.length) blocks.push(['### ' + t('summary.outside.title'), '',
        ...rows.outside.flatMap(row => item(row, row.number + ' · ' + inline(row.title)))]);
    const {unexplained} = outcome;
    if (unexplained.total) blocks.push(['### ' + t('summary.unexplained.title') + ' · ' + unexplained.total, '',
        ...unexplained.paths.slice(0, listLimit).map(path => '- ' + code(path)),
        ...more(unexplained.total, Math.min(unexplained.paths.length, listLimit))]);
    const failing = data.checks.filter(check => ['failed', 'error'].includes(check.status));
    if (failing.length) blocks.push(['### ' + t('accept.md.failing') + ' · ' + failing.length, '',
        ...failing.slice(0, listLimit).map(check => '- ' + inline(check.name) + (check.scope ? ' (' + code(check.scope) + ')' : '') +
            ' — ' + t('check.' + check.status)),
        ...more(failing.length, listLimit)]);
    return blocks.map(block => block.join('\n')).join('\n\n') + '\n';
}

// The decision as a plain message for the agent session. The first line is fixed, the sections come in a fixed
// order: what needs work, what is accepted, how many are undecided, and what the developer asks the agent to do.
// Every entry is one line. The text never exceeds `limit`: entries that do not fit are counted instead of listed,
// the accepted ones first. Empty while no decision is made.
export function agentMessage(data, decisions, t, {limit = messageLimit} = {}) {
    if (!data.outcome) return '';
    const rows = decisionRows(data, decisions), all = [...rows.criteria, ...rows.outside];
    if (!all.some(row => row.state)) return '';
    const entry = row => t(row.kind === 'criteria' ? 'accept.msg.criterion' : 'accept.msg.chapter', {n: row.number}) + ': ' +
        oneLine(row.title, titleLimit) + ' [' + t('summary.status.' + row.status) + (row.despite ? ' · ' + t('accept.state.despite') : '') + ']' +
        (row.note ? ' — ' + row.note : '');
    const head = [messageMarker,
        t('accept.msg.walkthrough', {name: [data.project, data.task, data.title].filter(Boolean).map(text => oneLine(text, titleLimit)).join(' · '),
            base: revision(data.base, t), head: revision(data.head, t)}),
        decisionLine(data, decisions, t)];
    const undecided = all.filter(row => !row.state).length;
    const tail = ['', ...(undecided ? [t('accept.state.none') + ': ' + undecided] : []), t('accept.msg.ask')];
    const sections = ['rework', 'accepted'].map(state => [state, all.filter(row => row.state === state)]).filter(([, list]) => list.length);
    const size = lines => lines.reduce((sum, text) => sum + text.length + 1, 0);
    const rest = count => t('summary.unexplained.more', {count});
    // Room is kept for the heading of every section and for its line about the entries left out.
    let room = limit - size(head) - size(tail) - sections.reduce((sum, [state, list]) =>
        sum + size(['', t('accept.state.' + state) + ' (' + list.length + '):', rest(list.length)]), 0);
    const body = sections.flatMap(([state, list]) => {
        const lines = [];
        for (const row of list) {
            const text = entry(row);
            if (text.length + 1 > room) break;
            room -= text.length + 1;
            lines.push(text);
        }
        return ['', t('accept.state.' + state) + ' (' + list.length + '):', ...lines, ...(lines.length < list.length ? [rest(list.length - lines.length)] : [])];
    });
    return [...head, ...body, ...tail].join('\n');
}
