import { isUtf8 } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  closeSync, constants, fstatSync, lstatSync, mkdtempSync, openSync, readFileSync,
  readSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { t } from './messages.mjs'

const maxBlob = 512 * 1024
const maxTree = 16 * 1024 * 1024
const maxPaths = 20
const maxListed = 400
const stat = path => lstatSync(path, { throwIfNoEntry: false })
const gitEnv = {
  LC_ALL: 'C', PATH: '/usr/bin:/bin', GIT_TERMINAL_PROMPT: '0',
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ATTR_NOSYSTEM: '1',
  GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '',
}

function metadata(path) {
  const file = stat(path)
  if (!file?.isFile() || file.size > 4096) throw Error(t('git.metadata'))
  return readFileSync(path, 'utf8').trimEnd()
}

// Trust the local object store, never the checkout, its Git config, hooks or attributes.
function repository(root) {
  const dot = join(root, '.git')
  const entry = stat(dot)
  let work = entry ? dot : root
  let common = work
  if (entry?.isFile()) {
    const link = /^gitdir: (.+)$/.exec(metadata(dot))
    if (!link) throw Error(t('git.worktreePointer'))
    work = realpathSync(resolve(root, link[1]))
    common = resolve(work, '../..')
    if (resolve(work, '..') !== join(common, 'worktrees') ||
        metadata(join(work, 'commondir')) !== '../..' ||
        realpathSync(resolve(work, metadata(join(work, 'gitdir')))) !== dot)
      throw Error(t('git.worktreeLink'))
  }
  const objects = join(common, 'objects')
  const refs = join(common, 'refs')
  const packed = join(common, 'packed-refs')
  const packFile = stat(packed)
  if (![common, objects, refs].every(path => stat(path)?.isDirectory()) ||
      (packFile && !packFile.isFile()) || stat(join(objects, 'pack'))?.isSymbolicLink() ||
      stat(join(objects, 'info'))?.isSymbolicLink() || stat(join(objects, 'info/alternates')))
    throw Error(t('git.localStore'))
  return { objects, refs, packed: packFile ? packed : null, head: metadata(join(work, 'HEAD')) }
}

function reader(dir, { objects, refs, packed, head }) {
  // A private bare Git directory prevents loading even [include] from the source config.
  writeFileSync(join(dir, 'HEAD'), head + '\n')
  symlinkSync(refs, join(dir, 'refs'))
  if (packed) symlinkSync(packed, join(dir, 'packed-refs'))
  return (args, maxBuffer = 1024, overflow) => {
    const result = spawnSync('/usr/bin/git', [
      '--git-dir=.', '--no-pager', '--no-replace-objects', '-c', 'core.bare=true',
      '-c', 'core.hooksPath=/dev/null', '-c', 'core.commitGraph=false', ...args,
    ], {
      cwd: dir, env: { ...gitEnv, GIT_OBJECT_DIRECTORY: objects },
      timeout: 5000, maxBuffer, stdio: ['ignore', 'pipe', 'pipe'],
    })
    const different = args[0] === 'diff' && args[1] === '--no-index' && result.status === 1
    if (overflow && result.error?.code === 'ENOBUFS') throw Error(overflow)
    if (result.error || (result.status !== 0 && !different) || result.stderr.length)
      throw Error(t('git.readError', { command: args[0] }))
    return result.stdout
  }
}

function revisions(dir, git, names) {
  for (const name of names) {
    if (typeof name !== 'string' || name.length > 256 || name.includes('..') ||
        !/^[\p{L}\p{N}_][\p{L}\p{N}_+./-]*(?:[~^]\d{0,5})*$/u.test(name))
      throw Error(t('git.revision'))
  }
  const commits = () => names.map(name => {
    const oid = git(['rev-parse', '--verify', '--end-of-options', name + '^{commit}']).toString().trim()
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(oid)) throw Error('Не найден коммит')
    return oid
  })
  try {
    return commits()
  } catch {
    // Retry with SHA-256 without parsing the source repository's configuration.
    writeFileSync(join(dir, 'config'), '[core]\nrepositoryFormatVersion=1\n[extensions]\nobjectFormat=sha256\n')
    try { return commits() } catch { throw Error(t('git.commits')) }
  }
}

// A per-file filter decision. The message is the reason and never quotes file content.
class Rejection extends Error {}

// Languages where an unquoted right-hand side is an expression, and other source kinds.
const codeFile = /\.(?:php|[cm]?[jt]s|[jt]sx|vue|py|rb|go|java|kt|cs|rs|[ch]|cc|[ch]pp|swift)$/i
const sourceFile = path => codeFile.test(path) || /\.(?:s?css|less|html?|sql|md)$/i.test(path)
const blockedName = /(?:^|[./_-])(?:dumps?|id_(?:rsa|dsa|ecdsa|ed25519))(?:[./_-]|$)|\.(?:pem|p12|pfx|jks|kdbx)$/i
const sensitiveName = /(?:^|[./_-])(?:auth|credentials?|secrets?|(?:api|private)?keys?|(?:access|refresh)?tokens?|passwords?)(?:[./_-]|$)/i
const sensitiveToken = /PRIVATE KEY-----|(?:AKIA|ASIA)[A-Z0-9]{16}|(?:gh[pousr]_|github_pat_|glpat-|sk-(?:live_|proj-)?|xox[baprs]-)[\w-]{20,}|:\/\/[^/\s:@]+:[^/\s@]+@|Bearer\s+[\w./+=-]{12,}/i
const secretKey = '(?:password|passwd|secret|api[_-]?key|secret[_-]?access[_-]?key|(?:access|refresh)?token|client[_-]?secret)["\']?\\s*(?:=>?|:)'
// Strict rule for short texts and non-source files: any quoted value or a bare word of 8+ characters.
const assignment = RegExp('(?:^|[^a-z0-9])' + secretKey + '\\s*(?:["\'][^"\'\\r\\n]+["\']|[\\w+/.-]{8,}=*[ \\t]*(?:$|[,;]))', 'im')
// Source files: the same shapes with the value captured. A bare value must be on the line of its key.
const sourcePair = RegExp('(?<![a-z0-9])' + secretKey + '(?:\\s*["\']([^"\'\\r\\n]+)["\']|[ \\t]*([\\w+/.-]{8,}=*)[ \\t]*(?:$|[,;]))', 'gim')
// Not literals: env lookups, interpolation, placeholders and masks.
const placeholder = /^(?:process\.env\.\w+|env\(.*\)|\$\{[^}]*\}|\$\([^)]*\)|\{\{.*\}\}|<[^>]*>|%[^%]+%|your[-_].*|(.)\1+)$/i
// Names without digits: snake_case, dotted keys, namespaced classes, lowerCamelCase.
const plainName = /^(?:[A-Za-z]+(?:(?:[._]|\\+)[A-Za-z]+)+|[a-z]+(?:[A-Z][a-z]+)+)$/
// Keywords and rule words (null, undefined, hashed, required…) pass by length: no digit and under 12 characters.
const credentialLike = value => !/[\s|]/.test(value) && !placeholder.test(value) && !plainName.test(value) &&
  (value.length >= 12 || (value.length >= 8 && /\p{L}/u.test(value) && /\d/.test(value)))

// Hidden paths are refused unless they are known tool, agent or CI configuration that teams keep in Git.
// Their content is still scanned. Machine-local and secret-bearing places stay refused.
const openHidden = /^\.(?:claude|codex|cursor|agents|github|gitlab|husky|devcontainer|storybook)$/
const openDotfile = /^\.(?:mcp\.json|gitlab-ci\.yml|gitignore|gitattributes|dockerignore|editorconfig|nvmrc|node-version|browserslistrc|babelrc|(?:eslint|prettier|stylelint)rc(?:\.[a-z]+)?|php-cs-fixer(?:\.dist)?\.php)$/
function hiddenIssue(parts) {
  const dots = parts.map((part, i) => part.startsWith('.') ? i : -1).filter(i => i >= 0)
  if (!dots.length) return
  for (const i of dots) {
    const last = i === parts.length - 1
    if (!(last ? openDotfile.test(parts[i]) : openHidden.test(parts[i]))) return t('git.hiddenPath')
  }
  if (parts.some(part => /^local$|\.local\.|\.env$|^\.env/i.test(part)))
    return t('git.hiddenLocal')
}

// Returns the rule that forbids showing this path, or undefined.
export function pathIssue(path) {
  if (typeof path !== 'string') return t('git.pathType')
  if (path.length > 1024 || !path.isWellFormed() || /[\p{Cc}\p{Cf}\\:*?]/u.test(path))
    return t('git.pathChars')
  const parts = path.split('/')
  if (parts.some(part => !part || part.length > 255)) return t('git.pathSegments')
  const hidden = hiddenIssue(parts)
  if (hidden) return hidden
  if (blockedName.test(path) || sensitiveToken.test(path)) return t('git.nameBlocked')
  if (!sourceFile(path) && sensitiveName.test(path))
    return t('git.nameSensitive')
}

const safePath = path => !pathIssue(path)
// Never echo a path that is itself malformed or looks like a token.
const shown = path => typeof path !== 'string' ? t('git.notString') : sensitiveToken.test(path) ? t('git.pathHidden')
  : path.replace(/[\p{Cc}\p{Cf}]/gu, '?').slice(0, 200)
const describe = entry => t('git.fileRejected', entry)

function tree(git, commit) {
  const bytes = git(['ls-tree', '-rz', '--full-tree', commit], maxTree, t('git.treeTooLarge'))
  const files = new Map()
  for (let i = 0; i < bytes.length;) {
    const end = bytes.indexOf(0, i)
    if (end < 0) throw Error(t('git.indexIncomplete'))
    const record = bytes.subarray(i, end)
    i = end + 1
    if (!isUtf8(record)) continue
    const [, mode, oid, path] = /^(\d+) (?:blob|commit) ([a-f0-9]+)\t(.+)$/s.exec(record.toString()) ?? []
    if (!safePath(path)) continue
    if (files.has(path)) throw Error(t('git.duplicatePath'))
    files.set(path, { mode, oid, regular: mode === '100644' || mode === '100755' })
  }
  return files
}

// Short texts from the operator or the model: scenario fields, task, questions, reports.
export function checkSecrets(value) {
  if (sensitiveToken.test(value) || assignment.test(value)) throw Error(t('git.possibleSecret'))
}

// File text. `lenient` is the operator's override: it skips only the assignment heuristic.
function secretIssue(text, path, lenient, version) {
  const found = (key, index) => t(key, { line: text.slice(0, index).split('\n').length, version })
  const token = sensitiveToken.exec(text)
  if (token) return found('git.secretKnown', token.index)
  if (lenient) return
  if (!sourceFile(path)) {
    const match = assignment.exec(text)
    return match && found('git.secretLike', match.index + match[0].search(/[a-z]/i))
  }
  const code = codeFile.test(path)
  for (const match of text.matchAll(sourcePair)) {
    const [, quoted, bare] = match
    if (credentialLike(quoted ?? bare) && !(code && bare && /^[a-z_.]+$/i.test(bare))) return found('git.secretLike', match.index)
  }
}

function blob(git, entry) {
  if (!entry) return null
  const size = Number(git(['cat-file', '-s', entry.oid]))
  if (size > maxBlob) throw new Rejection(tooLarge(size))
  const bytes = git(['cat-file', 'blob', entry.oid], maxBlob)
  if (bytes.length !== size) throw Error(t('git.objectIncomplete'))
  return bytes
}

const tooLarge = size => t('git.tooLarge', { size: Math.ceil(size / 1024) })

function decode(bytes, path, lenient, version = '') {
  if (bytes === null) return null
  if (!isUtf8(bytes)) throw new Rejection(t('git.notText', { version }))
  const value = bytes.toString().replaceAll('\r\n', '\n')
  if (/[\x00-\x08\x0B-\x1F\x7F-\x9F]/.test(value))
    throw new Rejection(t('git.controlChars', { version }))
  const issue = secretIssue(value, path, lenient, version)
  if (issue) throw new Rejection(issue)
  return value
}
const earlier = () => t('git.earlier')

function hunks(git, before, after, dir) {
  const options = ['--no-ext-diff', '--no-textconv', '--text', '--no-color', '--ignore-cr-at-eol', '-U0']
  if (dir) {
    writeFileSync(join(dir, 'before'), before, { mode: 0o600 })
    writeFileSync(join(dir, 'after'), after, { mode: 0o600 })
  }
  const patch = git(dir ? ['diff', '--no-index', ...options, '--', 'before', 'after']
    : ['diff', ...options, before.oid, after.oid, '--'], maxTree).toString()
  const edits = []
  for (const match of patch.matchAll(/(?:^|\n)@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/g)) {
    const removed = Number(match[2] ?? 1), added = Number(match[4] ?? 1)
    edits.push([Number(match[1]) - (removed ? 1 : 0), removed, Number(match[3]) - (added ? 1 : 0), added])
  }
  return edits
}

// Linux: pin each directory as we descend. Never resolve checkout-controlled symlinks.
function workingFile(root, path, tree) {
  // The descent below pins directories through /proc/self/fd, which only Linux has. The container is Linux everywhere.
  if (process.platform !== 'linux') throw Error(t('git.worktreeLinux'))
  const parts = path.split('/')
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  let fd = openSync(root, flags | constants.O_DIRECTORY)
  try {
    const device = fstatSync(fd).dev
    const entry = name => '/proc/self/fd/' + fd + '/' + name
    if (!stat(entry('.git'))) throw Error(t('git.worktreeAccess'))
    for (const [i, part] of parts.entries()) {
      if (tree.get(parts.slice(0, i + 1).join('/'))?.regular === false)
        throw Error(t('git.linksForbidden'))
      const last = i === parts.length - 1
      const file = entry(part)
      let info
      try { info = lstatSync(file) } catch (error) {
        if (error.code === 'ENOENT') return null
        throw Error(t('git.pathCheck'))
      }
      if (info.dev !== device || (last ? !info.isFile() || info.nlink !== 1 : !info.isDirectory()))
        throw Error(t('git.plainFileInside'))
      const next = openSync(file, last ? flags : flags | constants.O_DIRECTORY)
      closeSync(fd)
      fd = next
      const actual = fstatSync(fd)
      if (actual.dev !== info.dev || actual.ino !== info.ino || actual.ctimeMs !== info.ctimeMs)
        throw Error(t('git.pathChanged'))
      if (!last && (stat(entry('.git')) || (stat(entry('HEAD')) && stat(entry('objects')) && stat(entry('refs')))))
        throw Error(t('git.nested'))
    }
    const info = fstatSync(fd)
    if (!info.isFile() || info.nlink !== 1) throw Error(t('git.plainFile'))
    if (info.size > maxBlob) throw new Rejection(tooLarge(info.size))
    const bytes = Buffer.alloc(info.size + 1)
    let size = 0
    while (size < bytes.length) {
      const count = readSync(fd, bytes, size, bytes.length - size)
      if (!count) break
      size += count
    }
    if (size !== info.size || info.ctimeMs !== fstatSync(fd).ctimeMs)
      throw Error(t('git.fileChanged'))
    return { bytes: bytes.subarray(0, size), mode: info.mode & 0o100 ? '100755' : '100644' }
  } finally {
    closeSync(fd)
  }
}

function workingSnapshot(root, dir, git, base, old, paths, collect) {
  const hash = createHash('sha256')
  const changes = []
  const index = new Set([...old.keys()].filter(path => old.get(path).regular))
  const sources = Object.fromEntries(collect([...paths].sort(), (path, lenient) => {
    const a = old.get(path)
    if (a && !a.regular) throw Error(t('git.linksForbidden'))
    const b = workingFile(root, path, old)
    if (!a && !b) throw new Rejection(t('git.absentBoth'))
    const bytes = blob(git, a)
    const previous = decode(bytes, path, lenient, b && bytes?.equals(b.bytes) ? '' : earlier())
    const current = b ? decode(b.bytes, path, lenient) : null
    const edits = a && b && previous !== current ? hunks(git, previous, current, dir) : []
    index.add(path)
    if (!a || !b || a.mode !== b.mode || !bytes.equals(b.bytes))
      changes.push({ path, status: !a ? 'A' : !b ? 'D' : 'M' })
    hash.update(JSON.stringify([path, b?.mode, b?.bytes.length]))
    if (b) hash.update(b.bytes)
    return { previous, current, edits }
  }))
  return { base, head: 'worktree-' + hash.digest('hex'), worktree: true, paths: [...index].sort(), sources, changes }
}

// `allowSecretLike` and `skip` belong to the operator and the calling command, never to a scenario or a tool argument.
// With `skip` a file rejected by a filter is left out and listed in `skipped` instead of stopping the snapshot.
export function snapshot({ repo, base, head, paths, worktree = false, allowSecretLike = [], skip = false }) {
  if (typeof repo !== 'string' || !repo || /^(?:\/\/|[^/]*:)|[\0\r\n]/.test(repo))
    throw Error(t('git.repoPath'))
  // Without a list the files changed between the two commits are taken. Only a command that may skip files can ask for
  // that, and only for commits: files on disk are read one by one, each named by the caller.
  const every = paths === undefined && skip
  if (every && worktree) throw Error(t('git.worktreePaths'))
  if (!every && (!Array.isArray(paths) || !paths.length)) throw Error(t('git.noPaths'))
  // With `skip` a longer list is cut to the most changed files further down. That needs two commits to compare.
  const limit = skip && !worktree ? maxListed : maxPaths
  if (!every && paths.length > limit) throw Error(t('git.tooManyFiles', { count: paths.length, limit }))
  if (!Array.isArray(allowSecretLike) || typeof skip !== 'boolean') throw Error(t('git.filterOptions'))
  if (typeof worktree !== 'boolean') throw Error(t('git.worktreeMode'))
  const skipped = [], seen = new Set()
  const guard = (path, read) => {
    try { return read() } catch (error) {
      if (!(error instanceof Rejection)) throw error
      const entry = { path: shown(path), reason: error.message }
      if (!skip) throw Error(describe(entry))
      skipped.push(entry)
    }
  }
  const collect = (list, read) => {
    const sources = []
    for (const path of list) {
      const source = guard(path, () => read(path, allowSecretLike.includes(path)))
      if (source) sources.push([path, source])
    }
    if (!sources.length) throw Error([t('git.nothingToShow'),
      ...skipped.slice(0, 10).map(describe), ...skipped.length > 10 ? [t('git.andMore', { count: skipped.length - 10 })] : []].join('\n'))
    return sources
  }
  const select = list => collect(list, path => {
    const issue = pathIssue(path)
    if (issue) throw new Rejection(issue)
    const key = path.normalize().toLowerCase()
    if (seen.has(key)) throw new Rejection(t('git.duplicate'))
    return seen.add(key)
  }).map(([path]) => path)
  let chosen = every ? [] : select(paths)
  let store, root
  try {
    root = realpathSync(repo)
    if (worktree && (root !== resolve(repo) || !stat(join(root, '.git'))))
      throw Error(t('git.worktreeRoot'))
    store = repository(root)
  } catch (error) {
    if (error.code) throw Error(t('git.noAccess'))
    throw error
  }
  const scratch = worktree ? realpathSync(tmpdir()) : tmpdir()
  if (worktree && (scratch === root || scratch.startsWith(root + '/')))
    throw Error(t('git.tempOutside'))
  const dir = mkdtempSync(join(scratch, 'dash-review-git-'))
  try {
    const git = reader(dir, store)
    const [from, to] = revisions(dir, git, worktree ? [base] : [base, head])
    const old = tree(git, from)
    if (worktree) return { ...workingSnapshot(root, dir, git, from, old, chosen, collect), ...skip && { skipped } }
    const current = tree(git, to)
    const index = [...new Set([...current.keys(), ...old.keys()])]
      .filter(path => old.get(path)?.regular !== false && current.get(path)?.regular !== false).sort()
    const changes = []
    for (const path of index) {
      const a = old.get(path), b = current.get(path)
      if (a?.oid !== b?.oid || a?.mode !== b?.mode)
        changes.push({ path, status: !a ? 'A' : !b ? 'D' : 'M' })
    }
    if (every) {
      if (changes.length > maxListed) throw Error(t('git.tooManyChanged', { count: changes.length, limit: maxListed }))
      // Hidden paths, links and submodules never enter the index above. They changed too: name them instead of
      // dropping them silently.
      const listed = new Set(changes.map(change => change.path))
      const names = git(['diff', '--name-only', '-z', '--no-renames', from, to], 4 * 1024 * 1024).toString()
        .split('\0').filter(path => path && !listed.has(path))
      for (const path of names.slice(0, 30)) skipped.push({ path: shown(path), reason: pathIssue(path) ?? t('git.absent') })
      if (names.length > 30) skipped.push({ path: '…', reason: t('git.andMore', { count: names.length - 30 }) })
      if (!changes.length && !names.length) throw Error(t('git.noChanges'))
      chosen = select(changes.map(change => change.path))
    }
    let shownPaths = chosen
    if (chosen.length > maxPaths) {
      // Keep the files with the most changed lines; the rest are named, not dropped silently.
      const size = new Map()
      try {
        const stat = git(['diff', '--numstat', '-z', '--no-renames', from, to], 4 * 1024 * 1024).toString()
        for (const record of stat.split('\0')) {
          const [added, removed, path] = record.split('\t')
          if (path) size.set(path, (Number(added) || 0) + (Number(removed) || 0))
        }
      } catch { /* an unreadable diff keeps the given order */ }
      const ranked = chosen.map((path, order) => ({ path, order, lines: size.get(path) ?? 0 }))
        .sort((a, b) => b.lines - a.lines || a.order - b.order)
      const keep = new Set(ranked.slice(0, maxPaths).map(item => item.path))
      shownPaths = chosen.filter(path => keep.has(path))
      for (const { path } of ranked.slice(maxPaths))
        skipped.push({ path: shown(path), reason: t('git.notInTop', { limit: maxPaths }) })
    }
    const sources = Object.fromEntries(collect(shownPaths, (path, lenient) => {
      if (!index.includes(path))
        throw new Rejection(t('git.absent'))
      const a = old.get(path), b = current.get(path)
      const previous = decode(blob(git, a), path, lenient, a?.oid === b?.oid ? '' : earlier())
      const currentText = a?.oid === b?.oid ? previous : decode(blob(git, b), path, lenient)
      const edits = a && b && previous !== currentText ? hunks(git, a, b) : []
      return { previous, current: currentText, edits }
    }))
    return { base: from, head: to, paths: index, sources, changes, ...skip && { skipped } }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
