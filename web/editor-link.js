// Links that open a file of the walkthrough in the developer's own editor.
// Pure functions. The project folder is typed by the viewer or told by the local session;
// it is never part of the built file, which may be shared.
//
// Where each link format comes from:
//   vscode     https://code.visualstudio.com/docs/configure/command-line#_opening-vs-code-with-urls
//              vscode://file/{full path to file}:line:column
//   zed        zed-industries/zed @653d9b9f, crates/zed/src/zed/open_listener.rs: the text after `zed://file` is
//              percent-decoded and read like a command-line path, `path:line`. Its documentation describes the
//              command-line form only: https://zed.dev/docs/reference/cli
//   jetbrains  JetBrains/toolbox-browser-extension @90ee5c17, src/content/services/Toolbox.js, and
//              JetBrains/intellij-community @133fa9f4, platform/lang-impl/src/com/intellij/navigation:
//              jetbrains://{tool}/navigate/reference?project={name}&path={path in the project}:{line}:{column},
//              both counted from zero. The project is found by its name among the open and recent ones.
//              JetBrains has no documentation page for it (YouTrack TBX-3965).
// Cursor is not in the list: its documentation describes no link that opens a file. The viewer's own template
// covers it and any other editor.

// The tool tags are the ones the Toolbox extension uses.
export const jetbrainsTools = {
    idea: 'IntelliJ IDEA', pycharm: 'PyCharm', 'web-storm': 'WebStorm', 'php-storm': 'PhpStorm', goland: 'GoLand',
    rubymine: 'RubyMine', clion: 'CLion', rd: 'Rider', rustrover: 'RustRover'
};
const direct = {vscode: 'VS Code', zed: 'Zed'};

// Every choice of the setting, in the order of the list: [value, name of the editor, group].
export const editorChoices = [
    ...Object.entries(direct).map(([value, name]) => [value, name, null]),
    ...Object.entries(jetbrainsTools).map(([tag, name]) => ['jetbrains-' + tag, name, 'JetBrains'])
];

export function editorName(editor) {
    return editorChoices.find(([value]) => value === editor)?.[1] ?? null;
}

// The folder as the viewer typed it: an absolute path of this computer, with forward slashes and no trailing one.
// Returns '' for anything else: a relative path, a home shortcut, control characters.
export function cleanRoot(text) {
    if (typeof text !== 'string') return '';
    let root = text.trim().replace(/^(["'])(.*)\1$/, '$2').trim();
    if (!root || root.length > 1000 || /[\p{Cc}]/u.test(root)) return '';
    const windows = /^[A-Za-z]:[\\/]/.test(root) || root.startsWith('\\\\');
    if (windows) root = root.replaceAll('\\', '/');
    if (!windows && !root.startsWith('/')) return '';
    if (root.split('/').includes('..')) return '';
    // `C:/` and `/` keep their slash, every other folder loses the trailing ones.
    const trimmed = root.replace(/\/+$/, '');
    return /^[A-Za-z]:$/.test(trimmed) ? trimmed + '/' : trimmed || '/';
}

// A path of the walkthrough: relative, forward slashes, no way out of the project folder.
function insideProject(path) {
    return typeof path === 'string' && path && !/^[\\/]|^[A-Za-z]:|[\p{Cc}]/u.test(path) &&
        !path.split('/').some(part => part === '..' || part === '');
}

const encodePath = path => path.split('/').map((part, i) => i === 0 && /^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part)).join('/');

// The absolute path for a link: `/srv/app/a b.ts` becomes `srv/app/a%20b.ts`, `C:\app\a.ts` becomes `C:/app/a.ts`.
// The leading slash is left to the link, so `scheme://file/` + path is right for both. A network share
// (`\\server\share`) keeps its second slash.
function linkPath(root, path) {
    const folder = cleanRoot(root);
    if (!folder || !insideProject(path)) return null;
    return encodePath((folder.endsWith('/') ? folder : folder + '/') + path).replace(/^\//, '');
}

// A template of the viewer's own for an editor that is not in the list: `{path}` and `{line}` are filled in.
// Only an application link is accepted, never a page or a script.
export function cleanTemplate(text) {
    if (typeof text !== 'string') return '';
    const template = text.trim();
    const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(template)?.[1].toLowerCase();
    if (!scheme || ['http', 'https', 'file', 'javascript', 'data', 'blob', 'vbscript', 'about', 'ftp', 'ws', 'wss'].includes(scheme)) return '';
    if (template.length > 300 || /[\s\p{Cc}"'<>]/u.test(template) || !template.includes('{path}')) return '';
    return template;
}

// The link, or null when it cannot be built: the setting is off, the folder is unknown or the path is not usable.
// `line` is counted from one.
export function editorUrl({editor, root, path, line = 1, template}) {
    const row = Number.isInteger(line) && line > 0 ? line : 1;
    if (editor === 'custom') {
        const pattern = cleanTemplate(template), full = linkPath(root, path);
        return pattern && full ? pattern.replaceAll('{path}', full).replaceAll('{line}', String(row)) : null;
    }
    if (Object.hasOwn(direct, editor)) {
        const full = linkPath(root, path);
        return full ? editor + '://file/' + full + ':' + row : null;
    }
    const tool = typeof editor === 'string' && editor.startsWith('jetbrains-') ? editor.slice(10) : null;
    if (tool && Object.hasOwn(jetbrainsTools, tool)) {
        const folder = cleanRoot(root);
        // The IDE names a project after its folder unless the developer renamed it.
        const project = folder.split('/').filter(Boolean).at(-1);
        if (!project || !insideProject(path)) return null;
        return 'jetbrains://' + tool + '/navigate/reference?project=' + encodeURIComponent(project) +
            '&path=' + encodeURIComponent(path + ':' + (row - 1) + ':0');
    }
    return null;
}

// The line of the current text that stands where `line` of the base text stood. Both are counted from one.
// `edits` are the zero-based ranges [old start, old count, new start, new count] of the walkthrough.
export function currentLine(line, edits, total) {
    if (!total) return 1;
    let delta = 0;
    for (const [start, count, target, size] of edits) {
        if (line <= start) break;
        if (line <= start + count) return Math.min(total, target + Math.max(1, Math.min(line - start, size)));
        delta += size - count;
    }
    return Math.max(1, Math.min(line + delta, total));
}
