import {build} from 'esbuild';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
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
    const {outputFiles, metafile} = await build({
        absWorkingDir: root, preserveSymlinks: true, metafile: true,
        entryPoints: [join(root,'web/player.js')], write: false, minify: true,
        bundle: true, format: 'iife', target: 'chrome110', legalComments: 'none',
    });
    const modules = Object.keys(metafile.inputs).filter(name => name.startsWith('node_modules/'));
    const paths = modules.map(name => name.split('/').slice(0, name.startsWith('node_modules/@') ? 3 : 2).join('/'));
    const notices = [...new Set(paths)].sort().map(path => {
        const license = readFileSync(join(root,path,'LICENSE'),'utf8');
        return path.slice('node_modules/'.length) + '\n' + license;
    }).join('\n').replaceAll('&','&amp;').replaceAll('<','&lt;');
    const script = outputFiles[0].text;
    if (/<\/script/i.test(script)) throw Error('Небезопасное завершение блока сценария');
    const hash = createHash('sha256').update(script).digest('base64');
    const css = readFileSync(join(root, 'web/style.css'), 'utf8');
    const template = readFileSync(join(root, 'web/index.html'), 'utf8');
    const media = new Map();
    const spec = JSON.stringify(data, (key, value) => {
        if (!isMedia(value)) return value;
        if (!media.has(value)) media.set(value, media.size);
        return {$media: media.get(value)};
    });
    // No repository bytes enter executable HTML or JS contexts.
    const fields = {
        css, hash, script, notices,
        media: [...media.keys()].map(uri => '<script class="media" type="application/octet-stream">' + uri + '</script>').join(''),
        summary:Buffer.from(JSON.stringify({id:data.id,project:data.project,title:data.title,task:data.task,
            brief:data.steps.brief.length,result:data.steps.result.length,worktree:!!data.worktree})).toString('base64'),
        spec: Buffer.from(spec).toString('base64'),
    };
    return template.replace(/@@(\w+)@@/g, (_, key) => fields[key]);
}
