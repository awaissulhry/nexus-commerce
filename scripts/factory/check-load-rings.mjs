#!/usr/bin/env node
/**
 * check-load-rings — RULE: a file reads nothing while it loads that may not be there yet.
 *
 * Files that import each other in a ring load in an order that depends on which of them is asked for first. A name of one that another reads
 * WHILE IT LOADS (`const ROWS = [NAME]` at the top of a file) is then there or not by luck: from one side it works, from the other the list
 * holds nothing (the tests) or the program does not start (Node). Neither the types nor a test that begins at another file can see it.
 *
 * Every ring of apps/factory-api/src and packages/factory-domain/src is loaded here in thought, once from each of its files (the first file of
 * a ring that is reached decides the order of the whole ring). A name that is read too early is a fault when it is so from any file but the
 * one that holds it: a list of parts (the kinds, the importers) reads its parts while it loads, and nothing starts at a part. A file outside
 * the ring that comes into it at such a part does start there, and is a fault too.
 *
 * What counts as reading while loading: the top of a file; an argument, a list and an object there; what a class extends and its static
 * fields; the body of a function of the same file that is called there; the function given to a call there (`rows.map((row) => NAMES[row])`).
 * A function that is only named is safe: it is there before anything runs. A function of the ring that is CALLED there counts.
 * `import type` does not count, `import { type X }` does: the project keeps it as an import (verbatimModuleSyntax).
 *
 * To repair: read the name where it is used (inside the function), or give it a small file of its own that imports nothing of the ring.
 *
 * Run: node scripts/factory/check-load-rings.mjs [root]; with --rings it also lists each ring's size. Exit 1 on any violation, as file:line.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const args = process.argv.slice(2)
const ROOT = args.find((arg) => !arg.startsWith('--')) ?? fileURLToPath(new URL('../..', import.meta.url))
const PLACES = ['apps/factory-api/src', 'packages/factory-domain/src']
const SKIP_DIRS = new Set(['node_modules', 'generated'])
const TEST = /\.(test|spec)\.[cm]?ts$/
/** The calls that run the function they are given at once. */
const RUNS_NOW = new Set(['map', 'flatMap', 'filter', 'forEach', 'reduce', 'reduceRight', 'some', 'every', 'find', 'findIndex', 'findLast', 'sort', 'toSorted', 'from', 'replace', 'replaceAll'])

const shown = (path) => relative(ROOT, path).split(sep).join('/')
const files = (dir) =>
  !existsSync(dir)
    ? []
    : readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : files(path)
        return entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts') && !TEST.test(entry.name) ? [path] : []
      })

const all = PLACES.flatMap((place) => files(join(ROOT, place)))
const known = new Set(all)
const target = (from, text) => {
  if (!text.startsWith('.')) return null
  const base = resolve(dirname(from), text)
  return [base, base.replace(/\.js$/, '.ts'), `${base}.ts`, join(base, 'index.ts')].find((path) => known.has(path)) ?? null
}

// ---- 1. What each file imports, in its own order --------------------------------------------------------------------------------

const texts = new Map(all.map((path) => [path, readFileSync(path, 'utf8')]))
const parsed = new Map()
const parse = (path) => {
  if (!parsed.has(path)) parsed.set(path, ts.createSourceFile(path, texts.get(path), ts.ScriptTarget.Latest, true))
  return parsed.get(path)
}
/** The file down to its last import: all that the first two steps need. */
const headOf = (path) => {
  const text = texts.get(path)
  let end = 0
  for (const found of text.matchAll(/(?:\bfrom|^import)\s*['"]\.[^'"\n]*['"]/gm)) end = found.index + found[0].length
  return ts.createSourceFile(path, text.slice(0, end), ts.ScriptTarget.Latest, false)
}
const importsOf = new Map()
for (const path of all) {
  const edges = new Set()
  for (const statement of headOf(path).statements) {
    const loads = (ts.isImportDeclaration(statement) && !statement.importClause?.isTypeOnly) || (ts.isExportDeclaration(statement) && !statement.isTypeOnly && statement.moduleSpecifier)
    const to = loads ? target(path, statement.moduleSpecifier.text) : null
    if (to) edges.add(to)
  }
  importsOf.set(path, [...edges])
}

// ---- 2. The rings (Tarjan's strongly connected parts, without recursion) --------------------------------------------------------

const ringOf = new Map()
const rings = []
{
  const index = new Map()
  const low = new Map()
  const open = new Set()
  const stack = []
  const enter = (path, work) => {
    index.set(path, index.size)
    low.set(path, index.get(path))
    stack.push(path)
    open.add(path)
    work.push({ path, next: 0 })
  }
  for (const start of all) {
    if (index.has(start)) continue
    const work = []
    enter(start, work)
    while (work.length > 0) {
      const at = work.at(-1)
      const to = importsOf.get(at.path)[at.next++]
      if (to !== undefined) {
        if (!index.has(to)) enter(to, work)
        else if (open.has(to)) low.set(at.path, Math.min(low.get(at.path), index.get(to)))
        continue
      }
      work.pop()
      if (work.length > 0) low.set(work.at(-1).path, Math.min(low.get(work.at(-1).path), low.get(at.path)))
      if (low.get(at.path) !== index.get(at.path)) continue
      const members = stack.splice(stack.indexOf(at.path))
      for (const member of members) open.delete(member)
      if (members.length < 2) continue
      for (const member of members) ringOf.set(member, rings.length)
      rings.push(members)
    }
  }
}

// ---- 3. The names of its own ring that a file reads while it loads --------------------------------------------------------------

/** What a file of a ring gives out: name → { kind } of its own, or { from, name } of another file; and the files it passes on whole. */
const given = new Map()
/** What it takes in: the name it uses → { from, name }; `name` null for a whole file (`import * as x`). */
const taken = new Map()
for (const path of rings.flat()) {
  const gives = new Map()
  const whole = []
  const takes = new Map()
  const own = new Map()
  for (const statement of parse(path).statements) {
    if (ts.isImportDeclaration(statement)) {
      const from = statement.importClause && !statement.importClause.isTypeOnly ? target(path, statement.moduleSpecifier.text) : null
      if (!from) continue
      const { name, namedBindings } = statement.importClause
      if (name) takes.set(name.text, { from, name: 'default' })
      if (namedBindings && ts.isNamespaceImport(namedBindings)) takes.set(namedBindings.name.text, { from, name: null })
      if (namedBindings && ts.isNamedImports(namedBindings)) for (const part of namedBindings.elements) if (!part.isTypeOnly) takes.set(part.name.text, { from, name: (part.propertyName ?? part.name).text })
    } else if (ts.isFunctionDeclaration(statement) && statement.name) own.set(statement.name.text, 'function')
    else if (ts.isClassDeclaration(statement) && statement.name) own.set(statement.name.text, 'value')
    else if (ts.isEnumDeclaration(statement)) own.set(statement.name.text, 'value')
    else if (ts.isVariableStatement(statement)) for (const part of statement.declarationList.declarations) for (const name of namesIn(part.name)) own.set(name, 'value')
  }
  for (const statement of parse(path).statements) {
    const marked = ts.canHaveModifiers(statement) ? (ts.getModifiers(statement) ?? []).map((modifier) => modifier.kind) : []
    if (ts.isExportAssignment(statement)) gives.set('default', { kind: 'value' })
    else if (ts.isExportDeclaration(statement) && !statement.isTypeOnly) {
      const from = statement.moduleSpecifier ? target(path, statement.moduleSpecifier.text) : null
      if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        for (const part of statement.exportClause.elements) {
          const name = (part.propertyName ?? part.name).text
          if (statement.moduleSpecifier) from && gives.set(part.name.text, { from, name })
          else gives.set(part.name.text, takes.get(name) ?? { kind: own.get(name) ?? 'value' })
        }
      } else if (from && !statement.exportClause) whole.push(from)
    } else if (marked.includes(ts.SyntaxKind.ExportKeyword)) {
      if (marked.includes(ts.SyntaxKind.DefaultKeyword)) gives.set('default', { kind: ts.isFunctionDeclaration(statement) ? 'function' : 'value' })
      else if (ts.isVariableStatement(statement)) for (const part of statement.declarationList.declarations) for (const name of namesIn(part.name)) gives.set(name, { kind: 'value' })
      else if (statement.name && own.has(statement.name.text)) gives.set(statement.name.text, { kind: own.get(statement.name.text) })
    }
  }
  given.set(path, { gives, whole })
  taken.set(path, takes)
}

function namesIn(binding) {
  if (ts.isIdentifier(binding)) return [binding.text]
  return binding.elements.flatMap((element) => (ts.isOmittedExpression(element) ? [] : namesIn(element.name)))
}

/** The file that holds a name in the end, and whether it is a function; null: nothing of a ring, or only a type. */
function holderOf(from, name, seen = new Set()) {
  if (name === null) return { path: from, kind: 'value' }
  const file = given.get(from)
  if (!file || seen.has(`${from} ${name}`)) return null
  seen.add(`${from} ${name}`)
  const gives = file.gives.get(name)
  if (gives) return gives.from ? holderOf(gives.from, gives.name, seen) : { path: from, kind: gives.kind }
  for (const other of file.whole) {
    const found = holderOf(other, name, seen)
    if (found) return found
  }
  return null
}

const reads = []
for (const path of rings.flat()) {
  const source = parse(path)
  const takes = taken.get(path)
  const own = new Map() // the functions of this file, by name: called while it loads, their bodies are read too
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name && statement.body) own.set(statement.name.text, statement)
    if (ts.isVariableStatement(statement)) for (const part of statement.declarationList.declarations) if (ts.isIdentifier(part.name) && part.initializer && (ts.isArrowFunction(part.initializer) || ts.isFunctionExpression(part.initializer))) own.set(part.name.text, part.initializer)
  }
  const walked = new Set()
  const inside = (fn, hidden) => {
    if (walked.has(fn)) return
    walked.add(fn)
    const names = new Set([...hidden, ...fn.parameters.flatMap((parameter) => namesIn(parameter.name))])
    fn.parameters.forEach((parameter) => parameter.initializer && walk(parameter.initializer, names))
    walk(fn.body, names)
  }
  const walk = (node, hidden) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return
    if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return
    if (ts.isHeritageClause(node) && node.token === ts.SyntaxKind.ImplementsKeyword) return
    if (ts.isPropertyDeclaration(node) && !(ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.StaticKeyword)) return
    if (ts.isFunctionLike(node)) return
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      let called = node.expression
      while (ts.isParenthesizedExpression(called)) called = called.expression
      if (ts.isArrowFunction(called) || ts.isFunctionExpression(called)) inside(called, hidden)
      if (ts.isIdentifier(called) && !hidden.has(called.text) && own.has(called.text)) inside(own.get(called.text), new Set())
      // `rows.map((row) => …)` runs its function now; `defineRoutes(name, (app) => …)` keeps it for later: only a list's own calls count.
      if (ts.isPropertyAccessExpression(called) && RUNS_NOW.has(called.name.text)) for (const argument of node.arguments ?? []) if (ts.isArrowFunction(argument) || ts.isFunctionExpression(argument)) inside(argument, hidden)
    }
    if (ts.isIdentifier(node) && takes.has(node.text) && !hidden.has(node.text) && isRead(node)) {
      const { from, name } = takes.get(node.text)
      const holder = holderOf(from, name)
      const called = ts.isCallExpression(node.parent) && node.parent.expression === node
      if (holder && ringOf.get(holder.path) === ringOf.get(path) && (holder.kind === 'value' || called)) reads.push({ path, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, name: node.text, holder: holder.path })
    }
    if (ts.isBlock(node)) {
      const here = node.statements.flatMap((statement) => (ts.isVariableStatement(statement) ? statement.declarationList.declarations.flatMap((part) => namesIn(part.name)) : []))
      if (here.length > 0) hidden = new Set([...hidden, ...here])
    }
    ts.forEachChild(node, (child) => walk(child, hidden))
  }
  source.statements.forEach((statement) => walk(statement, new Set()))
}

/** An identifier that is a value here: not the name of a member, a property or a declaration. */
function isRead(node) {
  const { parent } = node
  if (ts.isPropertyAccessExpression(parent)) return parent.expression === node
  if ((ts.isPropertyAssignment(parent) || ts.isVariableDeclaration(parent) || ts.isBindingElement(parent) || ts.isPropertyDeclaration(parent) || ts.isEnumMember(parent)) && parent.name === node) return false
  return true
}

// ---- 4. Each ring loaded from each of its files --------------------------------------------------------------------------------

/** The place of every file of the ring in the order they run when `first` is asked for: depth first, a file after what it imports. */
function orderFrom(first, ring) {
  const place = new Map()
  const seen = new Set([first])
  const work = [{ path: first, next: 0 }]
  while (work.length > 0) {
    const at = work.at(-1)
    const to = importsOf.get(at.path)[at.next++]
    if (to === undefined) {
      place.set(at.path, place.size)
      work.pop()
    } else if (ringOf.get(to) === ring && !seen.has(to)) {
      seen.add(to)
      work.push({ path: to, next: 0 })
    }
  }
  return place
}

/** For each file outside the ring that reaches it: the file of the ring where it comes in. */
function doorsOf(ring) {
  const importers = new Map()
  for (const [path, list] of importsOf) for (const to of list) importers.set(to, [...(importers.get(to) ?? []), path])
  const reaches = new Set(rings[ring])
  for (const path of reaches) for (const from of importers.get(path) ?? []) reaches.add(from)
  const doors = new Map()
  for (const start of reaches) {
    if (ringOf.get(start) === ring) continue
    const seen = new Set([start])
    const work = [{ path: start, next: 0 }]
    while (work.length > 0 && !doors.has(start)) {
      const at = work.at(-1)
      const to = importsOf.get(at.path)[at.next++]
      if (to === undefined) work.pop()
      else if (ringOf.get(to) === ring) doors.set(start, to)
      else if (reaches.has(to) && !seen.has(to)) {
        seen.add(to)
        work.push({ path: to, next: 0 })
      }
    }
  }
  return doors
}

for (const read of reads) read.early = []
rings.forEach((members, ring) => {
  const here = reads.filter((read) => ringOf.get(read.path) === ring && read.holder !== read.path)
  if (here.length === 0) return
  const early = new Map() // the first file → what is read too early from there
  for (const first of members) {
    const place = orderFrom(first, ring)
    early.set(first, here.filter((read) => place.get(read.holder) > place.get(read.path)))
    for (const read of early.get(first)) if (first !== read.holder) read.early.push(first)
  }
  for (const [start, door] of doorsOf(ring)) for (const read of early.get(door)) if (door === read.holder) read.early.push(start)
})

const violations = [...new Set(reads.filter((read) => read.early.length > 0).map((read) => `${shown(read.path)}:${read.line}  reads ${read.name} while it loads; it is not there yet when ${shown(read.early.sort()[0])} is loaded first${read.early.length > 1 ? ` (or ${read.early.length - 1} other file(s))` : ''}. It stands in ${shown(read.holder)}`))].sort()

if (args.includes('--rings')) for (const members of [...rings].sort((a, b) => b.length - a.length)) console.log(`${String(members.length).padStart(5)}  ${members.map(shown).sort().slice(0, 4).join('  ')}${members.length > 4 ? '  …' : ''}`)
if (violations.length > 0) {
  console.error(`check-load-rings: ${violations.length} name(s) are read while a file loads and may not be there yet (read them where they are used, or give them a file that imports nothing of the ring):\n  ${violations.join('\n  ')}`)
  process.exit(1)
}
console.log(`check-load-rings: ok (${all.length} files, ${rings.length} ring(s) of imports, the largest of ${Math.max(0, ...rings.map((members) => members.length))}; ${reads.length} name(s) read while loading, each from a file that is there in time)`)
