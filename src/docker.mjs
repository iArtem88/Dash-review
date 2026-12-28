// Runs the engine inside a container, so the same commands work where its Linux tooling is missing (Windows) or
// unwanted. The project is mounted read-only; the library stays in the user's data directory on the host.
import {spawn,spawnSync} from 'node:child_process';
import {mkdirSync,readFileSync} from 'node:fs';
import {createServer} from 'node:net';
import nodePath from 'node:path';
import {dataRoot,packageRoot,saveSettings,settings,version} from './home.mjs';
import {language,t} from './messages.mjs';
import {usualPort} from './server.mjs';

export {version};
export const image = 'dash-review-engine:' + version;
const proxied = new Set(['draft','auto','validate','build','junit','usage','serve','mcp','demo','summary']);
// Options whose value is a path the container has to see, and those that make no sense inside it.
const pathOptions = new Set(['--markdown','--evidence','--usage','--files-from']);
const hostOnly = new Set(['--dir','--media','--piper','--vosk','--port']);
const forwarded = ['DASH_REVIEW_WORKTREE','DASH_REVIEW_EVIDENCE','DASH_REVIEW_LANG'];

export function wantsDocker(command, env = process.env, platform = process.platform) {
    if (!proxied.has(command) || env.DASH_REVIEW_CONTAINER === '1' || env.DASH_REVIEW_DOCKER === '0') return false;
    return env.DASH_REVIEW_DOCKER === '1' || platform === 'win32' || settings(env).engine === 'docker';
}

export {settings, saveSettings};

// The docker command line for one engine command. Pure: paths are only compared and rewritten here.
export function dockerPlan(command, args, {cwd, env = process.env, platform = process.platform, data = dataRoot(env), port, user} = {}) {
    const path = platform === 'win32' ? nodePath.win32 : nodePath.posix;
    const inside = (root, target) => {
        const relative = path.relative(root, target);
        return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative)) ? relative.split(path.sep).join('/') : null;
    };
    let repo = command === 'mcp' ? path.resolve(cwd, env.DASH_REVIEW_PROJECT || '.') : cwd;
    const rest = [];
    const local = value => {
        const relative = inside(cwd, path.resolve(cwd, value));
        if (relative === null) throw Error(t('docker.pathOutside', {path: value}));
        return relative || '.';
    };
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (hostOnly.has(arg)) throw Error(t('docker.hostOnly', {option: arg}));
        if (arg === '--repo') { repo = path.resolve(cwd, args[++i] ?? ''); rest.push('--repo', '/repo'); }
        // `--files-from -` is standard input: it reaches the engine through the container's own.
        else if (arg === '--files-from' && args[i+1] === '-') rest.push(arg, args[++i]);
        else if (pathOptions.has(arg)) rest.push(arg, local(args[++i] ?? ''));
        else if (arg.startsWith('--')) rest.push(arg);
        // Paths inside the repository use forward slashes whatever the host shell prefers.
        else if (i > 0 && ['--file','--allow-secret-like'].includes(args[i-1])) rest.push(platform === 'win32' ? arg.replaceAll('\\', '/') : arg);
        else rest.push(i > 0 && ['--base','--head','--title','--task','--project','--phase','--name','--revision','--observed-at','--run','--turn'].includes(args[i-1])
            ? arg : local(arg));
    }
    if (['draft','auto','validate','build'].includes(command) && !rest.includes('--repo')) rest.push('--repo', '/repo');
    // Inside the container the project is always /repo. Its name on the host keeps the memory of tasks apart per project.
    if (command === 'auto' && !rest.includes('--project')) rest.push('--project', path.basename(repo) || 'Git');
    // The sample walkthrough reads nothing of the user's, so no project is mounted for it.
    const project = command === 'demo' ? ['-w', '/tmp'] : ['-v', repo + ':/repo:ro', '-v', cwd + ':/work:ro', '-w', '/work'];
    const run = ['run','--rm','-i','--init','--label','dash-review=1', ...project, '-v', data + ':/data', '-e', 'HOME=/tmp',
        '-e', 'DASH_REVIEW_HOST_DATA=' + data];
    if (user) run.push('--user', user);
    for (const name of forwarded) if (env[name]) run.push('-e', name + '=' + env[name]);
    if (env.DASH_REVIEW_ALLOW_SECRET_LIKE) run.push('-e', 'DASH_REVIEW_ALLOW_SECRET_LIKE=' + env.DASH_REVIEW_ALLOW_SECRET_LIKE);
    // The engine sees the project as /repo. The viewer needs the host's path for its "open in my editor" links.
    if (command === 'mcp') run.push('-e', 'DASH_REVIEW_PROJECT=/repo', '-e', 'DASH_REVIEW_HOST_PROJECT=' + repo);
    if (command === 'mcp' || command === 'serve') {
        if (!Number.isInteger(port)) throw Error(t('docker.port'));
        run.push('-p', '127.0.0.1:' + port + ':' + port, '-e', 'DASH_REVIEW_PORT=' + port);
    }
    return [...run, image, command, ...rest];
}

// The usual port first, so the viewer's settings in the browser survive between sessions; any free one otherwise.
const probePort = wanted => new Promise((resolve, reject) => {
    const probe = createServer().once('error', reject).listen(wanted, '127.0.0.1', () => {
        const {port} = probe.address();
        probe.close(() => resolve(port));
    });
});
const freePort = () => probePort(usualPort).catch(() => probePort(0));

export function imageReady() {
    const result = spawnSync('docker', ['image','inspect','--format','{{.Id}}',image], {encoding:'utf8',timeout:20000});
    return !result.error && result.status === 0;
}

// With `capture` the engine's standard output is passed on and also returned, so the caller can act on the printed path.
export async function runInDocker(command, args, {capture = false} = {}) {
    if (spawnSync('docker', ['--version'], {timeout:15000}).error) throw Error(t('docker.missing'));
    if (!imageReady()) throw Error(t('docker.imageMissing', {image}));
    const data = dataRoot();
    mkdirSync(data, {recursive:true, mode:0o700});
    const port = ['mcp','serve'].includes(command) ? await freePort() : undefined;
    const user = process.platform === 'win32' ? undefined : process.getuid() + ':' + process.getgid();
    // The container has no locale of its own: the language chosen on the host goes in explicitly.
    const env = {...process.env, DASH_REVIEW_LANG:language()};
    const child = spawn('docker', dockerPlan(command, args, {cwd:process.cwd(), env, port, user, data}),
        {stdio:['inherit', capture ? 'pipe' : 'inherit', 'inherit']});
    let printed = '';
    child.stdout?.setEncoding('utf8').on('data', text => { printed += text; process.stdout.write(text); });
    for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => child.kill(signal));
    const code = await new Promise((resolve, reject) => child.on('error', reject).on('exit', resolve));
    process.exitCode = code ?? 1;
    return printed;
}

// The ready image published next to the source repository, for the same version and with the Russian voice inside.
// Its address follows the repository named in package.json, so a fork pulls its own.
const origin = /github\.com[/:]([^/]+)\/[^/]+?(?:\.git)?$/.exec(JSON.parse(readFileSync(nodePath.join(packageRoot,'package.json'),'utf8')).repository?.url ?? '');
export const publishedImage = origin ? 'ghcr.io/' + origin[1].toLowerCase() + '/dash-review-engine:' + version : null;

// Downloads the ready image and gives it the local name. Returns false when there is none to download:
// the caller builds it on this machine instead.
export function pullImage({log = console.log} = {}) {
    if (spawnSync('docker', ['--version'], {timeout:15000}).error) throw Error(t('docker.missing'));
    if (!publishedImage) return false;
    log('$ docker pull ' + publishedImage);
    const pulled = spawnSync('docker', ['pull', publishedImage], {stdio:['ignore','inherit','pipe'], timeout:1800000});
    if (pulled.error || pulled.status !== 0) return false;
    const tagged = spawnSync('docker', ['tag', publishedImage, image], {timeout:20000});
    if (tagged.error || tagged.status !== 0) return false;
    log(t('docker.built', {image, path: dataRoot()}));
    return true;
}

export function buildImage({voice = true, log = console.log} = {}) {
    if (spawnSync('docker', ['--version'], {timeout:15000}).error) throw Error(t('docker.missing'));
    const args = ['build','-f',nodePath.join(packageRoot,'Dockerfile.engine'),'-t',image,'--build-arg','VOICE=' + (voice ? '1' : '0'),packageRoot];
    log('$ docker ' + args.join(' '));
    const result = spawnSync('docker', args, {stdio:'inherit', timeout:1800000});
    if (result.error || result.status !== 0) throw Error(t('docker.buildFailed'));
    log(t('docker.built', {image, path: dataRoot()}));
}
