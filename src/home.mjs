import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export const packageRoot = fileURLToPath(new URL('../', import.meta.url));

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

// The voice installed by `dash-review setup voice`. It lives in the operator's data directory, never in a project.
// Inside the engine container the data directory is a mount: show the host's path to the user.
export function hostPath(path, env = process.env) {
    const host = env.DASH_REVIEW_HOST_DATA, data = dataRoot(env);
    if (!host || !(path === data || path.startsWith(data + '/'))) return path;
    const windows = /^[A-Za-z]:\\/.test(host);
    return host + (windows ? path.slice(data.length).replaceAll('/', '\\') : path.slice(data.length));
}

export const voiceDir = (env = process.env) => env.DASH_REVIEW_VOICE_DIR ? resolve(env.DASH_REVIEW_VOICE_DIR) : join(dataRoot(env), 'voice');
export function installedVoice(env = process.env) {
    const profile = join(voiceDir(env), 'voice.json');
    return existsSync(profile) ? {profile, media: join(dataRoot(env), 'media')} : null;
}
