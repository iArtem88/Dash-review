import bundled from 'dash-review:languages';
import {languageOf} from './languages.js';
import {HighlightStyle, syntaxHighlighting} from '@codemirror/language';
import {tags} from '@lezer/highlight';

// Token kinds that the base palette of the viewer leaves uncoloured: keys of data files, Markdown structure,
// macros. They are styled for the languages added later, so PHP, JS and Vue look as they did before.
const extra = light => HighlightStyle.define([
    {tag: [tags.propertyName, tags.labelName], color: light ? '#255e99' : '#aacaf0'},
    {tag: [tags.macroName, tags.url, tags.link], color: light ? '#075f82' : '#8ddafa'},
    {tag: [tags.namespace, tags.meta, tags.processingInstruction], color: light ? '#935920' : '#f7ce92'},
    {tag: [tags.atom, tags.null, tags.monospace], color: light ? '#147353' : '#8de0c1'},
    {tag: tags.heading, color: light ? '#7555b5' : '#c5a6ff', fontWeight: '600'},
    {tag: tags.quote, color: light ? '#748196' : '#8f9cae'},
    {tag: tags.strong, fontWeight: '600'},
    {tag: tags.emphasis, fontStyle: 'italic'},
    {tag: tags.inserted, color: light ? '#147353' : '#8de0c1'},
    {tag: tags.deleted, color: light ? '#a8323e' : '#f2a3aa'}
]);
const original = new Set(['php', 'javascript', 'html']);

// Extensions that highlight a shown piece of a file. `from` is the number of lines cut off above the piece
// and `above()` returns their text. Unknown files and languages left out of this build stay plain text.
export function highlighting(path, from, above, light) {
    const {id, options} = languageOf(path) ?? {};
    if (!id || !bundled[id]) return [];
    const extensions = original.has(id) ? [] : [syntaxHighlighting(extra(light))];
    if (id === 'php') extensions.push(bundled.php({plain: from > 0}));
    else if (id === 'html') {
        // A window that starts inside <script> has lost its opening tag, so highlight it as script.
        const open = from > 0 && [...above().matchAll(/<script\b[^>]*>|<\/script>/gi)].at(-1)?.[0];
        extensions.push(open && open[1] !== '/' && bundled.javascript
            ? bundled.javascript({typescript: /\blang=["']?ts/i.test(open)}) : bundled.html());
    } else extensions.push(bundled[id](options));
    return extensions;
}
