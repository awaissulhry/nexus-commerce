#!/usr/bin/env node
/**
 * check-container-asks — RULE: a part never asks a container query about itself.
 *
 * `@container win (max-width: 719px) { .fw-win { grid-template-columns: 1fr } }` looks right and does nothing when `.fw-win` IS the container
 * `win`: the browser asks the nearest container AROUND the part, never the part. The narrow layout never comes, on no screen, and nothing says
 * so: on a phone the pictures of a window ran off its edge (2026-12-25). Three ways lead there, all are found here:
 *   the same class      the rule's own part carries `container: win`;
 *   two classes         one class of the part makes the container, another asks (`className="fw-win fw-logos"`), also when a component adds one;
 *   a child             the container is made for each child (`.fw-cards > *`), and a card that stands there asks.
 *
 * And a question to a name that no stylesheet makes (a typing error) is never answered either.
 *
 * To repair: ask the container around it (the page's or the frame's), or make the container one step further out. A part inside may ask.
 *
 * It reads the web (apps/factory-web/src) with the design system's own stylesheets and parts (packages/ui/src) beside it; a rule of the design
 * system is not judged here. A question without a name goes to any container around: it is a fault only on a part that is one itself, so give
 * the container its name. A rule for ::before and ::after may ask the part they belong to.
 *
 * What it does not see: a class or a child that comes from another file as data, and a part that is drawn on a page with no such container.
 * It reads the last part of a selector only: a class that is a container in one place alone (`.fw-a .fw-b`) counts as one everywhere.
 *
 * Run: node scripts/factory/check-container-asks.mjs [root]. Exit 1 on any fault, as file:line.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, posix, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const ROOT = process.argv.slice(2).find((arg) => !arg.startsWith('--')) ?? fileURLToPath(new URL('../..', import.meta.url))
const WEB = 'apps/factory-web/src/'
const UI = 'packages/ui/src/'

const walk = (dir) =>
  !existsSync(dir)
    ? []
    : readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : [relative(ROOT, join(dir, entry.name)).split(sep).join('/')]))
const files = [...walk(join(ROOT, WEB)), ...walk(join(ROOT, UI))].filter((file) => /\.(tsx?|css)$/.test(file) && !/\.(test|spec)\.tsx?$/.test(file))
const known = new Set(files)
const read = (file) => readFileSync(join(ROOT, file), 'utf8')

// ---- 1. The stylesheets: who is a container, and who asks one -----------------------------------------------------------------------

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
  return parts.map((part) => part.trim())
}
const closing = (text, from) => {
  let depth = 1
  for (let at = from; at < text.length; at++) {
    if (text[at] === '(') depth += 1
    if (text[at] === ')' && --depth === 0) return at
  }
  return text.length
}
/** `:is(.a, .b) .c` → `.a .c` and `.b .c`. */
function branches(selector) {
  const open = /:(?:is|where)\(/.exec(selector)
  if (!open) return [selector]
  const from = open.index + open[0].length
  const to = closing(selector, from)
  return splitted(selector.slice(from, to)).flatMap((inner) => branches(selector.slice(0, open.index) + inner + selector.slice(to + 1)))
}
/** The parts of a selector from the outside in: `.a > .b .c` → ['.a', '.b', '.c'], and whether the last stands directly in the one before. */
function steps(selector) {
  const found = ['']
  let depth = 0
  let direct = false
  for (const sign of selector) {
    if (sign === '(' || sign === '[') depth += 1
    if (sign === ')' || sign === ']') depth -= 1
    if (depth === 0 && /[\s>+~]/.test(sign)) {
      if (found.at(-1) !== '') {
        found.push('')
        direct = false
      }
      if (sign === '>') direct = true
    } else found[found.length - 1] += sign
  }
  return { parts: found, direct }
}
const withoutAsides = (part) => {
  const open = /:(?:not|has)\(/.exec(part)
  return open ? withoutAsides(part.slice(0, open.index) + part.slice(closing(part, open.index + open[0].length) + 1)) : part
}
const classesOf = (part) => [...withoutAsides(part).matchAll(/\.((?:fw|nds)-[\w-]+)/g)].map(([, name]) => name)

const makers = new Map() // a container's name ('' = any) → [{ own, child }]: the classes of the part, or of the one it is a child of
const asks = []
for (const file of files.filter((one) => one.endsWith('.css'))) {
  const text = read(file).replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
  const open = [] // the blocks around: { before, line }
  let from = 0
  let line = 1
  let counted = 0
  const lineAt = (at) => {
    for (; counted < at; counted++) if (text[counted] === '\n') line += 1
    return line
  }
  for (const { 0: mark, index } of text.matchAll(/'[^'\n]*'|"[^"\n]*"|[{};]/g)) {
    if (mark.length > 1) continue
    const before = text.slice(from, index)
    if (mark === '{') {
      const start = from + (before.length - before.trimStart().length)
      open.push({ before: before.trim(), line: lineAt(start), says: new Map() })
    } else {
      const block = open.at(-1)
      const said = /^\s*([\w-]+)\s*:\s*([\s\S]+)$/.exec(before)
      if (block && said) block.says.set(said[1], said[2].trim())
      if (mark === '}') {
        open.pop()
        if (block && !block.before.startsWith('@') && !open.some((outer) => outer.before.includes('keyframes'))) rule(file, block, open)
      }
    }
    from = index + 1
  }
}
function rule(file, block, around) {
  const [names, type] = (block.says.get('container') ?? '').split('/').map((part) => part.trim())
  const name = block.says.get('container-name') ?? names ?? ''
  const kind = block.says.get('container-type') ?? type ?? ''
  const isContainer = (kind !== '' && kind !== 'normal') || (name !== '' && name !== 'none')
  for (const selector of splitted(block.before).flatMap(branches)) {
    const { parts, direct } = steps(selector)
    const last = parts.at(-1)
    if (/::/.test(last)) continue
    const own = classesOf(last)
    if (isContainer) {
      const child = own.length === 0 && direct && parts.length > 1 ? classesOf(parts.at(-2)) : []
      if (own.length > 0 || child.length > 0) for (const one of [...name.split(/\s+/).filter((part) => part && part !== 'none'), '']) makers.set(one, [...(makers.get(one) ?? []), { own, child, selector }])
    }
    if (!file.startsWith(WEB) || own.length === 0) continue
    for (const outer of around) {
      const asked = /^@container\s+([\s\S]*)$/.exec(outer.before)?.[1]
      if (asked === undefined) continue
      const called = /^([a-zA-Z_][\w-]*)/.exec(asked)?.[1]
      asks.push({ file, line: block.line, selector, own, name: called && !['not', 'style', 'scroll-state'].includes(called) ? called : '', asked })
    }
  }
}

// ---- 2. The parts: which classes stand on one element, and which directly inside which -----------------------------------------------

const target = (file, name) => {
  const base = name.startsWith('.') ? posix.join(posix.dirname(file), name) : name.startsWith('@nexus/ui/') ? UI + name.slice('@nexus/ui/'.length) : null
  return base && ([`${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`, base].find((path) => known.has(path)) ?? null)
}
const sources = new Map()
for (const file of files.filter((one) => !one.endsWith('.css'))) {
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const taken = new Map()
  const drawn = new Map()
  const passedOn = []
  for (const statement of source.statements) {
    const to = (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) && statement.moduleSpecifier ? target(file, statement.moduleSpecifier.text) : null
    if (ts.isImportDeclaration(statement)) {
      const { name, namedBindings } = statement.importClause ?? {}
      if (to && name) taken.set(name.text, [to, 'default'])
      if (to && namedBindings && ts.isNamedImports(namedBindings)) for (const one of namedBindings.elements) taken.set(one.name.text, [to, (one.propertyName ?? one.name).text])
    } else if (ts.isExportDeclaration(statement)) {
      if (to && !statement.exportClause) passedOn.push(to)
      if (to && statement.exportClause && ts.isNamedExports(statement.exportClause)) for (const one of statement.exportClause.elements) taken.set(one.name.text, [to, (one.propertyName ?? one.name).text])
    } else if (ts.isFunctionDeclaration(statement) && statement.body) drawn.set(statement.name?.text ?? 'default', statement)
    else if (ts.isVariableStatement(statement))
      for (const { name, initializer } of statement.declarationList.declarations) {
        let made = initializer
        while (made && ts.isCallExpression(made) && made.arguments[0]) made = made.arguments[0] // memo(…), forwardRef(…)
        if (made && ts.isIdentifier(name) && (ts.isArrowFunction(made) || ts.isFunctionExpression(made))) drawn.set(name.text, made)
      }
  }
  sources.set(file, { source, taken, drawn, passedOn })
}
function component(file, name, depth = 0) {
  const from = sources.get(file)
  if (!from || depth > 8) return null
  if (from.drawn.has(name)) return [file, from.drawn.get(name)]
  if (from.taken.has(name)) return component(...from.taken.get(name), depth + 1)
  for (const other of from.passedOn) {
    const found = component(other, name, depth + 1)
    if (found) return found
  }
  return null
}
const isElement = (node) => ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)
const opening = (node) => (ts.isJsxElement(node) ? node.openingElement : node)
const tagOf = (node) => opening(node).tagName.getText()
const isPlain = (node) => /^[a-z]/.test(tagOf(node))
const partOf = (file, node) => component(file, tagOf(node).split('.')[0])
function worn(node) {
  const given = opening(node).attributes.properties.find((one) => ts.isJsxAttribute(one) && one.name.getText() === 'className')
  const found = new Set()
  const visit = (one) => {
    if (ts.isStringLiteralLike(one) || ts.isTemplateHead(one) || ts.isTemplateMiddleOrTemplateTail(one)) for (const [name] of one.text.matchAll(/(?<![\w.#-])(?:fw|nds)-[\w-]*\w/g)) found.add(name)
    ts.forEachChild(one, visit)
  }
  if (given) visit(given)
  return found
}
/** The elements that an expression draws at its top, each as the classes it wears (a component's own root wears what it is given, too). */
function tops(file, node, depth = 0) {
  if (!node || depth > 12) return []
  const next = (one) => tops(file, one, depth + 1)
  if (ts.isParenthesizedExpression(node) || ts.isJsxExpression(node) || ts.isAsExpression(node)) return next(node.expression)
  if (ts.isConditionalExpression(node)) return [...next(node.whenTrue), ...next(node.whenFalse)]
  if (ts.isBinaryExpression(node)) return node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ? next(node.right) : [...next(node.left), ...next(node.right)]
  if (ts.isJsxFragment(node)) return node.children.flatMap(next)
  if (ts.isCallExpression(node)) {
    const each = node.arguments.find((one) => ts.isArrowFunction(one) || ts.isFunctionExpression(one)) // rows.map((row) => <li …/>)
    return each ? returned(file, each) : []
  }
  if (!isElement(node)) return []
  const own = worn(node)
  if (isPlain(node)) return [own]
  if (/^(Fragment|Suspense|WithMessages)$/.test(tagOf(node))) return ts.isJsxElement(node) ? node.children.flatMap(next) : []
  const part = partOf(file, node)
  const roots = part ? returned(...part) : []
  return roots.length > 0 ? roots.map((root) => new Set([...root, ...own])) : [own]
}
const returnedMemo = new Map()
function returned(file, drawing) {
  if (returnedMemo.has(drawing)) return returnedMemo.get(drawing)
  returnedMemo.set(drawing, []) // a part that draws itself
  const found = []
  if (drawing.body && !ts.isBlock(drawing.body)) found.push(...tops(file, drawing.body))
  else if (drawing.body) {
    const visit = (node) => {
      if (node !== drawing.body && ts.isFunctionLike(node)) return
      if (ts.isReturnStatement(node) && node.expression) found.push(...tops(file, node.expression))
      ts.forEachChild(node, visit)
    }
    visit(drawing.body)
  }
  returnedMemo.set(drawing, found)
  return found
}
/** Where a component puts what it is given (`{children}`): the classes of the element right around it. */
const placesMemo = new Map()
function places(file, drawing) {
  if (placesMemo.has(drawing)) return placesMemo.get(drawing)
  placesMemo.set(drawing, [])
  const found = []
  const visit = (node) => {
    if (ts.isJsxElement(node) && node.children.some((child) => ts.isJsxExpression(child) && /^(?:props\.)?children$/.test(child.expression?.getText() ?? ''))) {
      if (isPlain(node)) found.push(worn(node))
      else {
        const part = partOf(file, node)
        if (part) found.push(...places(...part))
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(drawing)
  placesMemo.set(drawing, found)
  return found
}

const together = new Map() // class → class → where: both on one element
const inside = new Map() // class → class → where: the second directly inside the first
const put = (map, one, other, where) => {
  if (!map.has(one)) map.set(one, new Map())
  if (!map.get(one).has(other)) map.get(one).set(other, where)
}
for (const [file, { source }] of sources) {
  if (!file.startsWith(WEB)) continue
  const visit = (node) => {
    if (isElement(node)) {
      const where = `${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`
      for (const classes of tops(file, node)) for (const one of classes) for (const other of classes) if (one !== other) put(together, one, other, where)
      if (ts.isJsxElement(node)) {
        const part = isPlain(node) ? null : partOf(file, node)
        const around = isPlain(node) ? [worn(node)] : part ? places(...part) : []
        if (around.some((classes) => classes.size > 0)) for (const child of node.children) for (const classes of tops(file, child)) for (const outer of around) for (const one of outer) for (const other of classes) put(inside, one, other, where)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}

// ---- 3. Who asks itself --------------------------------------------------------------------------------------------------------------

const faults = new Set()
for (const ask of asks) {
  if (!makers.has(ask.name)) faults.add(`${ask.file}:${ask.line}  ${ask.selector} asks "${ask.asked.replace(/\s+/g, ' ')}" and no stylesheet makes ${ask.name === '' ? 'any container' : `a container with the name ${ask.name}`}`)
  for (const { own, child, selector } of makers.get(ask.name) ?? []) {
    let how = null
    if (own.length > 0) {
      const missing = own.filter((name) => !ask.own.includes(name))
      if (missing.length === 0) how = `is that container itself (${selector})`
      else {
        const where = missing.map((name) => ask.own.map((mine) => together.get(mine)?.get(name)).find(Boolean))
        if (where.every(Boolean)) how = `is that container itself: .${missing[0]} stands on the same element (${where[0]})`
      }
    } else {
      const where = ask.own.map((mine) => inside.get(child[0])?.get(mine)).find(Boolean)
      if (where && child.every((name) => ask.own.some((mine) => inside.get(name)?.has(mine)))) how = `is that container itself: it stands directly in .${child[0]} (${where}), and ${selector} makes each child one`
    }
    if (how) {
      faults.add(`${ask.file}:${ask.line}  ${ask.selector} asks "${ask.asked.replace(/\s+/g, ' ')}" and ${how}`)
      break
    }
  }
}

if (faults.size > 0) {
  console.error(`check-container-asks: ${faults.size} question(s) that no container answers (ask the one around the part, or make the container one step further out):\n  ${[...faults].sort().join('\n  ')}`)
  process.exit(1)
}
console.log(`check-container-asks: ok (${asks.length} container questions of the web, ${makers.size - (makers.has('') ? 1 : 0)} containers with a name; each part asks one around it)`)
