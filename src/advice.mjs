// Advice for the author of a story, who is usually an agent: what would make the walkthrough more honest or complete.
// It is derived from the computed summary alone and written in English, like the tool descriptions. It is not shown to
// the developer: the Summary section already tells them the same facts.
import {ordinal} from './summary.mjs';

const maxLines = 6, maxNames = 5;
const quote = text => '"' + String(text).replace(/[\x00-\x1f"]/g, ' ').slice(0, 80) + '"';

export function advise(data, {unbound = []} = {}) {
    const outcome = data.outcome;
    // A walkthrough built without an author has nobody to advise.
    if (!outcome || outcome.automatic) return [];
    const lines = [];
    const {counts, criteria, unexplained, agreement} = outcome;
    const missing = criteria.map((item, index) => ({...item, index})).filter(item => item.status === 'missing');
    if (missing.length) lines.push('No result chapter answers ' + (missing.length === 1 ? 'criterion ' : 'criteria ') +
        missing.slice(0, maxNames).map(item => ordinal(data.steps.brief, item.index) + ' ' + quote(data.steps.brief[item.index].label)).join(', ') +
        (missing.length > maxNames ? ' and ' + (missing.length - maxNames) + ' more' : '') +
        '. Add a chapter with that `criterion`; if it is not implemented, say so in a chapter with `verdict: "partial"` or "differs".');
    if (unexplained.total) lines.push(unexplained.total + ' changed ' + (unexplained.total === 1 ? 'file is' : 'files are') +
        ' not shown in any result chapter or tab: ' + unexplained.paths.slice(0, maxNames).join(', ') +
        (unexplained.total > maxNames ? ' and ' + (unexplained.total - maxNames) + ' more' : '') +
        '. Show the ones that matter, or tell the user why the rest is irrelevant.');
    const judged = counts.criteria + counts.outside;
    const imported = data.checks.some(check => check.origin === 'imported');
    if (judged && !imported) lines.push('Nothing is confirmed by a test. If a JUnit report for this exact revision exists, ' +
        'convert it with `dash-review junit` and bind tests through `checks` and chapters with `check`. Never describe a criterion as verified without it.');
    if (unbound.length) lines.push(unbound.length + ' failing ' + (unbound.length === 1 ? 'test' : 'tests') + ' of the report ' +
        (unbound.length === 1 ? 'is' : 'are') + ' bound to no chapter: ' + unbound.slice(0, maxNames).map(quote).join(', ') +
        (unbound.length > maxNames ? ' and ' + (unbound.length - maxNames) + ' more' : '') +
        '. Bind the ones that belong to a criterion; show the rest with `check` and `criterion: null`, or tell the user why they fail.');
    const bare = criteria.map((item, index) => ({...item, index})).filter(item => item.status === 'unverified');
    if (imported && bare.length) lines.push((bare.length === 1 ? 'Criterion ' : 'Criteria ') +
        bare.slice(0, maxNames).map(item => ordinal(data.steps.brief, item.index)).join(', ') +
        (bare.length === 1 ? ' has' : ' have') + ' no passing test bound. If the report has a test for it, bind it with `checks` and a chapter with `check`; ' +
        'if it has none, tell the user plainly that this criterion is not covered by tests.');
    if (agreement?.state === 'changed') lines.push('The criteria differ from the ones shown to the developer before development. ' +
        'Tell the user what changed and why; if the task itself changed, show the new task on its own first.');
    if (agreement?.state === 'none' && counts.criteria) lines.push('The task was not shown on its own before development, so the criteria ' +
        'were recorded together with the result. Next time show the task first.');
    return lines.slice(0, maxLines);
}
