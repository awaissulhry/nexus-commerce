#!/usr/bin/env node
/**
 * affected-tests — the unit test files of one factory package that a change can reach, by name, for vitest (factory-quick-check.yml).
 *
 * Why not `vitest --changed`: it draws the whole import graph once for EACH test file and holds all of them at the same time, however small the
 * change. With the web's 1,600 test files that took more than 8 GB and died before the first test (2026-12-24). Here the links of all files are
 * read once, as text, and walked once, backwards from the changed files: a few seconds and a few hundred MB.
 *
 * What links two files:
 *   an import      from, import(…), require(…), vi.mock(…), `import.meta.glob` (with its base), a package's own `exports` and `imports`. It
 *                  counts on and on: who imports a file that imports a changed one is reached. `import type` is gone when a test runs: no link
 *                  (the type check reads it).
 *   a read         any other path in quotes that is a file of the repository (`new URL('./view/Row.tsx', import.meta.url)`): the test that reads
 *                  a source as text. It counts for that file alone; for a script (.mjs) and in a test that starts programs it counts on.
 *   a folder       a TEST that names a folder (`new URL('..', import.meta.url)`, a template's fixed beginning, __dirname) looks at what is
 *                  in it: any change below that folder reaches it. A test that names the whole repository is linked to the paths it
 *                  names from there ('scripts/factory/check-x.mjs'); only one that names none is reached by every change.
 *                  (`vitest --changed` saw neither reads nor folders.)
 * A deleted file still counts for those who name it. When in doubt a test is taken in: a comment that names a file is a link too.
 *
 * What it does not see: a source (not a test) that looks at a folder by itself, and a path put together from pieces. The workflow's TRIGGERS
 * name the files that everything hangs on without an import (settings, lock file, Prisma); those make the run full before this is asked.
 *
 * When the change reaches more than CENTRAL of the package's test files, a file that much hangs on was changed: the run is FULL then, without
 * names, and its floor counts again.
 *
 * Writes <out>/scope ("affected" or "full") and <out>/files (one name per line, seen from --dir; empty when full or when none is reached).
 *
 * Run: node scripts/factory/affected-tests.mjs --base <commit> --dir apps/factory-web --out <folder> [--without pg,redis] [--root <folder>]
 *      --changed <file> in place of --base: the changed files, one per line.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The part of a package's test files from which a run is a full one. */
const CENTRAL = 0.6
/** Where the factory's tests can be reached from: their packages, what those are built from, and the scripts some tests start. */
const PLACES = /^(apps\/factory-(api|web)|packages\/(factory-db|factory-domain|db-kit|ui|shared|events)|scripts\/factory)\//
const CODE = /\.([cm]?[jt]sx?|css)$/
const TEST = /\.(test|spec)\.[cm]?[jt]sx?$/
const ENDINGS = ['', '.ts', '.tsx', '.mts', '.mjs', '.js', '.jsx', '.json', '.css', '/index.ts', '/index.tsx', '/index.mjs', '/index.js']

const options = {}
for (let at = 2; at < process.argv.length; at += 2) options[process.argv[at].replace(/^--/, '')] = process.argv[at + 1]
const { base, dir, out } = options
if (!(base || options.changed) || !dir || !out) {
  console.error('affected-tests: --base <commit> (or --changed <file>), --dir <package> and --out <folder> are needed')
  process.exit(2)
}
const ROOT = options.root ?? fileURLToPath(new URL('../..', import.meta.url))
const without = (options.without ?? '').split(',').filter(Boolean)

const git = (...args) => execFileSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n').filter(Boolean)
// Both names of a moved file: who still names the old one is reached too.
const changed = options.changed ? readFileSync(options.changed, 'utf8').split('\n').filter(Boolean) : git('diff', '--name-only', '--no-renames', `${base}...HEAD`)
const here = git('ls-files')
const known = new Set([...here, ...changed])
const folders = new Set()
for (const file of known) for (let folder = posix.dirname(file); folder !== '.' && !folders.has(folder); folder = posix.dirname(folder)) folders.add(folder)

// ---- What the packages give out by name --------------------------------------------------------------------------------------------

const packages = new Map() // '@nexus/ui' → { root, exports: [[pattern, target]] }
const own = new Map() // a package's folder → its `imports` ('#name' → targets)
/** A package that is used as built (dist/) hangs on its sources: dist/x.js is x.ts or src/x.ts. */
const sourcesOf = (path) => (/^(\.\/)?dist\//.test(path) ? ['./', './src/'].map((start) => path.replace(/^(\.\/)?dist\//, start).replace(/(\.d)?\.[cm]?[jt]s$/, '')) : [path])
const targetsOf = (value) => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(targetsOf) : [])
for (const file of here.filter((path) => /^(apps|packages)\/[^/]+\/package\.json$/.test(path) && PLACES.test(path))) {
  const text = JSON.parse(readFileSync(join(ROOT, file), 'utf8'))
  const root = posix.dirname(file)
  const given = typeof text.exports === 'object' && text.exports ? Object.entries(text.exports) : [['.', text.exports ?? 'src/index.ts']]
  packages.set(text.name, { root, exports: given.map(([name, value]) => [name, targetsOf(value).flatMap(sourcesOf)]).sort(([a], [b]) => b.length - a.length) })
  own.set(root, Object.entries(text.imports ?? {}).map(([name, value]) => [name, targetsOf(value)]))
}

const fileAt = (path) => {
  for (const ending of ENDINGS) if (known.has(path + ending)) return path + ending
  // `./x.js` in a source means x.ts.
  const bare = path.replace(/\.[cm]?jsx?$/, '')
  return bare === path ? null : (['.ts', '.tsx', '.mts'].map((ending) => bare + ending).find((name) => known.has(name)) ?? null)
}
function named(patterns, name) {
  for (const [pattern, targets] of patterns) {
    const star = pattern.indexOf('*')
    if (star === -1 ? pattern !== name : !(name.startsWith(pattern.slice(0, star)) && name.endsWith(pattern.slice(star + 1)))) continue
    const rest = star === -1 ? '' : name.slice(star, name.length - (pattern.length - star - 1))
    return targets.map((target) => target.replace('*', rest))
  }
  return []
}
/** The files a name in quotes stands for, seen from `file`. */
function resolved(file, name) {
  if (name.startsWith('.')) return [fileAt(posix.normalize(posix.join(posix.dirname(file), name)))]
  if (name.startsWith('#')) {
    const root = [...own.keys()].find((folder) => file.startsWith(`${folder}/`))
    return root ? named(own.get(root), name).map((target) => fileAt(posix.join(root, target))) : []
  }
  const [scope, short, ...rest] = name.split('/')
  const pack = packages.get(`${scope}/${short}`)
  return pack ? named(pack.exports, rest.length > 0 ? `./${rest.join('/')}` : '.').map((target) => fileAt(posix.join(pack.root, target))) : []
}
const patternOf = (glob) =>
  new RegExp(
    `^${glob
      .replace(/[.+^$()|[\]\\]/g, '\\$&')
      .replace(/\*\*\/|\*|\?|\{([^}]*)\}/g, (part, either) => (part === '**/' ? '(?:.*/)?' : part === '*' ? '[^/]*' : part === '?' ? '[^/]' : `(?:${either.split(',').join('|')})`))}$`,
  )

// ---- The links of every file ---------------------------------------------------------------------------------------------------------

const importers = new Map() // a file → who imports it (counts on and on)
const readers = new Map() // a file → who reads it (counts for that file alone)
const lookers = new Map() // a folder → the tests that look at it
const link = (map, to, from) => (map.has(to) ? map.get(to).add(from) : map.set(to, new Set([from])))

const NAME = /(['"`])((?:\.{1,2}(?=\/|\1)|@nexus\/|#)[^'"`\n]*)\1/g
const IMPORTS = /(?:\bfrom|\bimport|\brequire|\bimport\s*\(|\brequire\s*\(|\.\w*[mM]ock\w*\s*(?:<[^>]*>)?\(|\.importActual\s*(?:<[^>]*>)?\(|\bresolve\s*\(|@import|@import\s+url\()\s*$/
const GLOB = /import\.meta\.glob(?:<[^(]*>)?\(\s*(\[[^\]]*\]|'[^']*'|"[^"]*")\s*(?:,\s*\{([^}]*)\})?/g
const TYPES = /^(?:import|export)\s+type\s+(?:\{[^}]*\}|\*(?:\s+as\s+\w+)?|\w+)\s+from\s*(['"])[^'"\n]*\1/gm
const STARTS_PROGRAMS = /\b(spawn|spawnSync|execFile|execFileSync|execSync|fork)\b|new Worker\(/

let read = 0
for (const file of here) {
  if (!PLACES.test(file) || !CODE.test(file) || !existsSync(join(ROOT, file))) continue
  const text = readFileSync(join(ROOT, file), 'utf8').replace(TYPES, '')
  const test = TEST.test(file)
  const starts = test && STARTS_PROGRAMS.test(text)
  read += 1
  for (const found of text.matchAll(NAME)) {
    const name = found[2]
    const from = posix.dirname(file)
    const fixed = name.indexOf('${')
    if (fixed !== -1) {
      // A template: its beginning is fixed, the rest can be anything below.
      const folder = posix.normalize(posix.join(from, name.slice(0, fixed).replace(/[^/]*$/, '')))
      if (test && name.startsWith('.')) link(lookers, folder.replace(/\/$/, ''), file)
      continue
    }
    const imported = IMPORTS.test(text.slice(Math.max(0, found.index - 80), found.index))
    const imports = !test || starts || imported
    // `from '..'` is the folder's index; `new URL('..', …)` is the folder.
    const targets = resolved(file, name).filter((target) => target && target !== file && (imported || !/\/index\.[a-z]+$/.test(target) || /index(\.[a-z]+)?$/.test(name)))
    for (const target of targets) link(imports || /\.[cm]?js$/.test(target) ? importers : readers, target, file)
    if (test && targets.length === 0 && name.startsWith('.')) {
      const folder = posix.normalize(posix.join(from, name)).replace(/\/$/, '')
      if (folders.has(folder) || folder === '.') link(lookers, folder, file)
    }
  }
  if (test && lookers.get('.')?.has(file)) {
    let named = false
    for (const [, , path] of text.matchAll(/(['"`])((?:apps|packages|scripts|infra|\.github)\/[^'"`\n$]*)\1/g)) {
      const at = path.replace(/\/$/, '')
      if (known.has(at)) link(starts || /\.[cm]?js$/.test(at) ? importers : readers, at, file)
      else if (folders.has(at)) link(lookers, at, file)
      named ||= known.has(at) || folders.has(at)
    }
    if (named) lookers.get('.').delete(file)
  }
  if (test) {
    // join(__dirname, '..', '..', 'x'): the folder that the steps up lead to.
    for (const found of text.matchAll(/(?:__dirname|import\.meta\.dirname)((?:\s*,\s*['"]\.\.['"])*)/g)) link(lookers, posix.normalize(posix.join(posix.dirname(file), '../'.repeat(found[1].split('..').length - 1))).replace(/\/$/, ''), file)
  }
  for (const found of text.matchAll(GLOB)) {
    const start = posix.join(posix.dirname(file), /\bbase:\s*['"]([^'"]+)['"]/.exec(found[2] ?? '')?.[1] ?? '.')
    for (const [, , glob] of found[1].matchAll(/(['"])(.*?)\1/g)) {
      if (glob.startsWith('!')) continue
      const pattern = patternOf(posix.normalize(posix.join(start, glob)))
      for (const target of known) if (pattern.test(target)) link(importers, target, file)
    }
  }
}

// ---- Backwards from what changed -----------------------------------------------------------------------------------------------------

const reached = new Set(changed)
for (const file of reached) for (const from of importers.get(file) ?? []) reached.add(from)
for (const file of [...reached]) if (changed.includes(file)) for (const from of readers.get(file) ?? []) reached.add(from)
for (const file of changed) for (let folder = posix.dirname(file); ; folder = posix.dirname(folder)) {
  for (const from of lookers.get(folder) ?? []) reached.add(from)
  if (folder === '.') break
}

const isOurs = (file) => file.startsWith(`${dir}/src/`) && /\.vitest\.test\.ts$/.test(file) && !without.some((kind) => file.endsWith(`.${kind}.vitest.test.ts`))
const tests = here.filter(isOurs)
const names = tests.filter((file) => reached.has(file)).map((file) => file.slice(dir.length + 1)).sort()
const full = names.length > tests.length * CENTRAL
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'scope'), full ? 'full\n' : 'affected\n')
writeFileSync(join(out, 'files'), full ? '' : names.map((name) => `${name}\n`).join(''))
console.log(`affected-tests: ${dir}: ${names.length} of ${tests.length} test files are reached by ${changed.length} changed file(s) (${read} files read)${full ? `: more than ${CENTRAL * 100} %, so the run is full` : ''}`)
