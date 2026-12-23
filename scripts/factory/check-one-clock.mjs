#!/usr/bin/env node
/**
 * check-one-clock — RULE: a time says whose clock it is on, and only one place decides it.
 *
 * The web (apps/factory-web/src; tests, made-up data and the design labs aside), no exceptions but the files ALLOW names:
 *   1. No zone is typed into a file ('Europe/Rome' …). A time is shown and typed on the page's clock (`pageTimeZone()`, the default of
 *      every writer in lib/i18n/format), a day that is offered or sent is the server's (`SERVER_DAY_ZONE`); both live in lib/i18n/clock.ts.
 *   2. Nothing reads the clock of the reader's own computer: no `Intl.DateTimeFormat`, `toLocaleDateString` or `toLocaleTimeString`
 *      without a `timeZone`, no `getFullYear`, `getDate`, `getHours` … `getTimezoneOffset`, `toDateString`; no time written in words and read
 *      back (`new Date(at.toLocaleString(…))`: it is read on that clock); and the design system's `DateTimeField` (it types on that
 *      clock) comes from lib/i18n/ds-parts, never from `@nexus/ui`. A date picker's own day: lib/i18n/picker-day.
 *
 *   3. A time the SERVER draws and the browser keeps (an element with `suppressHydrationWarning`, a PrintView's `printedAt`) is written with
 *      `usePrintedWhen` (lib/session/printed-when): the server has no page's clock, only the session of its request.
 *
 * The server and the domain (apps/factory-api/src, packages/factory-domain/src; tests aside), a ratchet:
 *   4. `businessDate(…)`, `businessDayStart(…)`, `businessDayRange(…)` name the zone they count in: the company's for a paper and for
 *      money, the site's for work. A call without one counts in Italy. The baseline (one-clock-baseline.json) holds the files that do it
 *      today, with their counts: a file may lose one, may not gain one, and a new file starts at zero.
 *
 * Run: node scripts/factory/check-one-clock.mjs [root]; with --lower after calls were repaired: it writes the lower counts, never a
 * higher one. Exit 1 on any violation, listed as file:line and rule.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const args = process.argv.slice(2)
const LOWER = args.includes('--lower')
const ROOT = args.find((arg) => !arg.startsWith('--')) ?? fileURLToPath(new URL('../..', import.meta.url))
const WEB = 'apps/factory-web/src'
const SERVER = ['apps/factory-api/src', 'packages/factory-domain/src']
const BASELINE_FILE = join(ROOT, 'scripts/factory/one-clock-baseline.json')

/** Where a zone is a thing to choose or the one place that decides; and where the browser's own part is wrapped. */
const ALLOW = new Set([
  `${WEB}/lib/i18n/clock.ts`,
  `${WEB}/areas/admin/companies/model.ts`, // the zones somebody picks for a company
  `${WEB}/lib/i18n/zone-city.ts`, // the names of the zones, as people say them
  `${WEB}/lib/i18n/picker-day.ts`, // a date picker holds a day on the reader's clock: there and back on one clock
])
const MADE_UP = /(^|\/)(fixtures[^/]*|demo[^/]*|_demo|demo|testing|design)(\/|\.tsx?$)|\.design\.|\/lib\/design\/|\/app\/design\/|-lab\//
const TEST = /\.(test|spec)\.[cm]?tsx?$/
const ZONE = /^(Africa|America|Asia|Atlantic|Australia|Europe|Indian|Pacific)\/[A-Z][A-Za-z_]+/
const READERS_CLOCK = new Set([
  ...['FullYear', 'Month', 'Date', 'Hours', 'Minutes'].flatMap((part) => [`get${part}`, `set${part}`]),
  ...['getDay', 'getTimezoneOffset', 'toDateString', 'toTimeString'],
])
const NEEDS_ZONE = new Set(['toLocaleDateString', 'toLocaleTimeString'])
const DAY_CALLS = new Set(['businessDate', 'businessDayStart', 'businessDayRange'])

/** Worlds and helpers of tests hold a made-up day. */
const SKIP_DIRS = new Set(['node_modules', 'generated', 'testing', 'golden-flow'])

const posix = (path) => path.split(sep).join('/')
const violations = []

function files(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : files(path)
    return /\.tsx?$/.test(entry.name) && !TEST.test(entry.name) && !entry.name.endsWith('.d.ts') ? [path] : []
  })
}
const parse = (path, text) => ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
const lineOf = (source, node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
const calledName = (node) => (ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : ts.isIdentifier(node.expression) ? node.expression.text : '')

/** Options that name a zone, or that this check cannot read (a variable, a spread): those are not called a fault. */
function namesZone(options) {
  if (!options) return false
  if (!ts.isObjectLiteralExpression(options)) return true
  return options.properties.some((property) => ts.isSpreadAssignment(property) || (property.name && property.name.getText() === 'timeZone'))
}

for (const path of files(join(ROOT, WEB))) {
  const file = posix(relative(ROOT, path))
  if (ALLOW.has(file) || MADE_UP.test(file.slice(WEB.length))) continue
  const text = readFileSync(path, 'utf8')
  if (!/\/[A-Z][a-z]|DateTimeF|toLocale(Date|Time)|\b[gs]et(FullYear|Month|Date|Day|Hours|Minutes|TimezoneOffset)\(|to(Date|Time|Locale)String|suppressHydrationWarning|printedAt/.test(text)) continue
  const source = parse(path, text)
  const report = (node, rule) => violations.push(`${file}:${lineOf(source, node)}  ${rule}`)
  const visit = (node) => {
    if (ts.isStringLiteralLike(node) && ZONE.test(node.text) && !ts.isImportDeclaration(node.parent)) report(node, `the zone ${node.text} is typed here: use pageTimeZone() or SERVER_DAY_ZONE (lib/i18n/clock)`)
    if (ts.isNewExpression(node) && node.expression.getText(source) === 'Intl.DateTimeFormat' && !namesZone(node.arguments?.[1])) report(node, 'Intl.DateTimeFormat without a timeZone writes on the reader’s own clock')
    if (ts.isNewExpression(node) && node.expression.getText(source) === 'Date' && node.arguments?.length === 1 && ts.isCallExpression(node.arguments[0]) && /^toLocale/.test(calledName(node.arguments[0]))) report(node, 'a time written in words is read back on the reader’s own clock: use lib/i18n/moment')
    if (ts.isCallExpression(node)) {
      const name = calledName(node)
      if (READERS_CLOCK.has(name) && ts.isPropertyAccessExpression(node.expression)) report(node, `${name}() reads the reader’s own clock: use lib/i18n/moment`)
      if (NEEDS_ZONE.has(name) && !namesZone(node.arguments[1])) report(node, `${name}() without a timeZone writes on the reader’s own clock`)
    }
    const kept = ts.isJsxElement(node) && node.openingElement.attributes.properties.some((attribute) => attribute.name?.getText(source) === 'suppressHydrationWarning')
    const printedAt = ts.isJsxAttribute(node) && node.name.getText(source) === 'printedAt'
    if ((kept || printedAt) && /\bformat(?:Date|Time|DateTime|DayTime)\(/.test(node.getText(source))) report(node, 'the server draws this time and the browser keeps it: write it with usePrintedWhen (lib/session/printed-when)')
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text.startsWith('@nexus/ui') && node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings))
      for (const element of node.importClause.namedBindings.elements) if ((element.propertyName ?? element.name).text === 'DateTimeField') report(element, 'DateTimeField of the design system types on the reader’s own clock: import it from lib/i18n/ds-parts')
    ts.forEachChild(node, visit)
  }
  visit(source)
}

const found = new Map()
for (const root of SERVER)
  for (const path of files(join(ROOT, root))) {
    const text = readFileSync(path, 'utf8')
    if (!/business(Date|DayStart|DayRange)\(/.test(text) || path.endsWith(join('core', 'time.ts'))) continue
    const source = parse(path, text)
    const lines = []
    const visit = (node) => {
      // `businessDate()` with nothing in it is the contract's own kind of field, no day of a moment.
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && DAY_CALLS.has(node.expression.text) && node.arguments.length === 1) lines.push(lineOf(source, node))
      ts.forEachChild(node, visit)
    }
    visit(source)
    if (lines.length > 0) found.set(posix(relative(ROOT, path)), lines)
  }

const baseline = existsSync(BASELINE_FILE) ? JSON.parse(readFileSync(BASELINE_FILE, 'utf8')) : {}
if (LOWER) {
  const next = {}
  for (const [file, allowed] of Object.entries(baseline)) {
    const count = Math.min(allowed, found.get(file)?.length ?? 0)
    if (count > 0) next[file] = count
  }
  writeFileSync(BASELINE_FILE, `${JSON.stringify(next, null, 2)}\n`)
  Object.keys(baseline).forEach((file) => delete baseline[file])
  Object.assign(baseline, next)
}
const gained = [...found].filter(([file, lines]) => lines.length > (baseline[file] ?? 0)).sort(([a], [b]) => a.localeCompare(b))
const lost = Object.entries(baseline).filter(([file, allowed]) => (found.get(file)?.length ?? 0) < allowed).length

if (violations.length > 0) console.error(`check-one-clock: ${violations.length} time(s) on the web without the page's clock:\n  ${violations.join('\n  ')}`)
if (gained.length > 0) {
  console.error(`check-one-clock: ${gained.length} file(s) of the server count a day without saying whose (the company's, or the site's):`)
  for (const [file, lines] of gained) console.error(`  ${file}: ${lines.length} (baseline ${baseline[file] ?? 0}), lines ${lines.join(', ')}`)
}
if (violations.length > 0 || gained.length > 0) process.exit(1)
const total = [...found.values()].reduce((sum, lines) => sum + lines.length, 0)
console.log(`check-one-clock: ok (the web has one clock; ${total} day(s) without a zone left on the server in ${found.size} file(s)${lost > 0 ? `; ${lost} file(s) lost some: run it with --lower` : ''})`)
