#!/usr/bin/env node
/**
 * check-css-loaded — RULE: a part of the web that wears a class loads the stylesheet that draws it.
 *
 * App CSS is global: a stylesheet comes with the page that imports it and stays until the tab is closed. A window that wears `fw-frv-form` and does
 * not bring receivables.css along looks right only after a visit to Receivables; opened first it stands naked. Nothing else sees that: the type
 * check, the tests and a look at the right page in the wrong order are all content.
 *
 * Every page of apps/factory-web is followed here from its default export, part by part: a component, a constant and a function count only when
 * the page really reaches them (a file with ten parts does not count for the one that is used). A class that a reached part wears is a fault when
 *   1. some stylesheet has a rule for that class alone (`.fw-x`, `.fw-x:hover`, `.nds-btn.fw-x`): that file is its home, and
 *   2. the page, with its layouts, imports no home of it, and
 *   3. another page behind the same door (the office, the floor, the portal …) does, so the look comes and goes with a visit.
 * A part that is loaded later (`import('…')`: a window that comes when it opens) brings its stylesheets for itself and what it holds, not for the
 * page under it. A class with no rule of its own is a mark: free. A name in a selector text ('.fw-x'), in an id, a name or an aria attribute is no class worn.
 *
 * To repair: import the home in the file that wears the class. (A stylesheet changes nothing but its own names: lib/css-owners.vitest.test.ts.)
 *
 * What it does not see: a class put together (`fw-x-${kind}`), and one that a .ts file hands on (a model, a constant).
 *
 * Run: node scripts/factory/check-css-loaded.mjs [root]; --json prints the faults as data. Exit 1 on any fault.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, posix, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const args = process.argv.slice(2)
const ROOT = args.find((arg) => !arg.startsWith('--')) ?? fileURLToPath(new URL('../..', import.meta.url))
const SRC = join(ROOT, 'apps/factory-web/src')

const walk = (dir) =>
  !existsSync(dir)
    ? []
    : readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : [relative(SRC, join(dir, entry.name)).split(sep).join('/')]))
const files = walk(SRC).filter((file) => /\.(tsx?|css)$/.test(file) && !/\.(test|spec)\.tsx?$/.test(file))
const known = new Set(files)
const read = (file) => readFileSync(join(SRC, file), 'utf8')
const target = (from, name) => {
  if (!name.startsWith('.')) return null
  const base = posix.join(posix.dirname(from), name)
  return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((path) => known.has(path)) ?? null
}

// ---- 1. The home of every class: a rule with no other class of ours in it -----------------------------------------------------------

/** `.a, :is(.b, .c) .d` → two: a comma inside brackets parts nothing. */
function splitted(selector) {
  const parts = ['']
  let depth = 0
  for (const sign of selector) {
    if (sign === '(' || sign === '[') depth += 1
    if (sign === ')' || sign === ']') depth -= 1
    if (sign === ',' && depth === 0) parts.push('')
    else parts[parts.length - 1] += sign
  }
  return parts
}
const homes = new Map() // class → the stylesheets with a rule for it alone
for (const file of files.filter((one) => one.endsWith('.css'))) {
  const text = read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/'[^'\n]*'|"[^"\n]*"/g, "''")
  for (const [, before] of text.matchAll(/([^{};]+)\{/g)) {
    if (before.trim().startsWith('@')) continue
    for (const selector of splitted(before)) {
      const names = new Set([...selector.matchAll(/\.(fw-[\w-]+)/g)].map(([, name]) => name))
      if (names.size !== 1) continue
      const [name] = names
      homes.set(name, (homes.get(name) ?? new Set()).add(file))
    }
  }
}

// ---- 2. The parts of every file: what each wears and what it reaches ----------------------------------------------------------------

const NO_CLASS = /^(id|htmlFor|name|key|href|aria-.*|data-.*)$/
const parsed = new Map()
for (const file of files.filter((one) => !one.endsWith('.css'))) {
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const taken = new Map() // a name in this file → [file, name there]; '*' for the whole file
  const imports = new Set()
  const parts = new Map()
  const given = new Map()
  const passedOn = []
  const partOf = (start) => {
    const part = { worn: new Map(), uses: new Set(), later: new Set() }
    const visit = (node) => {
      if (ts.isJsxAttribute(node) && NO_CLASS.test(node.name.getText(source))) return
      if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return
      if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) {
        if (file.endsWith('x')) for (const found of node.text.matchAll(/(?<![\w.#-])fw-[a-z0-9]+(?:-+[a-z0-9]+)*(?![\w-])/g)) if (!part.worn.has(found[0])) part.worn.set(found[0], source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1)
      }
      if (ts.isIdentifier(node)) part.uses.add(node.text)
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
        const to = target(file, node.arguments[0].text)
        if (to) part.later.add(to)
      }
      ts.forEachChild(node, visit)
    }
    visit(start)
    return part
  }
  const top = { worn: new Map(), uses: new Set(), later: new Set() } // what runs when the file loads
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement)) {
      const to = statement.importClause?.isTypeOnly ? null : target(file, statement.moduleSpecifier.text)
      if (!to) continue
      imports.add(to)
      const { name, namedBindings } = statement.importClause ?? {}
      if (name) taken.set(name.text, [to, 'default'])
      if (namedBindings && ts.isNamespaceImport(namedBindings)) taken.set(namedBindings.name.text, [to, '*'])
      if (namedBindings && ts.isNamedImports(namedBindings)) for (const one of namedBindings.elements) if (!one.isTypeOnly) taken.set(one.name.text, [to, (one.propertyName ?? one.name).text])
    } else if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) continue
      const to = statement.moduleSpecifier ? target(file, statement.moduleSpecifier.text) : null
      if (to) imports.add(to)
      if (!statement.exportClause) to && passedOn.push(to)
      else if (ts.isNamedExports(statement.exportClause)) for (const one of statement.exportClause.elements) given.set(one.name.text, to ? [to, (one.propertyName ?? one.name).text] : { own: (one.propertyName ?? one.name).text })
    } else if (!ts.isInterfaceDeclaration(statement) && !ts.isTypeAliasDeclaration(statement)) {
      const marks = ts.canHaveModifiers(statement) ? (ts.getModifiers(statement) ?? []).map((mark) => mark.kind) : []
      const isGiven = marks.includes(ts.SyntaxKind.ExportKeyword)
      if (ts.isVariableStatement(statement)) {
        for (const declared of statement.declarationList.declarations) {
          const part = partOf(declared)
          const names = ts.isIdentifier(declared.name) ? [declared.name.text] : declared.name.elements.flatMap((one) => (one.name && ts.isIdentifier(one.name) ? [one.name.text] : []))
          for (const name of names) {
            parts.set(name, part)
            if (isGiven) given.set(name, { own: name })
          }
        }
      } else if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isExportAssignment(statement)) {
        const name = (!ts.isExportAssignment(statement) && statement.name?.text) || 'default'
        parts.set(name, partOf(statement))
        if (isGiven || ts.isExportAssignment(statement)) given.set(ts.isExportAssignment(statement) || marks.includes(ts.SyntaxKind.DefaultKeyword) ? 'default' : name, { own: name })
      } else {
        const part = partOf(statement)
        for (const [name, line] of part.worn) top.worn.set(name, line)
        for (const name of part.uses) top.uses.add(name)
        for (const to of part.later) top.later.add(to)
      }
    }
  }
  parsed.set(file, { taken, imports, parts, given, passedOn, top })
}

/** Where a name that a file gives out is written: [file, part]. */
function origin(file, name, depth = 0) {
  const from = parsed.get(file)
  if (!from || depth > 10) return null
  const one = from.given.get(name)
  if (one) return Array.isArray(one) ? origin(one[0], one[1], depth + 1) : from.parts.has(one.own) ? [file, one.own] : from.taken.has(one.own) ? origin(...from.taken.get(one.own), depth + 1) : null
  for (const other of from.passedOn) {
    const found = origin(other, name, depth + 1)
    if (found) return found
  }
  return null
}

// ---- 3. Every page with its layouts ------------------------------------------------------------------------------------------------

const stylesMemo = new Map()
function stylesOf(file) {
  if (!stylesMemo.has(file)) {
    const seen = new Set([file])
    for (const one of seen) for (const next of parsed.get(one)?.imports ?? []) seen.add(next)
    stylesMemo.set(file, [...seen].filter((one) => one.endsWith('.css')))
  }
  return stylesMemo.get(file)
}
/** What the page wears: [file, line, class, the stylesheets that are there with it]. What comes later is followed with its own stylesheets on top. */
function wornBy(roots, styles) {
  const worn = []
  const begun = new Set()
  const waiting = [{ starts: roots, there: styles }]
  while (waiting.length > 0) {
    const { starts, there } = waiting.pop()
    const seen = new Set()
    const next = []
    const add = (file, part) => {
      const key = `${file}\n${part}`
      if (seen.has(key)) return
      seen.add(key)
      next.push([file, part])
    }
    const whole = (file, done = new Set()) => {
      if (done.has(file) || !parsed.has(file)) return
      done.add(file)
      for (const name of parsed.get(file).given.keys()) {
        const at = origin(file, name)
        if (at) add(...at)
      }
      for (const other of parsed.get(file).passedOn) whole(other, done)
    }
    starts.forEach((start) => whole(start))
    while (next.length > 0) {
      const [file, name] = next.pop()
      const from = parsed.get(file)
      const part = name === '' ? from.top : from.parts.get(name)
      if (!part) continue
      if (name !== '') add(file, '')
      for (const [one, line] of part.worn) worn.push([file, line, one, there])
      for (const use of part.uses) {
        if (use !== name && from.parts.has(use)) add(file, use)
        else if (from.taken.has(use)) {
          const [to, inside] = from.taken.get(use)
          if (inside === '*') whole(to)
          else {
            const at = origin(to, inside)
            if (at) add(...at)
          }
        }
      }
      for (const to of part.later) {
        const more = new Set([...there, ...stylesOf(to)])
        const key = `${to}\n${[...more].sort().join(' ')}`
        if (begun.has(key)) continue
        begun.add(key)
        waiting.push({ starts: [to], there: more })
      }
    }
  }
  return worn
}

const doorOf = (page) => page.split('/')[1]
const pages = files
  .filter((file) => /^app\/.*page\.tsx$/.test(file) && !file.startsWith('app/design'))
  .map((page) => {
    const steps = page.split('/').slice(0, -1)
    const roots = [page, ...steps.map((_, at) => `${steps.slice(0, at + 1).join('/')}/layout.tsx`).filter((layout) => known.has(layout))]
    return { page, roots, door: doorOf(page), styles: new Set(roots.flatMap(stylesOf)) }
  })
for (const one of pages) one.worn = wornBy(one.roots, one.styles)
const behind = new Map() // a door → every stylesheet that some page of it loads, sooner or later
for (const { door, styles, worn } of pages) {
  const all = behind.get(door) ?? behind.set(door, new Set()).get(door)
  for (const there of new Set([styles, ...worn.map(([, , , with_]) => with_)])) for (const style of there) all.add(style)
}

const faults = new Map()
for (const { page, door, worn } of pages)
  for (const [file, line, name, styles] of worn) {
    const home = homes.get(name)
    if (!home || [...home].some((style) => styles.has(style)) || ![...home].some((style) => behind.get(door).has(style))) continue
    const key = `${file}\n${name}`
    const fault = faults.get(key) ?? { file, line, name, homes: [...home].sort(), pages: new Set() }
    fault.pages.add(page)
    faults.set(key, fault)
  }

const list = [...faults.values()].map((fault) => ({ ...fault, pages: [...fault.pages].sort() })).sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
if (args.includes('--json')) console.log(JSON.stringify(list))
else if (list.length > 0) {
  console.error(`check-css-loaded: ${list.length} class(es) are worn where their stylesheet is not loaded (import it in the file that wears them):`)
  for (const { file, line, name, homes: from, pages: on } of list) console.error(`  apps/factory-web/src/${file}:${line}  ${name}: ${from.join(' or ')} (on ${on[0]}${on.length > 1 ? ` and ${on.length - 1} more` : ''})`)
}
if (list.length > 0) process.exit(1)
if (!args.includes('--json')) console.log(`check-css-loaded: ok (${pages.length} pages, ${homes.size} classes with a rule of their own; each comes with its stylesheet)`)
