import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  chmodSync, linkSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { sampleRepo } from '../examples/dashboard/demo.mjs'
import { snapshot } from '../src/git.mjs'

const source = 'src/orders.js'
const testFile = 'test/orders.test.js'
function fixture(t) {
  const repo = sampleRepo()
  t.after(() => rmSync(repo, { recursive: true, force: true }))
  const file = path => join(repo, path)
  const write = (path, data) => writeFileSync(file(path), data)
  const read = (paths, options) => snapshot({ repo, base: 'HEAD', worktree: true, paths, ...options })
  return { read, write, file, repo }
}

test('compares only selected files on disk with the base commit, ignores config, index and head',{skip:process.platform!=='linux'&&'the working copy is read on Linux only'},t=>{
  const { read, write, file, repo } = fixture(t)
  const expected = snapshot({repo, base:'HEAD~1', head:'HEAD', paths:[source, testFile]})
  const original = read([source, testFile], {base:'HEAD~1', head:'not-a-ref'})
  assert.equal(original.base, expected.base)
  assert.deepEqual(original.changes, expected.changes)
  assert.deepEqual(original.sources, expected.sources)
  assert.deepEqual(read([source]).changes, [])
  write('.git/config', '[broken\n')
  write('.git/index', 'broken')
  const paths = ['src/новый файл.js', testFile, source]
  write(source, 'first\r\nexport function canCancel(status) {\r\n  return false;\r\n}\r\n')
  write(paths[0], '')
  write('src/ignored', 'const password = "fixture"')
  rmSync(file(testFile))
  const files = readdirSync(repo,{recursive:true})
  const result = read(paths)
  assert.equal(result.worktree, true)
  assert.match(result.head, /^worktree-[a-f0-9]{64}$/)
  assert.deepEqual(result.paths, [source, paths[0], testFile])
  assert.deepEqual(result.changes, [
    {path:source,status:'M'}, {path:paths[0],status:'A'}, {path:testFile,status:'D'}
  ])
  assert.deepEqual(result.sources[source].edits, [[0,0,0,1], [1,1,2,1]])
  assert.equal(result.sources[source].current.includes('\r'), false)
  assert.equal(result.sources[testFile].current, null)
  assert.deepEqual(result.sources[paths[0]], {previous:null,current:'',edits:[]})
  assert.deepEqual(read(paths.toReversed()), result)
  assert.deepEqual(readdirSync(repo,{recursive:true}), files)
  assert.equal(readFileSync(file('.git/index'), 'utf8'), 'broken')
  write('src/ignored', 'unrelated')
  assert.equal(read(paths).head, result.head)
  write(paths[0], 'changed')
  assert.notEqual(read(paths).head, result.head)
  assert.deepEqual(read([testFile]).changes, [{path:testFile,status:'D'}])
})

test('preserves byte and executable-bit changes without inventing edits',{skip:process.platform!=='linux'&&'the working copy is read on Linux only'},t=>{
  const { read, write, file } = fixture(t)
  const before = read([source])
  write(source, before.sources[source].current.replaceAll('\n','\r\n'))
  const changed = read([source])
  assert.equal(changed.changes[0].status, 'M')
  assert.notEqual(changed.head, before.head)
  assert.deepEqual(changed.sources[source].edits, [])
  write(source, before.sources[source].current)
  chmodSync(file(source), 0o755)
  const executable = read([source])
  assert.equal(executable.changes[0].status, 'M')
  assert.notEqual(executable.head, before.head)
  assert.deepEqual(executable.sources, before.sources)
})

test('rejects links, alternate roots, nested repositories, special files and invalid input',{skip:process.platform!=='linux'&&'the working copy is read on Linux only'},t=>{
  const { read, write, file, repo } = fixture(t)
  symlinkSync('src', file('alias'))
  symlinkSync('src/orders.js', file('indirect'))
  symlinkSync('.', file('root'))
  linkSync(file(testFile),file('linked'))
  mkdirSync(file('inner'))
  write('inner/.git','gitdir: ../.git')
  write('inner/example','text')
  execFileSync('/usr/bin/mkfifo',[file('pipe')])
  for (const path of ['../anything', '.git/index', 'auth.php', 'absent', 'alias/orders.js',
    'indirect', 'inner/example', 'pipe', 'linked', testFile, 'src']) {
    assert.throws(() => read([path]), path)
  }
  for (const options of [{repo:join(repo,'.git')}, {repo:file('root')}, {worktree:'yes'}, {base:undefined}])
    assert.throws(() => read([source],options))
  for (const value of [Buffer.from([255]), 'a\0b', 'a\rb', 'const apiKey = "fixture"', 'x'.repeat(512*1024+1)]) {
    write('extra',value)
    assert.throws(() => read(['extra']))
  }
  write('extra','x'.repeat(512*1024))
  assert.equal(read(['extra']).sources.extra.current.length, 512*1024)
})

test('does not export deleted Git links or create scratch files in the checkout', t => {
  const { read, file, repo } = fixture(t)
  mkdirSync(file('old'))
  symlinkSync('../' + source, file('old/link'))
  const git = (...args) => execFileSync('/usr/bin/git', ['-c','core.hooksPath=/dev/null',
    '-c','user.name=Fixture','-c','user.email=test@example.invalid',...args], {
    cwd:repo, env:{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_ALLOW_PROTOCOL:''}
  })
  git('add','old/link')
  git('commit','-qm','Add link')
  rmSync(file('old'),{recursive:true,force:true})
  assert.throws(() => read(['old/link']), /Ссылки/)
  const original = process.env.TMPDIR
  try {
    process.env.TMPDIR = repo
    assert.throws(() => read([source]), /временный каталог/)
  } finally {
    if (original === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = original
  }
})
