// One-time setup for a developer's machine: connect an agent, install a local voice, check the environment.
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {basename, dirname, join, resolve, sep} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {dataRoot, hostPath, installedVoice, packageRoot, voiceDir, voiceProfile, voiceRoots} from './home.mjs';
import {language, t} from './messages.mjs';

const marker = '<!-- installed by dash-review setup -->';
const server = () => [process.execPath, join(packageRoot, 'src/cli.mjs'), 'mcp'];
const quote = args => args.map(arg => /^[\w@%+=:,./-]+$/.test(arg) ? arg : "'" + arg.replaceAll("'", "'\\''") + "'").join(' ');
// Agent CLIs are .cmd shims on Windows, which Node only starts through the shell.
const windows = process.platform === 'win32';
const winQuote = arg => /[\s"&|<>^]/.test(arg) ? '"' + arg.replaceAll('"', '\\"') + '"' : arg;
const start = (name, args, options) => windows
    ? spawnSync([name, ...args].map(winQuote).join(' '), {...options, shell: true})
    : spawnSync(name, args, options);
const found = name => start(name, ['--version'], {encoding: 'utf8', timeout: 15000});

function runAll(commands, print, log) {
    for (const {args, optional} of commands) {
        log((print ? '' : '$ ') + quote(args));
        if (print) continue;
        const result = start(args[0], args.slice(1), {encoding: 'utf8', timeout: 60000});
        if (!optional && (result.error || result.status !== 0))
            throw Error(t('setup.commandFailed', {command: quote(args), output: String(result.stderr || result.error?.message || '').trim().slice(0, 400)}));
    }
}

// The plugin skill, renamed for a personal install and pointed at this copy of the guide.
export function personalSkill() {
    const source = readFileSync(join(packageRoot, 'integrations/claude/skills/demo/SKILL.md'), 'utf8');
    const guide = join(packageRoot, 'examples/agent.md');
    const text = source.replace(/^name: demo$/m, 'name: dash-review')
        .replace('прочти `examples/agent.md` из каталога, указанного в переменной DASH_REVIEW_ROOT', 'прочти `' + guide + '`');
    if (text === source || !text.includes(guide)) throw Error(t('setup.skillChanged'));
    return text.trimEnd() + '\n\n' + marker + '\n';
}

function project(flags) {
    if (flags.project === undefined) return [];
    const path = resolve(flags.project);
    if (!existsSync(join(path, '.git'))) throw Error(t('setup.projectRoot', {path}));
    return ['DASH_REVIEW_PROJECT=' + path];
}

function claude(flags, log) {
    const env = project(flags).flatMap(pair => ['-e', pair]);
    const commands = [
        {args: ['claude', 'mcp', 'remove', '--scope', 'user', 'dash-review'], optional: true},
        {args: ['claude', 'mcp', 'add', '--scope', 'user', 'dash-review', ...env, '--', ...server()]}
    ];
    const dir = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'skills', 'dash-review');
    const file = join(dir, 'SKILL.md');
    if (flags.print) {
        runAll(commands, true, log);
        log(t('setup.skill', {file}));
        return;
    }
    if (found('claude').error || found('claude').status !== 0) throw Error(t('setup.agentMissing', {name: 'claude', product: 'Claude Code', command: quote(commands[1].args)}));
    if (existsSync(file) && !readFileSync(file, 'utf8').includes(marker) && !flags.force)
        throw Error(t('setup.skillExists', {file}));
    runAll(commands, false, log);
    mkdirSync(dir, {recursive: true, mode: 0o700});
    writeFileSync(file, personalSkill(), {mode: 0o600});
    log(t('setup.skillInstalled', {file}));
    log(t('setup.claudeDone'));
}

function codex(flags, log) {
    const env = project(flags).flatMap(pair => ['--env', pair]);
    const commands = [
        {args: ['codex', 'mcp', 'remove', 'dash-review'], optional: true},
        {args: ['codex', 'mcp', 'add', 'dash-review', ...env, '--', ...server()]}
    ];
    if (!flags.print && (found('codex').error || found('codex').status !== 0))
        throw Error(t('setup.agentMissing', {name: 'codex', product: 'Codex CLI', command: quote(commands[1].args)}));
    runAll(commands, Boolean(flags.print), log);
    log(t('setup.codexDone', {file: join(packageRoot, 'examples/agent-integrations/codex.md')}));
}

const piperVersion = '1.9.2';
const voiceBase = 'https://huggingface.co/rhasspy/piper-voices/resolve/main/';
// One voice per language of the engine, all of medium quality. `onnx` and `config` are the sha256 of the model and
// of its settings. Where each voice comes from and its licence: docs/narration.md.
// The pronunciation dictionary holds Russian spellings, so only the Russian voice has one.
export const voices = {
    ru: {label: 'Денис · Piper', path: 'ru/ru_RU/denis/medium/ru_RU-denis-medium',
        onnx: '879bc365cb14d1380e3f5ed6044162ccf54c99f6161871569b7f830aec3ce841',
        config: '5891b94580ae739a8cdc5d17591db6800333f85164d13599aca893883d99b9eb',
        dictionary: {API: 'эй пи ай', PHP: 'пи эйч пи', SQL: 'эс кью эль', CLI: 'си эл ай', Git: 'гит', TypeScript: 'тайпскрипт', JavaScript: 'джаваскрипт'}},
    en: {label: 'LJ Speech · Piper', path: 'en/en_US/ljspeech/medium/en_US-ljspeech-medium',
        onnx: '6f52a751e2349abe7a76735eb09dc1875298c77ea2342ffd2fef79ff81b87f22',
        config: '141d612cc0a95ed7efc1ca936b845c2364967f2e9217c5dbfcf69fc4d6c65860'},
    uk: {label: 'Лада · Piper', path: 'uk/uk_UA/lada/medium/uk_UA-lada-medium',
        onnx: '12a880820fa1088643a46c8d483624ca7df7bdca945c3496f5f9fa4386c75317',
        config: '75fd595669f0777880f9a0d9d6548151ffe827e799fb67a069ce50af90a1993a'}
};
// The language of the voice that Dockerfile.engine builds into the image.
const imageVoice = 'ru';
const hasPiper = libs => existsSync(join(libs, 'piper_tts-' + piperVersion + '.dist-info')) || existsSync(join(libs, 'piper'));

// What `setup voice` does for one language: nothing is written or downloaded here.
// The Piper libraries are installed once and shared; every language adds its model and its profile.
export function voicePlan(lang = language(), env = process.env) {
    const spec = voices[lang], name = basename(spec.path);
    // A running container cannot add to its image: a voice installed there goes to the mounted data directory.
    const root = env.DASH_REVIEW_CONTAINER === '1' ? join(dataRoot(env), 'voice') : voiceDir(env);
    const profile = voiceProfile(root, lang), dir = dirname(profile);
    const shared = voiceRoots(env).map(base => join(base, 'libs')).find(hasPiper);
    const libs = shared ?? join(root, 'libs');
    const files = [['.onnx', spec.onnx, 128 * 2 ** 20], ['.onnx.json', spec.config, 2 ** 20]]
        .map(([suffix, sha256, limit]) => ({name: name + suffix, sha256, limit, url: voiceBase + spec.path + suffix, target: join(dir, name + suffix)}));
    return {lang, name, dir, profile, libs, files,
        pip: shared ? null : ['/usr/bin/python3', '-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '--target', libs, 'piper-tts==' + piperVersion],
        // Paths in a profile are resolved from its directory. Libraries outside the voice directory are named in full.
        content: {label: spec.label, libs: !libs.startsWith(root + sep) ? libs : dir === root ? './libs' : '../libs', model: './' + name + '.onnx',
            ...(spec.dictionary && {dictionary: spec.dictionary})}};
}

async function download(url, file, {sha256, limit}) {
    const response = await fetch(url, {redirect: 'follow'});
    if (!response.ok || !response.body) throw Error(t('setup.downloadFailed', {url, status: response.status}));
    const hash = createHash('sha256');
    let size = 0;
    const counted = Readable.fromWeb(response.body).on('data', chunk => {
        hash.update(chunk);
        if ((size += chunk.length) > limit) counted.destroy(Error(t('setup.downloadTooLarge', {url})));
    });
    await pipeline(counted, createWriteStream(file + '.part', {mode: 0o600}));
    if (hash.digest('hex') !== sha256) { rmSync(file + '.part', {force: true}); throw Error(t('setup.checksum', {url})); }
    renameSync(file + '.part', file);
}

async function voice(flags, log) {
    const plan = voicePlan();
    if (flags.print) {
        if (plan.pip) log(quote(plan.pip));
        for (const file of plan.files) log(t('setup.printDownload', {url: file.url, file: file.target}));
        log(t('setup.profile', {file: plan.profile}));
        return;
    }
    if (process.platform === 'win32') throw Error(t('setup.voiceWindows'));
    if (!existsSync('/usr/bin/python3')) throw Error(t('setup.python'));
    // The voice built into the image is not installed a second time into the data directory.
    const ready = installedVoice(plan.lang);
    if (ready && ready.profile !== plan.profile) return log(t('setup.voiceReady', {lang: plan.lang, profile: hostPath(ready.profile)}));
    mkdirSync(plan.dir, {recursive: true, mode: 0o700});
    log(t('setup.voiceIntro', {name: plan.name, version: piperVersion}));
    if (plan.pip) {
        log('$ ' + quote(plan.pip));
        const result = spawnSync(plan.pip[0], plan.pip.slice(1), {stdio: ['ignore', 'inherit', 'inherit'], timeout: 900000});
        if (result.error || result.status !== 0) throw Error(t('setup.pipFailed'));
    }
    for (const file of plan.files) {
        if (existsSync(file.target) && createHash('sha256').update(readFileSync(file.target)).digest('hex') === file.sha256) continue;
        log(t('setup.downloading', {name: file.name}));
        await download(file.url, file.target, file);
    }
    writeFileSync(plan.profile, JSON.stringify(plan.content, null, 2) + '\n', {mode: 0o600});
    log(t('setup.voiceDone', {lang: plan.lang}));
}

export async function setup(target, flags = {}, log = console.log) {
    if (target === 'docker') {
        const {buildImage, image, publishedImage, pullImage, saveSettings} = await import('./docker.mjs');
        if (flags.off) { saveSettings({engine: undefined}); return log(t('setup.dockerOff')); }
        // The ready image has the voice inside. Building here is the choice of --build and --no-voice, and the fallback.
        const local = flags.build || flags['no-voice'] || !publishedImage;
        const build = 'docker build -f ' + join(packageRoot, 'Dockerfile.engine') + ' -t ' + image + ' ' + packageRoot;
        if (flags.print) return log(local ? build : 'docker pull ' + publishedImage + '\ndocker tag ' + publishedImage + ' ' + image + '\n# ' + build);
        if (local || !pullImage({log})) {
            if (!local) log(t('setup.dockerFallback'));
            buildImage({voice: !flags['no-voice'], log});
        }
        // From now on the engine commands on this machine run in the container.
        saveSettings({engine: 'docker'});
        return;
    }
    if (target === 'claude') return claude(flags, log);
    if (target === 'codex') return codex(flags, log);
    if (target === 'voice') return voice(flags, log);
    throw Error(t('cli.setupTarget'));
}

// What works on this machine. Returns the lines and whether the required parts are present.
export async function doctor(env = process.env, platform = process.platform) {
    const {image, imageReady, wantsDocker} = await import('./docker.mjs');
    const version = name => { const result = found(name); return result.error || result.status !== 0 ? null : String(result.stdout || result.stderr).trim().split('\n')[0]; };
    const major = Number(process.versions.node.split('.')[0]);
    const contained = wantsDocker('auto', env, platform);
    const docker = version('docker'), built = Boolean(docker) && imageReady();
    const git = existsSync('/usr/bin/git');
    // The voices found from here and, for the language of the engine, the command that adds a missing one.
    // With the engine in a container its built-in voice is not visible from the host: only the added ones are listed.
    const lang = language(), spoken = Object.keys(voices).filter(code => installedVoice(code, env));
    const speech = [...spoken.map(code => ({ok: true, text: t('doctor.voice', {lang: code, profile: installedVoice(code, env).profile})})),
        ...(spoken.includes(lang) || (contained && lang === imageVoice) ? [] : [{ok: false, text: t('doctor.voiceMissing', {lang})}])];
    const chrome = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].some(existsSync);
    const agent = (name, command) => {
        const seen = version(command);
        return {ok: Boolean(seen), text: t(seen ? 'doctor.agent' : 'doctor.agentMissing', {name, version: seen, command: 'dash-review setup ' + command})};
    };
    const agents = [agent('Claude Code', 'claude'), agent('Codex CLI', 'codex')];
    const node = {ok: major >= 22, need: true, text: t(major >= 22 ? 'doctor.node' : 'doctor.nodeOld', {version: process.versions.node})};
    const data = {ok: true, text: t('doctor.data', {path: dataRoot(env)})};
    const checks = contained ? [
        {ok: true, text: t('doctor.systemDocker', {platform})},
        node,
        {ok: Boolean(docker), need: true, text: docker ? docker : t('doctor.dockerMissing')},
        {ok: built, need: true, text: t(built ? 'doctor.imageReady' : 'doctor.imageMissing', {image})},
        ...speech,
        ...agents,
        data
    ] : [
        {ok: true, text: t(platform === 'darwin' ? 'doctor.systemMac' : 'doctor.system', {platform})},
        node,
        {ok: git, need: true, text: t(git ? 'doctor.git' : 'doctor.gitMissing')},
        {ok: existsSync('/usr/bin/python3'), text: t('doctor.python')},
        ...speech,
        ...agents,
        {ok: chrome, text: t('doctor.chrome')},
        {ok: built, text: t(built ? 'doctor.dockerImage' : 'doctor.dockerImageMissing', {image})},
        data
    ];
    return {ok: checks.every(check => check.ok || !check.need), lines: checks.map(check => (check.ok ? '✓ ' : check.need ? '✗ ' : '· ') + check.text)};
}
