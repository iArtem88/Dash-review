// Use zero-based half-open windows. A comparison never splits a replacement.
function bounds(edits, from, to, total) {
    for (const [, , start, count] of edits) {
        if (start < from && from < start + count) from = start;
        if (start < to && to < start + count) to = start + count;
    }
    let beforeFrom = from, beforeTo = to;
    for (const [, removed, start, added] of edits) {
        if (start + added <= from && start < from) beforeFrom += removed - added;
        if (start + added <= to && (start < to || to === total)) beforeTo += removed - added;
    }
    return {from, to, beforeFrom, beforeTo};
}
export function getWindow(source, version, target, above, below) {
    const old = version === 'before';
    const previous = source.previous === undefined ? source.current : source.previous;
    const full = old ? previous : source.current;
    const lines = full.split('\n');
    if (lines.length > 1 && lines.at(-1) === '') lines.pop();
    const total = lines.length;
    const center = Math.max(0, Math.min(target - 1, total - 1));
    const range = bounds(version === 'diff' ? source.edits : [],
        Math.max(0, center - above), Math.min(total, center + below + 1), total);
    const {from, to, beforeFrom, beforeTo} = range;
    const slice = (text,a,b) => text.split('\n').slice(a,b).join('\n');
    const doc = lines.slice(from,to).join('\n');
    const original = version !== 'diff' ? null :
        from === 0 && to === total ? previous.replace(/\n$/, '') : slice(previous,beforeFrom,beforeTo);
    return {doc,original,from,to,total,center};
}
