// The summary of a walkthrough: what was agreed, what was done, what deviates and what is not verified.
// It is computed from the compiled chapters, the bound checks and the Git snapshot. No text is interpreted.
import {t} from './messages.mjs';

// Most severe first: a criterion gets the first status that applies.
export const statuses = ['failed', 'differs', 'partial', 'missing', 'unverified', 'confirmed'];
const maxListed = 50, maxLines = 8;

// The same rule serves a criterion (all its result chapters) and a single chapter outside the criteria.
function judge(chapters, checks) {
    const linked = chapters.filter(step => step.check).map(step => checks.get(step.check));
    if (linked.some(check => ['failed', 'error'].includes(check?.status))) return 'failed';
    for (const verdict of ['differs', 'partial']) if (chapters.some(step => step.verdict === verdict)) return verdict;
    if (!chapters.length) return 'missing';
    // Only a result imported from a report for the head revision confirms anything. What the author says does not.
    const passed = check => check?.origin === 'imported' && check.applicability === 'current' && check.status === 'passed';
    return linked.some(passed) ? 'confirmed' : 'unverified';
}

// `steps`, `files` and `checks` are the compiled ones, `changes` comes from the snapshot.
// Chapters are named by their zero-based index in steps.result. Without result chapters there is nothing to sum up.
export function summarize({steps, files, changes, checks}) {
    if (!steps.result.length) return undefined;
    const byRef = new Map(checks.filter(check => check.ref).map(check => [check.ref, check]));
    const agreed = steps.brief.length > 0;
    const result = steps.result.map((step, index) => ({...step, index}));
    const criteria = steps.brief.map((chapter, number) => {
        // Background of the task keeps its number, so the numbers match the Task section, but it is not judged.
        if (chapter.context) return {status: 'context', chapters: []};
        const own = result.filter(step => step.criterion === number);
        return {status: judge(own, byRef), chapters: own.map(step => step.index)};
    });
    // Without a task no chapter is tied to an agreed criterion.
    const outside = result.filter(step => !agreed || step.criterion === null)
        .map(step => ({chapter: step.index, status: judge([step], byRef)}));
    const pathOf = new Map(files.map(file => [file.id, file.path]));
    const explained = new Set(result.flatMap(step => step.tabs.map(id => pathOf.get(id))));
    const rest = changes.map(change => change.path).filter(path => !explained.has(path));
    const counts = {criteria: criteria.filter(item => item.status !== 'context').length};
    for (const status of statuses) counts[status] = criteria.filter(item => item.status === status).length;
    Object.assign(counts, {outside: outside.length, outsideFailed: outside.filter(item => item.status === 'failed').length,
        unexplained: rest.length});
    return {criteria, outside, unexplained: {total: rest.length, paths: rest.slice(0, maxListed)}, counts};
}

// The one-line verdict, built from the counters alone.
export function verdictLine(counts, lang) {
    const say = (key, count) => count ? [t(key, {count}, lang)] : [];
    const parts = [...say('summary.confirmed', counts.confirmed), ...say('summary.failed', counts.failed),
        ...say('summary.differs', counts.differs), ...say('summary.partial', counts.partial),
        ...say('summary.missing', counts.missing), ...say('summary.unverified', counts.unverified)];
    const head = counts.criteria ? t('summary.criteria', {count: counts.criteria}, lang) + ': ' + parts.join(', ')
        : t('summary.noCriteria', {}, lang);
    return [head, ...say('summary.outside', counts.outside), ...say('summary.outsideFailed', counts.outsideFailed),
        ...say('summary.unexplained', counts.unexplained)].join(' · ');
}

const labels = {failed: 'summary.isFailed', differs: 'summary.isDiffers', partial: 'summary.isPartial',
    missing: 'summary.isMissing', unverified: 'summary.isUnverified'};

// Plain text for an agent to relay: the verdict and one line per criterion that is not confirmed.
// At most eleven lines, in the language of the walkthrough.
export function summaryText(data) {
    const {outcome, lang} = data;
    if (!outcome) return undefined;
    const open = outcome.criteria.map((item, index) => ({...item, index})).filter(item => !['confirmed', 'context'].includes(item.status));
    const lines = [verdictLine(outcome.counts, lang), ...open.slice(0, maxLines).map(item => t('summary.line',
        {number: item.index + 1, title: data.steps.brief[item.index].label, status: t(labels[item.status], {}, lang)}, lang))];
    if (open.length > maxLines) lines.push(t('summary.more', {count: open.length - maxLines}, lang));
    // The note is about links to criteria, so it has nothing to say when there is no task.
    if (outcome.automatic && outcome.criteria.length) lines.push(t('summary.automatic', {}, lang));
    return lines.join('\n');
}
