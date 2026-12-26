// Runs the engine inside a container, so the same commands work where its Linux tooling is missing (Windows) or
// unwanted. The project is mounted read-only; the library stays in the user's data directory on the host.
import {spawn,spawnSync} from 'node:child_process';
import {mkdirSync,readFileSync} from 'node:fs';
import {createServer} from 'node:net';
import nodePath from 'node:path';
import {dataRoot,packageRoot} from './home.mjs';

export const version = JSON.parse(readFileSync(nodePath.join(packageRoot,'package.json'),'utf8')).version;
export const image = 'dash-review-engine:' + version;
const proxied = new Set(['draft','auto','validate','build','junit','usage','serve','mcp']);
// Options whose value is a path the container has to see, and those that make no sense inside it.
const pathOptions = new Set(['--markdown','--evidence','--usage']);
const hostOnly = new Set(['--dir','--media','--piper','--vosk','--port']);
const forwarded = ['DASH_REVIEW_WORKTREE','DASH_REVIEW_EVIDENCE'];

export function wantsDocker(command, env = process.env, platform = process.platform) {
    if (!proxied.has(command) || env.DASH_REVIEW_CONTAINER === '1' || env.DASH_REVIEW_DOCKER === '0') return false;
    return env.DASH_REVIEW_DOCKER === '1' || platform === 'win32';
}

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
        if (relative === null) throw Error('В режиме Docker путь должен лежать внутри текущего каталога: ' + value);
        return relative || '.';
    };
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (hostOnly.has(arg)) throw Error('Параметр ' + arg + ' в режиме Docker не используется: библиотека и голос находятся в каталоге данных');
        if (arg === '--repo') { repo = path.resolve(cwd, args[++i] ?? ''); rest.push('--repo', '/repo'); }
        else if (pathOptions.has(arg)) rest.push(arg, local(args[++i] ?? ''));
        else if (arg.startsWith('--')) rest.push(arg);
        // Paths inside the repository use forward slashes whatever the host shell prefers.
        else if (i > 0 && ['--file','--allow-secret-like'].includes(args[i-1])) rest.push(platform === 'win32' ? arg.replaceAll('\\', '/') : arg);
        else rest.push(i > 0 && ['--base','--head','--title','--task','--phase','--name','--revision','--observed-at','--run','--turn'].includes(args[i-1])
            ? arg : local(arg));
    }
    if (['draft','auto','validate','build'].includes(command) && !rest.includes('--repo')) rest.push('--repo', '/repo');
    const run = ['run','--rm','-i','--init','--label','dash-review=1',
        '-v', repo + ':/repo:ro', '-v', cwd + ':/work:ro', '-v', data + ':/data', '-w', '/work', '-e', 'HOME=/tmp',
        '-e', 'DASH_REVIEW_HOST_DATA=' + data];
    if (user) run.push('--user', user);
    for (const name of forwarded) if (env[name]) run.push('-e', name + '=' + env[name]);
    if (env.DASH_REVIEW_ALLOW_SECRET_LIKE) run.push('-e', 'DASH_REVIEW_ALLOW_SECRET_LIKE=' + env.DASH_REVIEW_ALLOW_SECRET_LIKE);
    if (command === 'mcp') run.push('-e', 'DASH_REVIEW_PROJECT=/repo');
    if (command === 'mcp' || command === 'serve') {
        if (!Number.isInteger(port)) throw Error('Нужен свободный порт');
        run.push('-p', '127.0.0.1:' + port + ':' + port, '-e', 'DASH_REVIEW_PORT=' + port);
    }
    return [...run, image, command, ...rest];
}

const freePort = () => new Promise((resolve, reject) => {
    const probe = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
        const {port} = probe.address();
        probe.close(() => resolve(port));
    });
});

export function imageReady() {
    const result = spawnSync('docker', ['image','inspect','--format','{{.Id}}',image], {encoding:'utf8',timeout:20000});
    return !result.error && result.status === 0;
}

export async function runInDocker(command, args) {
    if (spawnSync('docker', ['--version'], {timeout:15000}).error) throw Error('Нужен Docker. Установите Docker Desktop и повторите');
    if (!imageReady()) throw Error('Образ ' + image + ' не собран. Выполните один раз: dash-review setup docker');
    const data = dataRoot();
    mkdirSync(data, {recursive:true, mode:0o700});
    const port = ['mcp','serve'].includes(command) ? await freePort() : undefined;
    const user = process.platform === 'win32' ? undefined : process.getuid() + ':' + process.getgid();
    const child = spawn('docker', dockerPlan(command, args, {cwd:process.cwd(), port, user, data}), {stdio:'inherit'});
    for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => child.kill(signal));
    const code = await new Promise((resolve, reject) => child.on('error', reject).on('exit', resolve));
    process.exitCode = code ?? 1;
}

export function buildImage({voice = true, log = console.log} = {}) {
    if (spawnSync('docker', ['--version'], {timeout:15000}).error) throw Error('Нужен Docker. Установите Docker Desktop и повторите');
    const args = ['build','-f',nodePath.join(packageRoot,'Dockerfile.engine'),'-t',image,'--build-arg','VOICE=' + (voice ? '1' : '0'),packageRoot];
    log('$ docker ' + args.join(' '));
    const result = spawnSync('docker', args, {stdio:'inherit', timeout:1800000});
    if (result.error || result.status !== 0) throw Error('Образ не собран. Сообщение Docker выше');
    log('\nГотово: ' + image + '. Команды dash-review в этом режиме работают через Docker, библиотека лежит в ' + dataRoot());
}
