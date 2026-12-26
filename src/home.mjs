import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export const packageRoot = fileURLToPath(new URL('../', import.meta.url));
export const version = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')).version;

// The product was called differently before 0.7.0. A variable set under the old prefix still counts
// unless the new one is set as well.
for (const [name, value] of Object.entries(process.env))
    if (name.startsWith('DEVREPLAY_')) process.env['DASH_REVIEW_' + name.slice(10)] ??= value;

// A source checkout keeps its data next to the code, as before. An installed copy keeps it in the user's home,
// so an upgrade or a read-only install directory never touches the library.
export function dataRoot(env = process.env) {
    if (env.DASH_REVIEW_HOME) return resolve(env.DASH_REVIEW_HOME);
    return existsSync(join(packageRoot, '.git')) ? join(packageRoot, 'artifacts') : join(homedir(), '.dash-review');
}

// Inside the engine container the data directory is a mount: show the host's path to the user.
export function hostPath(path, env = process.env) {
    const host = env.DASH_REVIEW_HOST_DATA, data = dataRoot(env);
    if (!host || !(path === data || path.startsWith(data + '/'))) return path;
    const windows = /^[A-Za-z]:\\/.test(host);
    return host + (windows ? path.slice(data.length).replaceAll('/', '\\') : path.slice(data.length));
}

// The voices installed by `dash-review setup voice`, one per language. They live in the operator's data directory,
// never in a project. DASH_REVIEW_VOICE_DIR names another place: the engine image keeps its built-in voice there.
export const voiceDir = (env = process.env) => env.DASH_REVIEW_VOICE_DIR ? resolve(env.DASH_REVIEW_VOICE_DIR) : join(dataRoot(env), 'voice');
// Where a voice is looked for, in this order. The data directory comes second, so a voice added to it later is
// found next to the one built into the image.
export const voiceRoots = (env = process.env) => [...new Set([voiceDir(env), join(dataRoot(env), 'voice')])];
// Russian keeps the path it had when it was the only voice. Every other language has a directory of its own.
// The Piper libraries in `libs` are shared.
export const voiceProfile = (root, lang) => lang === 'ru' ? join(root, 'voice.json') : join(root, lang, 'voice.json');
// The voice that speaks this language, or null. A voice is never used for a walkthrough in another language.
export function installedVoice(lang, env = process.env) {
    if (typeof lang !== 'string' || !/^[a-z]{2}$/.test(lang)) return null;
    const profile = voiceRoots(env).map(root => voiceProfile(root, lang)).find(existsSync);
    return profile ? {profile, media: join(dataRoot(env), 'media')} : null;
}

// Small choices remembered on this machine: whether the engine runs in the container, which hints were already shown.
const settingsFile = env => join(dataRoot(env), 'settings.json');
export function settings(env = process.env) {
    try { return JSON.parse(readFileSync(settingsFile(env), 'utf8')); }
    catch { return {}; }
}
export function saveSettings(changes, env = process.env) {
    mkdirSync(dataRoot(env), {recursive: true, mode: 0o700});
    const next = Object.fromEntries(Object.entries({...settings(env), ...changes}).filter(([, value]) => value !== undefined));
    writeFileSync(settingsFile(env), JSON.stringify(next, null, 2) + '\n', {mode: 0o600});
}

// The advice to install a voice is given once per language, not on every build.
export function voiceHintDue(lang, env = process.env) {
    const told = settings(env).voiceHints ?? [];
    if (told.includes(lang)) return false;
    try { saveSettings({voiceHints: [...told, lang]}, env); } catch { /* a read-only data directory only repeats the hint */ }
    return true;
}
