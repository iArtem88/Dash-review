import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { snapshot } from '../src/git.mjs'

const env = {
  PATH: '/usr/bin:/bin', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_ALLOW_PROTOCOL: '', GIT_AUTHOR_NAME: 'Fixture', GIT_COMMITTER_NAME: 'Fixture',
  GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_EMAIL: 'test@example.invalid',
}

function fixture(t, format = 'sha1') {
  const root = mkdtempSync(join(tmpdir(), 'dash-review-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const repo = join(root, 'fixture')
  const run = (args, input) => execFileSync('/usr/bin/git',
    ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo, env, input, encoding: 'utf8' }).trim()
  execFileSync('/usr/bin/git', ['init', '-q', '--template=', '--initial-branch=main',
    '--object-format=' + format, repo], { env })
  const git = (...args) => run(args)
  function put(path, value, mode = '100644') {
    const oid = mode === '160000' ? value : run(['hash-object', '-w', '--stdin'], value)
    git('update-index', '--add', '--cacheinfo', mode, oid, path)
    return oid
  }
  let parent
  function commit() {
    const tree = git('write-tree')
    parent = git('commit-tree', tree, '-m', 'Fixture', ...parent ? ['-p', parent] : [])
    git('update-ref', 'HEAD', parent)
    return parent
  }
  const read = (paths, options) => snapshot({ repo, base: 'HEAD~1', head: 'HEAD', paths, ...options })
  return { root, repo, git, run, put, commit, read }
}
// Fixture lines are written with markers so that this file itself holds no key-value pairs.
const word = text => text.replaceAll('~p', 'password').replaceAll('~t', 'token').replaceAll('~k', 'api_key')

test('exports only chosen blobs and compares normalized real lines with zero-based edits', t => {
  const { put, git, commit, read, repo } = fixture(t)
  const path = 'src/файл с пробелами.js'
  const before = 'keep\nold\nmiddle\ndrop\nend\n'
  const after = 'first\nkeep\nnew\nsecond\nmiddle\nend\n'
  put(path, before.replaceAll('\n', '\r\n'))
  put('same', '')
  put('other', 'unchosen')
  put('old', 'moved')
  put('.env.local', 'test')
  put('keys/keyfile', 'test')
  const base = commit()
  put(path, after)
  put('other', 'unchosen changes')
  put('new', 'moved')
  git('update-index', '--force-remove', 'old')
  const head = commit()
  writeFileSync(join(repo, 'same'), 'working copy')
  git('replace', head, base)
  assert.deepEqual(read([path, 'new', 'old', 'same']), {
    base, head, paths: ['new', 'old', 'other', 'same', path],
    changes: [
      { path: 'new', status: 'A' }, { path: 'old', status: 'D' },
      { path: 'other', status: 'M' }, { path, status: 'M' },
    ],
    sources: {
      [path]: { previous: before, current: after, edits: [[0, 0, 0, 1], [1, 1, 2, 2], [3, 1, 5, 0]] },
      same: { previous: '', current: '', edits: [] },
      new: { previous: null, current: 'moved', edits: [] },
      old: { previous: 'moved', current: null, edits: [] },
    },
  })
})

test('keeps mode and line-ending changes in the index without inventing replacement ranges', t => {
  const { put, commit, read } = fixture(t)
  put('line-endings', 'a\r\nb\r\n')
  put('mode', 'unchanged')
  put('tail', 'a\n')
  commit()
  put('line-endings', 'a\nb\n')
  put('mode', 'unchanged', '100755')
  put('tail', 'a\n@@ -2,5 +3,4 @@\nlast')
  commit()
  const { sources, changes } = read(['line-endings', 'mode', 'tail'])
  assert.deepEqual(changes, ['line-endings', 'mode', 'tail'].map(path => ({ path, status: 'M' })))
  assert.deepEqual(sources['line-endings'].edits, [])
  assert.deepEqual(sources.mode.edits, [])
  assert.deepEqual(sources.tail.edits, [[1, 0, 1, 2]])
})

for (const format of ['sha1', 'sha256']) {
  test('resolves packed local refs, OIDs and detached worktrees using ' + format, t => {
    const { put, git, commit, read, root, repo } = fixture(t, format)
    put('a', '1')
    const base = commit()
    git('tag', '-a', 'start', '-m', 'Initial')
    put('a', '2')
    const head = commit()
    const linked = join(root, 'linked')
    git('worktree', 'add', '-q', '--detach', linked, head)
    git('pack-refs', '--all')
    git('repack', '-ad')
    const expected = read(['a'], { base, head })
    assert.equal(expected.base, base)
    assert.equal(expected.head, head)
    assert.deepEqual(read(['a'], { base: 'start', head: 'main' }), expected)
    assert.deepEqual(read(['a'], { repo: linked, base: 'HEAD^' }), expected)
    assert.deepEqual(read(['a'], { repo: join(repo, '.git') }), expected)
  })
}

test('avoids checkout configuration, attributes and external commands', t => {
  const { put, commit, read, repo, root, git } = fixture(t)
  put('.gitattributes', '* diff=custom filter=custom\n')
  put('a', '1')
  commit()
  put('a', '2')
  commit()
  const marker = join(root, 'executed')
  const command = 'touch ' + marker
  for (const key of ['diff.external', 'diff.custom.textconv', 'core.fsmonitor', 'filter.custom.smudge'])
    git('config', key, command)
  assert.equal(read(['a']).sources.a.current, '2')
  assert.equal(existsSync(marker), false)
  writeFileSync(join(repo, '.git/config'), '[broken\n')
  assert.deepEqual(read(['a']).sources.a.edits, [[0, 1, 0, 1]])
  writeFileSync(join(repo, '.git/objects/info/alternates'), 'missing\n')
  assert.throws(() => read(['a']), /хранилищем/)
})

test('rejects unsupported paths, revisions, remote URLs and special modes', t => {
  const { put, commit, read } = fixture(t)
  const blob = put('a', 'a')
  const base = commit()
  put('link', 'a', '120000')
  put('sub', base, '160000')
  put('secret.json', 'none')
  commit()
  assert.deepEqual(read(['a']).paths, ['a'])
  for (const paths of [[], Array(21).fill('a'), ['a', 'A'], ['.env'], ['config/.env.local'],
    ['secret.json'], ['auth.json'], ['x.pem'], ['.git/config'], ['../a'], ['/a'], ['a\\b'], ['a\n'],
    ['*.php'], ['link'], ['sub'], ['missing']]) assert.throws(() => read(paths))
  assert.throws(() => read(Array.from({ length: 23 }, (_, i) => 'f' + i)), /23.*20/)
  assert.throws(() => read(['a', 'A']), /«A».*повторно/)
  assert.throws(() => read(['link']), /«link».*ссылка/)
  assert.throws(() => read(['a', 'missing']), /«missing» отклонён: нет в выбранных ревизиях/)
  for (const head of ['--help', 'main..HEAD', 'HEAD:a', 'HEAD@{1}', 'HEAD\n', 'HEAD;echo', blob])
    assert.throws(() => read(['a'], { head }))
  for (const repo of ['ssh://invalid/repo', 'git@example.invalid:repo', 'https://example.invalid/repo'])
    assert.throws(() => read(['a'], { repo }), /локальному/)
})

test('checks size, UTF-8, binary markers, secrets and missing local objects on either side', t => {
  const { put, commit, read, repo } = fixture(t)
  const max = 'я'.repeat(256 * 1024)
  put('large', max + 'a')
  put('removed', 'const apiKey = "fixture";')
  put('cr', 'a\rb')
  commit()
  put('large', 'ok')
  put('removed', 'ok')
  put('limit', max)
  put('binary', 'a\0b')
  put('invalid', Buffer.from([255]))
  put('keydata', '-----BEGIN PRIVATE KEY-----')
  const oid = put('local', 'must exist')
  commit()
  assert.equal(read(['limit']).sources.limit.current, max)
  assert.throws(() => read(['large']), /«large» отклонён: размер 513 КиБ превышает предел 512 КиБ/)
  assert.throws(() => read(['removed']), /«removed» отклонён: возможен секрет в строке 1 исходной версии \(значение похоже/)
  for (const path of ['removed', 'keydata']) assert.throws(() => read([path]), /секрет/)
  for (const path of ['cr', 'binary', 'invalid']) assert.throws(() => read([path]), /текст/)
  rmSync(join(repo, '.git/objects', oid.slice(0, 2), oid.slice(2)))
  assert.equal(read(['limit']).sources.limit.current, max)
  assert.throws(() => read(['local']), /cat-file/)
})

test('shows source files despite sensitive-looking names and ordinary code that mentions passwords', t => {
  const { put, commit, read } = fixture(t)
  const shown = [
    ['app/Http/Controllers/Auth/LoginController.php', '<?php\nclass LoginController {}\n'],
    ['config/auth.php', "<?php\nreturn ['~p' => env('DB_PASSWORD', ''), 'broker' => ['~t' => '~ps.~t']];\n"],
    ['database/migrations/0001_01_01_000000_create_password_reset_tokens_table.php', '<?php\n'],
    ['database/migrations/2019_12_14_000001_create_personal_access_tokens_table.php', '<?php\n'],
    ['app/Models/User.php', "<?php\nclass User {\n    protected $casts = ['~p' => 'hashed'];\n}\n"],
    ['app/Http/Requests/Register.php', "<?php\nreturn ['~p' => 'required|string|min:8', 'old' => ['~p' => 'current_~p']];\n"],
    ['lang/en/passwords.php', "<?php\nreturn ['~p' => 'Password', '~t' => 'This reset link is invalid.'];\n"],
    ['resources/js/form.ts', 'form.reset({\n  ~t: undefined,\n  ~p: currentPassword,\n  ~k: process.env.APP_KEY,\n})\n'],
    ['config/queue.php', "<?php\nreturn ['~t' => 'your-queue-token', '~p' => '${DB_PASSWORD}', 'mask' => ['~p' => '************']];\n"],
    ['docs/api-keys.md', 'Set `~p: <your-password>` in the profile.\n'],
    ['resources/js/Login.vue', '<template>\n  <two-factor :login-~t="twoFactorLoginToken" />\n</template>\n'],
    ['config/sanctum.php', "<?php\nreturn ['~t' => 'App\\\\Models\\\\PersonalAccessToken', '~p' => 'validation.~p.mixed'];\n"],
  ]
  put('seed', '1')
  commit()
  for (const [path, text] of shown) put(path, word(text))
  commit()
  const { sources, skipped } = read(shown.map(([path]) => path))
  assert.equal(skipped, undefined)
  for (const [path, text] of shown) assert.equal(sources[path].current, word(text))
})

test('keeps keys, key files and credential-like values blocked and names the path, the rule and the line', t => {
  const { put, commit, read } = fixture(t)
  const aws = 'AKIA' + 'ABCDEFGHIJKLMNOP', hub = 'ghp_' + 'a1B2'.repeat(9), pem = '-----BEGIN PRIVATE ' + 'KEY-----'
  const weak = 'S3cr3tPassw0rd!', live = 'sk_live_abcdefghijklmnop1234'
  const known = [['aws.php', "<?php\n$id = '" + aws + "';\n", 2], ['hub.js', '\n\nconst hub = "' + hub + '"\n', 3], ['pem.md', pem + '\n', 1]]
  const alike = [
    ['seed.php', "<?php\nreturn [\n    '~p' => '" + weak + "',\n];\n", 3],
    ['client.ts', 'export const options = { ~k: "' + live + '" }\n', 1],
    ['deploy.md', 'Run with\n\n    ~t=abcd1234efgh5678\n', 3],
    ['worker.js', "// ~t: abcd1234efgh5678\nstart({ ~t: 'correct-horse-battery' })\n", 1],
    ['factory.php', "<?php\nreturn ['name' => 'Ann', '~p' => 'SuperSecretPassword'];\n", 2],
    ['notes.txt', "'~p' => 'hashed'\n", 1], ['settings.yml', 'db:\n  ~p: required\n', 2],
  ]
  put('seed', '1')
  commit()
  for (const [path, text] of [...known, ...alike]) put(path, word(text))
  const names = ['.env', 'secrets.json', 'id_rsa', 'config/credentials.yml', 'keys/id_ed25519.php', 'tls/server.pem',
    'backup/dump.sql', 'config/.private/app.php', 'auth.json', 'tokens']
  for (const path of names) put(path, 'plain\n')
  commit()
  for (const [path, , line] of known) assert.throws(() => read([path]),
    error => error.message.startsWith('Файл «' + path + '» отклонён: возможен секрет в строке ' + line + ' (известный формат'))
  for (const [path, , line] of alike) assert.throws(() => read([path]),
    error => error.message.startsWith('Файл «' + path + '» отклонён: возможен секрет в строке ' + line + ' (значение похоже'))
  for (const secret of [aws, hub, weak, live, 'abcd1234', 'SuperSecret'])
    for (const [path] of [...known, ...alike]) assert.throws(() => read([path]), error => !error.message.includes(secret))
  assert.throws(() => read(['.env']), /«\.env» отклонён: скрытый путь/)
  assert.throws(() => read(['config/.private/app.php']), /скрытый путь/)
  for (const path of ['id_rsa', 'keys/id_ed25519.php', 'tls/server.pem', 'backup/dump.sql'])
    assert.throws(() => read([path]), /отклонён: имя похоже на ключ, сертификат или дамп/)
  for (const path of ['secrets.json', 'config/credentials.yml', 'auth.json', 'tokens'])
    assert.throws(() => read([path]), /отклонён: имя похоже на хранилище учётных данных/)

  // The operator's override lifts only the assignment heuristic and only for the listed path.
  for (const [path, text] of alike) {
    assert.equal(read([path], { allowSecretLike: [path] }).sources[path].current, word(text))
    assert.throws(() => read([path], { allowSecretLike: ['other.php'] }), /значение похоже/)
  }
  for (const [path] of known) assert.throws(() => read([path], { allowSecretLike: [path] }), /известный формат/)
  for (const path of names) assert.throws(() => read([path], { allowSecretLike: [path] }), /скрытый путь|имя похоже/)
  assert.throws(() => read(['seed.php'], { allowSecretLike: 'seed.php' }), /параметры/)

  // A tolerant caller receives the readable files and the reasons for the rest.
  const all = ['seed', ...known, ...alike, ...names].map(item => [item].flat()[0])
  const half = all.slice(0, 13), { sources, skipped } = read(half, { skip: true })
  assert.deepEqual(Object.keys(sources), ['seed'])
  assert.deepEqual(skipped.map(item => item.path).sort(), half.slice(1).sort())
  assert(skipped.every(item => /секрет в строке \d+|скрытый путь|имя похоже/.test(item.reason)))
  assert.deepEqual(read(['seed', 'seed.php'], { skip: true, allowSecretLike: ['seed.php'] }).skipped, [])
  assert.throws(() => read(all.slice(1, 15), { skip: true }),
    error => /^Ни один выбранный файл нельзя показать/.test(error.message) && error.message.includes('«aws.php» отклонён') &&
      error.message.includes('«.env» отклонён: скрытый путь') && /И ещё файлов — 4/.test(error.message))
})

test('explains the limit when the file list of a revision exceeds 16 MiB', t => {
  const { put, commit, read, run } = fixture(t)
  put('a', '1')
  commit()
  put('a', '2')
  const base = commit()
  const deep = Array(15).fill('d'.repeat(250)).join('/')
  const lines = ['blob', 'mark :1', 'data 1', 'x', 'commit refs/heads/main',
    'committer Fixture <test@example.invalid> 1700000000 +0000', 'data 1', 'b', 'from ' + base]
  for (let i = 0; i < 4500; i++) lines.push('M 100644 :1 ' + deep + '/f' + i)
  assert.equal(read(['a']).sources.a.current, '2')
  run(['fast-import', '--quiet'], lines.join('\n') + '\n')
  assert.throws(() => read(['a']), /ls-tree.*16 МиБ.*слишком много путей/)
})

test('shows tool, agent and CI configuration under hidden paths but not machine-local or secret places', t => {
  const { put, commit, read } = fixture(t)
  put('a', 'a')
  commit()
  const open = ['.claude/skills/task/SKILL.md', '.claude/hooks/hooks.mjs', '.github/workflows/ci.yml', '.gitlab-ci.yml',
    '.gitignore', '.editorconfig', '.eslintrc.js', '.codex/rules.md', 'packages/app/.gitignore']
  const closed = ['.env', '.env.example', '.npmrc', '.ssh/config', '.aws/credentials', '.git/config', '.idea/workspace.xml',
    '.claude/local/secrets.env', '.claude/settings.local.json', '.claude/.env', '.github/.secret/a.yml', '.unknown/readme.md']
  // Git itself refuses to store a path inside .git, so that one is only asked for.
  for (const path of [...open, ...closed]) if (!path.startsWith('.git/')) put(path, 'plain text\n')
  commit()
  const { sources, paths } = read(open)
  assert.deepEqual(Object.keys(sources).sort(), [...open].sort())
  for (const path of open) assert.ok(paths.includes(path))
  for (const path of closed) {
    assert.throws(() => read([path]), /скрытый путь|локальный файл настроек/, path)
    assert.ok(!paths.includes(path), path)
  }
  // Content is still scanned in a hidden configuration file.
  put('.github/workflows/deploy.yml', word('env:\n  ~t: "ghp_' + 'a1B2'.repeat(9) + '"\n'))
  commit()
  assert.throws(() => read(['.github/workflows/deploy.yml']), /возможен секрет в строке 2/)
})

test('cuts a long list to the twenty most changed files when asked to skip, and names the rest', t => {
  const { put, commit, read } = fixture(t)
  const names = Array.from({ length: 26 }, (_, i) => 'f' + String(i).padStart(2, '0') + '.js')
  for (const name of names) put(name, 'one\n')
  commit()
  // File N gets N+1 new lines, so the six smallest changes are the ones to leave out.
  names.forEach((name, i) => put(name, 'one\n' + 'line\n'.repeat(i + 1)))
  commit()
  const { sources, skipped } = read(names, { skip: true })
  assert.deepEqual(Object.keys(sources).sort(), names.slice(6))
  assert.deepEqual(skipped.map(item => item.path).sort(), names.slice(0, 6))
  assert.match(skipped[0].reason, /не вошёл в 20 файлов/)
  assert.throws(() => read(names), /26.*20/)
  assert.throws(() => read(Array.from({ length: 401 }, (_, i) => 'x' + i), { skip: true }), /401.*400/)
})
