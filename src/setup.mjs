// One-time setup for a developer's machine: connect an agent, install a local voice, check the environment.
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join, resolve} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {dataRoot, installedVoice, packageRoot, voiceDir} from './home.mjs';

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
            throw Error('Команда не выполнена: ' + quote(args) + '\n' + String(result.stderr || result.error?.message || '').trim().slice(0, 400));
    }
}

// The plugin skill, renamed for a personal install and pointed at this copy of the guide.
export function personalSkill() {
    const source = readFileSync(join(packageRoot, 'integrations/claude/skills/demo/SKILL.md'), 'utf8');
    const guide = join(packageRoot, 'examples/agent.md');
    const text = source.replace(/^name: demo$/m, 'name: dash-review')
        .replace('прочти `examples/agent.md` из каталога, указанного в переменной DASH_REVIEW_ROOT', 'прочти `' + guide + '`');
    if (text === source || !text.includes(guide)) throw Error('Не удалось подготовить навык: изменился исходный текст');
    return text.trimEnd() + '\n\n' + marker + '\n';
}

function project(flags) {
    if (flags.project === undefined) return [];
    const path = resolve(flags.project);
    if (!existsSync(join(path, '.git'))) throw Error('В --project нужен корень локального Git: ' + path);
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
        log('Навык: ' + file);
        return;
    }
    if (found('claude').error || found('claude').status !== 0) throw Error('Команда claude не найдена. Установите Claude Code и повторите, либо выполните вручную:\n' + quote(commands[1].args));
    if (existsSync(file) && !readFileSync(file, 'utf8').includes(marker) && !flags.force)
        throw Error('Файл ' + file + ' уже существует и создан не этой командой. Для замены добавьте --force');
    runAll(commands, false, log);
    mkdirSync(dir, {recursive: true, mode: 0o700});
    writeFileSync(file, personalSkill(), {mode: 0o600});
    log('Навык установлен: ' + file);
    log('\nГотово. Перезапустите Claude Code в корне своего проекта и напишите:\n  /dash-review Покажи задачу и результат');
}

function codex(flags, log) {
    const env = project(flags).flatMap(pair => ['--env', pair]);
    const commands = [
        {args: ['codex', 'mcp', 'remove', 'dash-review'], optional: true},
        {args: ['codex', 'mcp', 'add', 'dash-review', ...env, '--', ...server()]}
    ];
    if (!flags.print && (found('codex').error || found('codex').status !== 0))
        throw Error('Команда codex не найдена. Установите Codex CLI и повторите, либо выполните вручную:\n' + quote(commands[1].args));
    runAll(commands, Boolean(flags.print), log);
    log('\nНавыков у этой связки нет. Добавьте в AGENTS.md своего проекта правила из\n  ' + join(packageRoot, 'examples/agent-integrations/codex.md') +
        '\nЗатем запустите Codex в корне проекта и попросите: «Покажи задачу и результат через dash-review».' +
        '\nЕсли инструмент не видит проект, повторите с указанием корня: dash-review setup codex --project .');
}

const voiceFiles = [
    {name: 'ru_RU-denis-medium.onnx', sha256: '879bc365cb14d1380e3f5ed6044162ccf54c99f6161871569b7f830aec3ce841', limit: 128 * 2 ** 20},
    {name: 'ru_RU-denis-medium.onnx.json', sha256: '5891b94580ae739a8cdc5d17591db6800333f85164d13599aca893883d99b9eb', limit: 2 ** 20}
];
const voiceBase = 'https://huggingface.co/rhasspy/piper-voices/resolve/main/ru/ru_RU/denis/medium/';
const piperVersion = '1.9.2';

async function download(url, file, {sha256, limit}) {
    const response = await fetch(url, {redirect: 'follow'});
    if (!response.ok || !response.body) throw Error('Не удалось скачать ' + url + ' · HTTP ' + response.status);
    const hash = createHash('sha256');
    let size = 0;
    const counted = Readable.fromWeb(response.body).on('data', chunk => {
        hash.update(chunk);
        if ((size += chunk.length) > limit) counted.destroy(Error('Файл больше ожидаемого: ' + url));
    });
    await pipeline(counted, createWriteStream(file + '.part', {mode: 0o600}));
    if (hash.digest('hex') !== sha256) { rmSync(file + '.part', {force: true}); throw Error('Контрольная сумма не совпала: ' + url); }
    renameSync(file + '.part', file);
}

async function voice(flags, log) {
    const dir = voiceDir(), libs = join(dir, 'libs');
    const pip = ['/usr/bin/python3', '-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '--target', libs, 'piper-tts==' + piperVersion];
    if (flags.print) {
        log(quote(pip));
        for (const file of voiceFiles) log('скачать ' + voiceBase + file.name + ' → ' + join(dir, file.name));
        log('Профиль: ' + join(dir, 'voice.json'));
        return;
    }
    if (process.platform === 'win32') throw Error('В Windows голос входит в образ движка: dash-review setup docker');
    if (!existsSync('/usr/bin/python3')) throw Error('Нужен /usr/bin/python3');
    mkdirSync(dir, {recursive: true, mode: 0o700});
    log('Голос ru_RU-denis-medium из набора piper-voices и движок piper-tts ' + piperVersion + ', около 330 МБ. Условия использования голоса проверьте до распространения записей.');
    if (!existsSync(join(libs, 'piper_tts-' + piperVersion + '.dist-info')) && !existsSync(join(libs, 'piper'))) {
        log('$ ' + quote(pip));
        const result = spawnSync(pip[0], pip.slice(1), {stdio: ['ignore', 'inherit', 'inherit'], timeout: 900000});
        if (result.error || result.status !== 0) throw Error('pip не установил piper-tts. В Debian и Ubuntu может понадобиться пакет python3-pip');
    }
    for (const file of voiceFiles) {
        const target = join(dir, file.name);
        if (existsSync(target) && createHash('sha256').update(readFileSync(target)).digest('hex') === file.sha256) continue;
        log('Скачиваем ' + file.name);
        await download(voiceBase + file.name, target, file);
    }
    writeFileSync(join(dir, 'voice.json'), JSON.stringify({label: 'Денис · Piper', libs: './libs', model: './' + voiceFiles[0].name,
        dictionary: {API: 'эй пи ай', PHP: 'пи эйч пи', SQL: 'эс кью эль', CLI: 'си эл ай', Git: 'гит', TypeScript: 'тайпскрипт', JavaScript: 'джаваскрипт'}}, null, 2) + '\n', {mode: 0o600});
    log('\nГотово. Команды auto и build и подключённые агенты теперь озвучивают разбор сами. Отключить для одной сборки: --no-voice');
}

export async function setup(target, flags = {}, log = console.log) {
    if (target === 'docker') {
        const {buildImage, image} = await import('./docker.mjs');
        if (flags.print) return log('docker build -f ' + join(packageRoot, 'Dockerfile.engine') + ' -t ' + image + ' ' + packageRoot);
        return buildImage({voice: !flags['no-voice'], log});
    }
    if (target === 'claude') return claude(flags, log);
    if (target === 'codex') return codex(flags, log);
    if (target === 'voice') return voice(flags, log);
    throw Error('Укажите, что настроить: dash-review setup claude | codex | voice | docker');
}

// What works on this machine. Returns the lines and whether the required parts are present.
export async function doctor(env = process.env, platform = process.platform) {
    const {image, imageReady, wantsDocker} = await import('./docker.mjs');
    const version = name => { const result = found(name); return result.error || result.status !== 0 ? null : String(result.stdout || result.stderr).trim().split('\n')[0]; };
    const major = Number(process.versions.node.split('.')[0]);
    const contained = wantsDocker('auto', env, platform);
    const docker = version('docker'), built = Boolean(docker) && imageReady();
    const git = existsSync('/usr/bin/git');
    const voice = installedVoice(env);
    const chrome = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].some(existsSync);
    const agents = [
        {ok: Boolean(version('claude')), text: 'Claude Code' + (version('claude') ? ': ' + version('claude') : ' не найден') + ' · dash-review setup claude'},
        {ok: Boolean(version('codex')), text: 'Codex CLI' + (version('codex') ? ': ' + version('codex') : ' не найден') + ' · dash-review setup codex'}
    ];
    const checks = contained ? [
        {ok: true, text: 'Система: ' + platform + ' · движок работает в Docker'},
        {ok: major >= 22, need: true, text: 'Node.js ' + process.versions.node + (major >= 22 ? '' : ' · нужен 22 или новее')},
        {ok: Boolean(docker), need: true, text: docker ? docker : 'Docker не найден · установите Docker Desktop'},
        {ok: built, need: true, text: built ? 'Образ ' + image + ' собран, голос внутри образа' : 'Образ ' + image + ' не собран · dash-review setup docker'},
        ...agents,
        {ok: true, text: 'Данные: ' + dataRoot(env)}
    ] : [
        {ok: true, text: 'Система: ' + platform + (platform === 'darwin' ? ' · на macOS не проверялось, запасной путь — DASH_REVIEW_DOCKER=1' : '')},
        {ok: major >= 22, need: true, text: 'Node.js ' + process.versions.node + (major >= 22 ? '' : ' · нужен 22 или новее')},
        {ok: git, need: true, text: 'Git в /usr/bin/git' + (git ? '' : ' · не найден')},
        {ok: existsSync('/usr/bin/python3'), text: 'Python в /usr/bin/python3 · нужен для отчётов JUnit и голоса'},
        {ok: Boolean(voice), text: voice ? 'Голос: ' + voice.profile : 'Голос не установлен · dash-review setup voice (без него остаются субтитры)'},
        ...agents,
        {ok: chrome, text: 'Chrome · нужен только для снимков интерфейса'},
        {ok: built, text: built ? 'Образ Docker ' + image + ' собран · включается переменной DASH_REVIEW_DOCKER=1' : 'Образ Docker не собран · нужен только для режима DASH_REVIEW_DOCKER=1'},
        {ok: true, text: 'Данные: ' + dataRoot(env)}
    ];
    return {ok: checks.every(check => check.ok || !check.need), lines: checks.map(check => (check.ok ? '✓ ' : check.need ? '✗ ' : '· ') + check.text)};
}
