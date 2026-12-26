import {build} from 'esbuild';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {t} from './messages.mjs';
import {modules, modulesFor} from '../web/languages.js';
const root = fileURLToPath(new URL('../', import.meta.url));
// The viewer imports its highlighting modules from this generated module. It holds only the modules
// named in `ids`, so a walkthrough carries the grammars of its own files and no others.
function languageModule(ids) {
    const lines = [], entries = [];
    ids.forEach((id, i) => {
        const [from, name, kind] = modules[id];
        const [binding, ...members] = name.split('.');
        lines.push('import {' + binding + ' as m' + i + '} from ' +
            JSON.stringify((kind === 'stream' ? '@codemirror/legacy-modes/mode/' : '') + from) + ';');
        const value = ['m' + i, ...members].join('.');
        if (kind === 'stream') lines.push('const s' + i + ' = StreamLanguage.define(' + value + ');');
        entries.push(JSON.stringify(id) + ':' + (kind === 'support' ? value : '() => ' + (kind === 'stream' ? 's' + i : value)));
    });
    if (ids.some(id => modules[id][2] === 'stream')) lines.unshift("import {StreamLanguage} from '@codemirror/language';");
    return lines.join('\n') + '\nexport default {' + entries.join(',') + '};\n';
}
// The script of the viewer with the highlighting modules `ids`, and the licence notices of what it contains.
export async function bundle(ids) {
    const {outputFiles, metafile} = await build({
        absWorkingDir: root, preserveSymlinks: true, metafile: true,
        entryPoints: [join(root,'web/player.js')], write: false, minify: true,
        bundle: true, format: 'iife', target: 'chrome110', legalComments: 'none',
        // The interface texts are Cyrillic in two languages: keep them as UTF-8 instead of six-byte escapes.
        charset: 'utf8',
        plugins: [{name: 'languages', setup(build) {
            build.onResolve({filter: /^dash-review:languages$/}, () => ({path: 'languages', namespace: 'dash-review'}));
            build.onLoad({filter: /^languages$/, namespace: 'dash-review'}, () => ({contents: languageModule(ids), resolveDir: root}));
        }}],
    });
    // A package that was read but left out of the script entirely needs no notice.
    const inputs = Object.entries(Object.values(metafile.outputs)[0].inputs)
        .filter(([name, {bytesInOutput}]) => bytesInOutput > 0 && name.startsWith('node_modules/')).map(([name]) => name);
    const paths = inputs.map(name => name.split('/').slice(0, name.startsWith('node_modules/@') ? 3 : 2).join('/'));
    const notices = [...new Set(paths)].sort().map(path => {
        const license = readFileSync(join(root,path,'LICENSE'),'utf8');
        return path.slice('node_modules/'.length) + '\n' + license;
    }).join('\n');
    return {script: outputFiles[0].text, notices};
}
// Audio and frames are already base64 data URIs. Each one goes into its own inert
// block and the JSON keeps a reference, so media is encoded once, not twice.
const isMedia = value => typeof value === 'string' && value.length > 2048 && /^data:[\w/+.-]+;base64,[A-Za-z0-9+/]+=*$/.test(value);
const isRef = value => value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === 1 && Number.isInteger(value.$media);
const block = /<script class="media" type="application\/octet-stream">([^<]*)<\/script>/g;
// Read the data of a built file back, for tests and tools.
export function readSpec(html) {
    const media = [...html.matchAll(block)].map(match => match[1]);
    const spec = /<script id="data" type="application\/octet-stream">([^<]*)<\/script>/.exec(html)[1];
    return JSON.parse(Buffer.from(spec, 'base64').toString('utf8'), (key, value) => isRef(value) ? media[value.$media] : value);
}
export async function render(data) {
    // Code is shown only for the files in `sources`, so their names decide which modules are needed.
    const built = await bundle(modulesFor(Object.keys(data.sources ?? {})));
    const script = built.script, notices = built.notices.replaceAll('&','&amp;').replaceAll('<','&lt;');
    if (/<\/script/i.test(script)) throw Error(t('render.unsafe'));
    const hash = createHash('sha256').update(script).digest('base64');
    const css = readFileSync(join(root, 'web/style.css'), 'utf8');
    const template = readFileSync(join(root, 'web/index.html'), 'utf8');
    const media = new Map();
    const spec = JSON.stringify(data, (key, value) => {
        if (!isMedia(value)) return value;
        if (!media.has(value)) media.set(value, media.size);
        return {$media: media.get(value)};
    });
    const counts = data.outcome?.counts;
    // No repository bytes enter executable HTML or JS contexts.
    const fields = {
        css, hash, script, notices,
        media: [...media.keys()].map(uri => '<script class="media" type="application/octet-stream">' + uri + '</script>').join(''),
        summary:Buffer.from(JSON.stringify({id:data.id,project:data.project,title:data.title,task:data.task,
            brief:data.steps.brief.length,result:data.steps.result.length,worktree:!!data.worktree,
            // Three counters of the Summary, so that a list of walkthroughs shows the outcome without reading the file.
            ...(counts && {outcome:{confirmed:counts.confirmed,unverified:counts.unverified,
                problems:counts.failed+counts.differs+counts.partial+counts.missing+counts.outsideFailed}})})).toString('base64'),
        spec: Buffer.from(spec).toString('base64'),
    };
    return template.replace(/@@(\w+)@@/g, (_, key) => fields[key]);
}
