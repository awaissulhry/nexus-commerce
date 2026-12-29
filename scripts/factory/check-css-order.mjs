#!/usr/bin/env node
/**
 * check-css-order — RULE: no look hangs on the order of the stylesheets.
 *
 * Two rules of two files that fit one element, equally strong, with two different values for one property: the file that comes last wins. Which one
 * that is changes from build to build (the bundler cuts and orders the pieces anew) and from visit to visit (a stylesheet comes with its page and
 * stays). So a red "overdue" is grey tomorrow, and a row of buttons that fitted runs over the edge. No test and no look at one build sees it.
 *
 * To repair: say in the rule that is meant on what it stands. `.fw-late` on a `.fw-hint` becomes `.fw-hint.fw-late`: one class more, and it wins in
 * every order. (Inside another part: `.fw-page .fw-hint.fw-late`.) A part of the design system on the element counts too: `.nds-floor-card.fw-x`.
 *
 * What is read, from the sources alone:
 *   - every stylesheet of apps/factory-web and of the parts of packages/ui, but for those that the root's layout loads (they come first, always);
 *   - which classes stand on ONE element: a text, a template, a choice (`late ? 'a' : 'b'` are never together), a list that is joined, a name for a
 *     class, and a class that is handed down (`<Card className="fw-x">` stands with what Card itself puts there);
 *   - which classes stand AROUND it, as far as they are written in the same part.
 * It says only what is certain. What it does not see: surroundings in another part (`.fw-page .nds-btn` and `.fw-card .nds-btn`), an element with no
 * class of its own or that a library draws, `:has(.x)`, and a look that a part chooses by itself under a class that is handed to it. For
 * those the built page has to be looked at with the stylesheets in another order.
 *
 * Free: the office, the floor and the portal among each other (three doors: no page of one loads a stylesheet of another), and two rules that a
 * third, stronger one has settled. That is also the way for two parts of the design system: the app says which one is meant.
 *
 * Run: node scripts/factory/check-css-order.mjs [root]; --json prints the faults as data. Exit 1 on any fault.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, posix, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const args = process.argv.slice(2)
const ROOT = args.find((arg) => !arg.startsWith('--')) ?? fileURLToPath(new URL('../..', import.meta.url))
const WEB = 'apps/factory-web/src'
const UI = 'packages/ui/src'

const walk = (dir) =>
  !existsSync(dir)
    ? []
    : readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : [relative(ROOT, join(dir, entry.name)).split(sep).join('/')]))
const files = [...walk(join(ROOT, WEB)), ...walk(join(ROOT, UI))].filter((file) => /\.(tsx?|css)$/.test(file) && !/\.(test|spec)\.tsx?$/.test(file) && !file.startsWith(`${WEB}/app/design`))
const known = new Set(files)
const read = (file) => readFileSync(join(ROOT, file), 'utf8')
const target = (from, name) => {
  const base = name.startsWith('.') ? posix.join(posix.dirname(from), name) : name.startsWith('@nexus/ui/') ? `${UI}/${name.slice(10)}` : null
  return base && ([base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((path) => known.has(path)) ?? null)
}

// ---- 1. The rules: how strong each is, what it stands on, what stands around it ------------------------------------------------------

/** The end of the bracket that opens at `from`. */
const closing = (text, from) => {
  let depth = 0
  for (let at = from; at < text.length; at++) {
    if (text[at] === '(' || text[at] === '[') depth += 1
    if ((text[at] === ')' || text[at] === ']') && --depth === 0) return at
  }
  return text.length - 1
}
/** Cuts at every `sign` outside of brackets. */
function cut(text, sign) {
  const parts = ['']
  let depth = 0
  for (const one of text) {
    if (one === '(' || one === '[') depth += 1
    if (one === ')' || one === ']') depth -= 1
    if (depth === 0 && sign.test(one)) parts.push('')
    else parts[parts.length - 1] += one
  }
  return parts.map((part) => part.trim()).filter(Boolean)
}
const heavier = (a, b) => (b[0] - a[0] || b[1] - a[1] || b[2] - a[2]) > 0
const heaviest = (all) => all.map(weightOf).reduce((most, one) => (heavier(most, one) ? one : most), [0, 0, 0])
/** Its strength: [ids, classes, elements]. `:is`, `:not` and `:has` weigh what their strongest part weighs, `:where` nothing. */
function weightOf(selector) {
  const weight = [0, 0, 0]
  let rest = ''
  for (let at = 0; at < selector.length; at++) {
    const open = /^:(is|not|has|where)\(/.exec(selector.slice(at, at + 8))
    if (open) {
      const from = at + open[0].length - 1
      const end = closing(selector, from)
      if (open[1] !== 'where') heaviest(cut(selector.slice(from + 1, end), /,/)).forEach((count, i) => (weight[i] += count))
      at = end
    } else if (selector[at] === '[') {
      weight[1] += 1
      at = closing(selector, at)
    } else rest += selector[at]
  }
  rest = rest.replace(/::[\w-]+(\([^)]*\))?/g, () => ((weight[2] += 1), '')).replace(/:[\w-]+(\([^)]*\))?/g, () => ((weight[1] += 1), ''))
  rest = rest.replace(/\.[\w-]+/g, () => ((weight[1] += 1), ' ')).replace(/#[\w-]+/g, () => ((weight[0] += 1), ' '))
  weight[2] += (rest.match(/[a-z][\w-]*/gi) ?? []).length
  return weight
}
/** `:is(.a, .b) .c` → `.a .c` and `.b .c`. */
function branches(selector) {
  const open = /:(?:is|where)\(/.exec(selector)
  if (!open) return [selector]
  const from = open.index + open[0].length - 1
  const end = closing(selector, from)
  return cut(selector.slice(from + 1, end), /,/).flatMap((inner) => branches(selector.slice(0, open.index) + inner + selector.slice(end + 1)))
}
/** One step of a selector: `button.a.b:not(.c)[data-x='1']:hover::after`. */
function stepOf(text) {
  const without = []
  let holds = false
  let rest = text
  for (let at = rest.search(/:(not|has)\(/); at !== -1; at = rest.search(/:(not|has)\(/)) {
    const end = closing(rest, at + 4)
    if (rest.startsWith(':not', at)) without.push(...cut(rest.slice(at + 5, end), /,/))
    else if (rest.slice(at, end).includes('.')) holds = true
    rest = rest.slice(0, at) + rest.slice(end + 1)
  }
  const marks = new Map([...rest.matchAll(/\[([\w-]+)(?:([*^~|$]?=)['"]?([^'"\]]*)['"]?)?\]/g)].map(([, name, how, value]) => [name, how === '=' ? value : undefined]))
  const partly = [...rest.matchAll(/\[class[*^~|$]=['"]?([^'"\]]+)/g)].map(([, some]) => some)
  rest = rest.replace(/\[[^\]]*\]/g, '')
  const classes = [...rest.matchAll(/\.([\w-]+)/g)].map(([, name]) => name)
  return { tag: /^[a-z][\w-]*/i.exec(rest)?.[0] ?? '', classes: [...new Set(classes)], marks, without, holds, partly, after: /::[\w-]+/.exec(rest)?.[0] ?? '', states: [...rest.replace(/::[\w-]+(\([^)]*\))?/g, '').matchAll(/:([\w-]+(?:\([^)]*\))?)/g)].map(([, state]) => state) }
}
const SIDES = (name, ends = ['top', 'right', 'bottom', 'left']) => Object.fromEntries([[name, ends], [`${name}-block`, ['top', 'bottom']], [`${name}-inline`, ['right', 'left']], [`${name}-block-start`, ['top']], [`${name}-block-end`, ['bottom']], [`${name}-inline-start`, ['left']], [`${name}-inline-end`, ['right']]].map(([short, sides]) => [short, sides.map((side) => `${name}-${side}`)]))
const LONG = {
  ...SIDES('padding'), ...SIDES('margin'),
  inset: ['top', 'right', 'bottom', 'left'], 'inset-inline': ['right', 'left'], 'inset-block': ['top', 'bottom'], 'inset-inline-start': ['left'], 'inset-inline-end': ['right'], 'inset-block-start': ['top'], 'inset-block-end': ['bottom'],
  flex: ['flex-grow', 'flex-shrink', 'flex-basis'], 'flex-flow': ['flex-direction', 'flex-wrap'], gap: ['row-gap', 'column-gap'], overflow: ['overflow-x', 'overflow-y'],
  font: ['font-size', 'font-weight', 'font-family', 'line-height'], background: ['background-color', 'background-image'], 'place-items': ['align-items', 'justify-items'], 'place-content': ['align-content', 'justify-content'], 'place-self': ['align-self', 'justify-self'],
  border: ['top', 'right', 'bottom', 'left'].flatMap((side) => ['width', 'style', 'color'].map((what) => `border-${side}-${what}`)),
  ...Object.fromEntries(['width', 'style', 'color'].map((what) => [`border-${what}`, ['top', 'right', 'bottom', 'left'].map((side) => `border-${side}-${what}`)])),
  ...Object.fromEntries([['top', 'top'], ['right', 'right'], ['bottom', 'bottom'], ['left', 'left'], ['inline-start', 'left'], ['inline-end', 'right'], ['block-start', 'top'], ['block-end', 'bottom']].map(([short, side]) => [`border-${short}`, ['width', 'style', 'color'].map((what) => `border-${side}-${what}`)])),
  'inline-size': ['width'], 'block-size': ['height'], 'min-inline-size': ['min-width'], 'max-inline-size': ['max-width'], 'min-block-size': ['min-height'], 'max-block-size': ['max-height'], 'text-decoration': ['text-decoration-line'], container: ['container-name', 'container-type'], outline: ['outline-width', 'outline-style', 'outline-color'],
  'grid-row': ['grid-row-start', 'grid-row-end'], 'grid-column': ['grid-column-start', 'grid-column-end'], 'grid-area': ['grid-row-start', 'grid-row-end', 'grid-column-start', 'grid-column-end'], 'grid-template': ['grid-template-rows', 'grid-template-columns', 'grid-template-areas'],
}
/**
 * The widths that the rules around a rule leave over, by what they measure: the screen, or a container by its name. In px: 1rem is 16. A width that
 * is written in another way (`cqi`, a calculation) says nothing.
 */
function rangesOf(heads) {
  const ranges = new Map()
  for (const head of heads) {
    const [, kind, name = ''] = /^@(media|container)\s*([\w-]+(?=\s*\())?/.exec(head) ?? []
    if (!kind || /,|\bor\b|\bnot\b/.test(head)) continue
    const measures = kind === 'media' ? 'screen' : `container ${name}`
    const range = ranges.get(measures) ?? [0, Infinity]
    const px = (number, unit) => Number(number) * (unit === 'rem' ? 16 : 1)
    for (const [, side, number, unit] of head.matchAll(/(min|max)-(?:width|inline-size):\s*([\d.]+)(px|rem)/g)) side === 'min' ? (range[0] = Math.max(range[0], px(number, unit))) : (range[1] = Math.min(range[1], px(number, unit)))
    for (const [, sign, number, unit] of head.matchAll(/(?:width|inline-size)\s*([<>]=?)\s*([\d.]+)(px|rem)/g)) {
      const edge = px(number, unit) + (sign === '<' ? -0.01 : sign === '>' ? 0.01 : 0)
      sign[0] === '>' ? (range[0] = Math.max(range[0], edge)) : (range[1] = Math.min(range[1], edge))
    }
    ranges.set(measures, range)
  }
  return ranges
}
const everyWidth = [0, Infinity]
const apart = (a, b) => [...a].some(([measures, [from, to]]) => b.has(measures) && (from > b.get(measures)[1] || b.get(measures)[0] > to))
/** Whether a rule is there at every width at which both others are. */
const covers = (rule, a, b) =>
  [...rule].every(([measures, [from, to]]) => {
    const [one, other] = [a.get(measures) ?? everyWidth, b.get(measures) ?? everyWidth]
    return from <= Math.max(one[0], other[0]) && to >= Math.min(one[1], other[1])
  })
/** `margin: 0 auto` for each of its sides; `0px` is 0. */
function valuesOf(name, value) {
  const long = LONG[name] ?? [name]
  const parts = cut(value.replace(/\s*!important/, ''), /\s/).map((part) => part.replace(/^-?0(px|rem|em)$/, '0'))
  if (long.length === 4 && /^(padding|margin|inset|border-(width|style|color))$/.test(name) && parts.length <= 4) return long.map((side, at) => [side, parts[at] ?? parts[at - 2] ?? parts[0]])
  if (long.length === 2 && /^(gap|overflow|(padding|margin|inset)-(block|inline)|place-\w+)$/.test(name) && parts.length <= 2) return long.map((side, at) => [side, parts[/-inline$/.test(name) ? 1 - at : at] ?? parts[0]])
  return long.map((side) => [side, `${long.length > 1 ? `${name}: ` : ''}${parts.join(' ')}`])
}

const first = new Set() // what the root's layout loads: it comes before everything else on every page
const layout = `${WEB}/app/layout.tsx`
if (known.has(layout)) for (const [, name] of read(layout).matchAll(/import\s*['"]([^'"]+\.css)['"]/g)) first.add(target(layout, name))
for (const file of first) if (file) for (const [, name] of read(file).matchAll(/@import\s+(?:url\()?['"]([^'"]+)['"]/g)) first.add(target(file, name.startsWith('.') ? name : `./${name}`))

const rules = []
for (const file of files.filter((one) => one.endsWith('.css') && !first.has(one))) {
  const text = read(file).replace(/\/\*[\s\S]*?\*\//g, (all) => all.replace(/[^\n]/g, ' '))
  const open = []
  let from = 0
  let line = 1
  let counted = 0
  for (const { 0: mark, index } of text.matchAll(/'[^'\n]*'|"[^"\n]*"|[{}]/g)) {
    if (mark.length > 1) continue
    const before = text.slice(from, index)
    if (mark === '{') {
      const head = before.slice(before.lastIndexOf(';') + 1)
      const at = index - head.trimStart().length
      line += text.slice(counted, at).split('\n').length - 1
      counted = at
      open.push({ head: head.trim(), line })
    } else {
      const { head, line: at } = open.pop() ?? { head: '@' }
      const outer = open.map((one) => one.head)
      if (!head.startsWith('@') && !outer.some((one) => /keyframes/.test(one) || !one.startsWith('@'))) {
        const says = new Map()
        for (const part of cut(before, /;/)) {
          const [, name, value] = /^([\w-]+)\s*:\s*([\s\S]+)$/.exec(part) ?? []
          if (!name) continue
          const strong = /!important/.test(value)
          for (const [side, what] of valuesOf(name, value.trim())) says.set(`${side}${strong ? ' !' : ''}`, what)
        }
        if (says.size > 0)
          for (const selector of cut(head, /,/)) {
            const weight = weightOf(selector).join('.')
            for (const one of branches(selector)) {
              const steps = cut(one, /[\s>+~]/).map(stepOf)
              const last = steps.pop()
              if (last) rules.push({ file, line: at, selector: selector.replace(/\s+/g, ' '), weight, last, around: [...new Set(steps.flatMap((step) => step.classes))], root: steps.filter((step) => step.tag === 'html' || step.states.includes('root')), says, ranges: rangesOf(outer) })
            }
          }
      }
    }
    from = index + 1
  }
}

// ---- 2. The parts: which classes stand on one element, and which around it -----------------------------------------------------------

const names = [...new Set(rules.flatMap((rule) => [...rule.last.classes, ...rule.around]))].sort()
const number = new Map(names.map((name, at) => [name, at]))
/**
 * What may stand on an element: all of it, and which two at one time. `~name` is only sometimes there. A name that begins with @ is handed in, and
 * each use of the part says what it is: `className`, a word that makes a class (`size-${size}`), a mark (`block && 'block'`).
 */
const NOTHING = { all: new Set(), pairs: new Set() }
const pairOf = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`)
const either = (...some) => {
  const real = some.filter((one) => one.all.size > 0)
  return real.length === 0 ? NOTHING : real.length === 1 ? real[0] : { all: new Set(real.flatMap((one) => [...one.all])), pairs: new Set(real.flatMap((one) => [...one.pairs])) }
}
const both = (a, b) => {
  if (a.all.size === 0) return b
  if (b.all.size === 0) return a
  const out = { all: new Set([...a.all, ...b.all]), pairs: new Set([...a.pairs, ...b.pairs]) }
  // What a part wears only sometimes, for a reason of its own, says nothing about a class that is handed in: which goes with which is not known.
  for (const one of a.all) for (const other of b.all) if (one !== other && !(one[0] === '~' && other[0] === '@') && !(one[0] === '@' && other[0] === '~')) out.pairs.add(pairOf(one, other))
  return out
}
const worn = (text) => text.split(/\s+/).filter((name) => number.has(name)).reduce((all, name) => both(all, { all: new Set([name]), pairs: new Set() }), NOTHING)
/** Only sometimes there. */
const maybe = (some) => {
  const mark = (name) => (/^[@~]/.test(name) ? name : `~${name}`)
  return { all: new Set([...some.all].map(mark)), pairs: new Set([...some.pairs].map((pair) => pairOf(...pair.split('|').map(mark)))) }
}
/** `fw-due-${tone}`: one of the names that begin so. A beginning that fits more than a dozen (`fw-plate-${door}`) says nothing. */
const beginning = (begin, end) => {
  const some = names.filter((name) => name.length > begin.length + end.length && name.startsWith(begin) && name.endsWith(end))
  return some.length > 12 ? [] : some
}
const like = (begin, end) => either(...beginning(begin, end).map((name) => ({ all: new Set([`~${name}`]), pairs: new Set() })))

const parsed = new Map()
for (const file of files.filter((one) => !one.endsWith('.css'))) {
  const text = read(file)
  if (file.endsWith('.ts') && !/\b(fw|nds)-|\bfrom\s*['"]/.test(text)) continue
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const from = { file, taken: new Map(), parts: new Map(), given: new Map(), passedOn: [] }
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement)) {
      const to = statement.importClause?.isTypeOnly ? null : target(file, statement.moduleSpecifier.text)
      const { name, namedBindings } = statement.importClause ?? {}
      if (to && name) from.taken.set(name.text, [to, 'default'])
      if (to && namedBindings && ts.isNamedImports(namedBindings)) for (const one of namedBindings.elements) from.taken.set(one.name.text, [to, (one.propertyName ?? one.name).text])
    } else if (ts.isExportDeclaration(statement)) {
      const to = statement.moduleSpecifier ? target(file, statement.moduleSpecifier.text) : null
      if (!statement.exportClause) to && from.passedOn.push(to)
      else if (ts.isNamedExports(statement.exportClause)) for (const one of statement.exportClause.elements) from.given.set(one.name.text, to ? [to, (one.propertyName ?? one.name).text] : (one.propertyName ?? one.name).text)
    } else if (ts.isVariableStatement(statement)) {
      for (const declared of statement.declarationList.declarations) if (ts.isIdentifier(declared.name) && declared.initializer) from.parts.set(declared.name.text, declared.initializer)
    } else if (ts.isFunctionDeclaration(statement) || ts.isExportAssignment(statement) || ts.isClassDeclaration(statement)) {
      const name = (!ts.isExportAssignment(statement) && statement.name?.text) || 'default'
      from.parts.set(name, ts.isExportAssignment(statement) ? statement.expression : statement)
      if (ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some((mark) => mark.kind === ts.SyntaxKind.DefaultKeyword)) from.given.set('default', name)
    }
  }
  parsed.set(file, from)
}
/** Where a name of a file is written: [file, part]. */
function origin(file, name, depth = 0) {
  const from = parsed.get(file)
  if (!from || depth > 10) return null
  if (from.parts.has(name)) return [file, name]
  if (from.taken.has(name)) return origin(...from.taken.get(name), depth + 1)
  const one = from.given.get(name)
  if (one) return Array.isArray(one) ? origin(one[0], one[1], depth + 1) : one === name ? null : origin(file, one, depth + 1)
  for (const other of from.passedOn) {
    const found = origin(other, name, depth + 1)
    if (found) return found
  }
  return null
}

const elements = [] // [what it wears, what the elements around it wear, its tag; '?' when it is not known]
const usesOf = new Map() // `file#part` → what each use hands in: prop → { names } for a class, { words } for a text, {} for the rest
const otherwise = new Map() // `file#part#prop` → the words that stand there when nothing is handed in
const handedIn = (part, prop, how = '', begin = '', end = '') => ({ all: new Set([`@${[part, prop, how, begin, end].join('\u0001')}`]), pairs: new Set() })
const elsewhere = new Map() // what a node of another part says, kept: it is asked for often
const strip = (node) => {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node))) node = node.expression
  return node
}
/** The texts that an expression can be: `'lg'`, `wide ? 'lg' : 'md'`. */
const wordsOf = (node) => {
  node = strip(node)
  if (!node) return []
  if (ts.isJsxExpression(node)) return wordsOf(node.expression)
  if (ts.isStringLiteralLike(node)) return [node.text]
  if (ts.isConditionalExpression(node)) return [...wordsOf(node.whenTrue), ...wordsOf(node.whenFalse)]
  return []
}
for (const [file, from] of parsed)
  for (const [name, start] of from.parts) {
    const key = `${file}#${name}`
    // what each name inside this part stands for: a value of its own, or something handed in
    const inside = new Map()
    const note = (called, what) => inside.set(called, [...(inside.get(called) ?? []), what])
    const given = (pattern) => {
      if (ts.isIdentifier(pattern)) note(pattern.text, { props: true })
      else if (ts.isObjectBindingPattern(pattern)) for (const one of pattern.elements) if (ts.isIdentifier(one.name)) {
        const prop = (one.propertyName ?? one.name).getText()
        note(one.name.text, { prop, otherwise: one.initializer })
        if (one.initializer) otherwise.set(`${key}#${prop}`, wordsOf(one.initializer))
      }
    }
    const scan = (node) => {
      if (ts.isParameter(node)) given(node.name)
      if (ts.isVariableDeclaration(node) && node.initializer) {
        if (ts.isIdentifier(node.name)) note(node.name.text, { value: node.initializer })
        else if (ts.isObjectBindingPattern(node.name) && ts.isIdentifier(node.initializer) && inside.get(node.initializer.text)?.some((one) => one.props)) given(node.name)
      }
      ts.forEachChild(node, scan)
    }
    scan(start)

    /** The prop that an expression is, if it is one: `size`, `props.size`. */
    const propOf = (node) => {
      node = strip(node)
      if (node && ts.isIdentifier(node)) return inside.get(node.text)?.length === 1 ? inside.get(node.text)[0].prop : undefined
      if (node && ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && inside.get(node.expression.text)?.some((one) => one.props)) return node.name.text
      return undefined
    }
    const here = new Map()
    const evaluate = (node, depth = 0, at = { inside, file }) => {
      node = strip(node)
      if (!node || depth > 12) return NOTHING
      const kept = at.inside === inside ? here : elsewhere
      if (!kept.has(node)) {
        kept.set(node, NOTHING) // a name that leads back to itself says nothing new
        kept.set(node, valueOf(node, depth, at))
      }
      return kept.get(node)
    }
    /** `block && 'block'`: there when the use of the part has the mark. */
    const when = (mark, what, at, go) => {
      const prop = at.inside === inside ? propOf(mark) : undefined
      const text = strip(what)
      return prop && ts.isStringLiteralLike(text) && number.has(text.text.trim()) ? handedIn(key, prop, 'mark', text.text.trim()) : maybe(go(what))
    }
    const valueOf = (node, depth, at) => {
      const go = (one) => evaluate(one, depth + 1, at)
      if (ts.isStringLiteralLike(node)) return worn(node.text)
      if (ts.isJsxExpression(node)) return go(node.expression)
      if (ts.isTemplateExpression(node)) {
        let all = worn(node.head.text.replace(/\S+$/, ''))
        let begin = /\S*$/.exec(node.head.text)[0]
        for (const span of node.templateSpans) {
          const end = /^\S*/.exec(span.literal.text)[0]
          const rest = span.literal.text.slice(end.length)
          const inner = go(span.expression)
          const prop = at.inside === inside ? propOf(span.expression) : undefined
          all = both(all, begin || end ? (prop ? handedIn(key, prop, '', begin, end) : like(begin, end)) : inner)
          begin = /\S*$/.exec(rest)[0]
          all = both(all, worn(rest.replace(/\S+$/, '')))
        }
        return all
      }
      if (ts.isConditionalExpression(node)) {
        const rest = strip(node.whenFalse)
        return ts.isStringLiteralLike(rest) && rest.text === '' ? when(node.condition, node.whenTrue, at, go) : either(maybe(go(node.whenTrue)), maybe(go(rest)))
      }
      if (ts.isBinaryExpression(node)) {
        const how = node.operatorToken.kind
        if (how === ts.SyntaxKind.AmpersandAmpersandToken) return when(node.left, node.right, at, go)
        if (how === ts.SyntaxKind.BarBarToken || how === ts.SyntaxKind.QuestionQuestionToken) return either(go(node.left), go(node.right))
        return how === ts.SyntaxKind.PlusToken ? both(go(node.left), go(node.right)) : NOTHING
      }
      if (ts.isArrayLiteralExpression(node)) return node.elements.map(go).reduce(both, NOTHING)
      if (ts.isObjectLiteralExpression(node)) return node.properties.map((one) => (ts.isPropertyAssignment(one) ? either(go(one.initializer), ts.isStringLiteralLike(one.name) ? worn(one.name.text) : NOTHING) : NOTHING)).reduce((all, one) => either(all, one), NOTHING)
      if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
        const base = strip(node.expression)
        if (ts.isIdentifier(base) && at.inside === inside && inside.get(base.text)?.some((one) => one.props) && ts.isPropertyAccessExpression(node)) return handedIn(key, node.name.text)
        return go(base)
      }
      if (ts.isCallExpression(node)) {
        if (ts.isPropertyAccessExpression(node.expression)) return go(node.expression.expression)
        const to = ts.isIdentifier(node.expression) ? origin(at.file, node.expression.text) : null
        const made = to && parsed.get(to[0]).parts.get(to[1])
        const passed = node.arguments.map(go).reduce(both, NOTHING)
        return made ? both(passed, returned(made, to[0], depth + 1)) : passed
      }
      if (ts.isIdentifier(node)) {
        const own = at.inside.get(node.text)
        if (own) return either(...own.map((one) => (one.value ? go(one.value) : one.prop && at.inside === inside ? handedIn(key, one.prop) : NOTHING)))
        const to = origin(at.file, node.text)
        const made = to && parsed.get(to[0]).parts.get(to[1])
        return made && !ts.isFunctionLike(made) && !ts.isClassDeclaration(made) ? evaluate(made, depth + 1, { inside: new Map(), file: to[0] }) : NOTHING
      }
      if (ts.isFunctionLike(node)) return returned(node, at.file, depth + 1, at.inside)
      return NOTHING
    }
    /** What a function gives back. */
    const returned = (made, home, depth, there = new Map()) => {
      const body = strip(made)
      if (!body || !ts.isFunctionLike(body) || !body.body) return NOTHING
      if (!ts.isBlock(body.body)) return evaluate(body.body, depth, { inside: there, file: home })
      const out = []
      const look = (node) => {
        if (ts.isReturnStatement(node) && node.expression) out.push(evaluate(node.expression, depth, { inside: there, file: home }))
        else if (!ts.isFunctionLike(node)) ts.forEachChild(node, look)
      }
      look(body.body)
      return either(...out)
    }

    const CLASS = /class(Name|es)?$/i
    const visit = (node, frames) => {
      if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
        const opening = ts.isJsxElement(node) ? node.openingElement : node
        const tag = opening.tagName.getText()
        const to = /^[A-Z]/.test(tag) ? origin(file, tag) : null
        let wears = NOTHING
        const others = []
        const use = new Map()
        if (to) usesOf.set(to.join('#'), [...(usesOf.get(to.join('#')) ?? []), use])
        for (const attribute of opening.attributes.properties) {
          if (ts.isJsxAttribute(attribute)) use.set(attribute.name.getText(), attribute.initializer ? { words: wordsOf(attribute.initializer) } : {})
          if (!ts.isJsxAttribute(attribute) || !attribute.initializer) others.push(attribute)
          else if (CLASS.test(attribute.name.getText())) {
            const what = evaluate(attribute.initializer)
            use.set(attribute.name.getText(), { names: what.all })
            if (!to) elements.push([what, frames, /^[a-z]/.test(tag) ? tag : '?'])
            else elements.push([what, frames])
            wears = both(wears, what)
          } else others.push(attribute.initializer)
        }
        const next = [...frames, wears.all]
        for (const one of others) ts.isJsxExpression(one) || ts.isJsxSpreadAttribute(one) ? one.expression && visit(one.expression, next) : undefined
        if (ts.isJsxElement(node)) for (const child of node.children) visit(child, next)
        return
      }
      if (ts.isPropertyAssignment(node) && CLASS.test(node.name.getText().replace(/['"]/g, ''))) {
        elements.push([evaluate(node.initializer), frames, '?'])
        return
      }
      ts.forEachChild(node, (child) => visit(child, frames))
    }
    visit(start, [])
  }

// What is handed in, followed to the end.
const meant = new Map()
/** The classes that a handed-in name is in one use of its part; undefined when the use does not tell. */
function inUse(name, use) {
  const [part, prop, how, begin, end] = name.slice(1).split('\u0001')
  const given = use?.get(prop)
  if (how === 'mark') return use ? (given ? [begin] : []) : undefined
  if (given?.names) return [...given.names].flatMap(plain)
  const words = given ? given.words : (otherwise.get(`${part}#${prop}`) ?? (use ? [''] : undefined))
  return words?.length ? words.flatMap((word) => `${begin}${word}${end}`.split(/\s+/)).filter((one) => number.has(one)) : undefined
}
/** The classes that a name stands for, in all uses together. What no use tells is every name that it can be. */
function plain(name) {
  if (name[0] === '~') return [name.slice(1)]
  if (name[0] !== '@') return [name]
  if (!meant.has(name)) {
    meant.set(name, []) // a part that uses itself says nothing new
    const [part, , how, begin, end] = name.slice(1).split('\u0001')
    const all = (usesOf.get(part) ?? [undefined]).flatMap((use) => inUse(name, use) ?? (how === 'mark' ? [begin] : begin || end ? beginning(begin, end) : []))
    meant.set(name, [...new Set(all)])
  }
  return meant.get(name)
}
const partOf = (name) => (name[0] === '@' ? name.slice(1).split('\u0001')[0] : undefined)
const together = names.map(() => new Set())
const around = names.map(() => new Set())
const tags = names.map(() => new Set())
for (const [what, frames, tag] of elements) {
  if (tag) for (const name of what.all) for (const one of plain(name)) tags[number.get(one)].add(tag)
  const outer = [...new Set(frames.flatMap((frame) => [...frame]).flatMap(plain))].map((name) => number.get(name))
  for (const name of what.all) if (!name.startsWith('@')) for (const one of outer) around[number.get(name.replace('~', ''))].add(one)
  for (const pair of what.pairs) {
    const [a, b] = pair.split('|')
    const join = (some, others) => {
      for (const one of some) for (const other of others) if (one !== other) together[number.get(one)].add(number.get(other)) && together[number.get(other)].add(number.get(one))
    }
    // Two that are handed in stand together only when one and the same use hands them in.
    if (partOf(a) && partOf(a) === partOf(b)) for (const use of usesOf.get(partOf(a)) ?? []) join(inUse(a, use) ?? [], inUse(b, use) ?? [])
    else join(plain(a), plain(b))
  }
}

// ---- 3. Two rules, two files, one element, equally strong ----------------------------------------------------------------------------

/** The office, the floor and the portal are three doors: no page of one loads a stylesheet of another. */
const doorOf = (file) => new RegExp(`^${WEB}/(floor|areas|portal)/`).exec(file)?.[1]
const twoDoors = (a, b) => doorOf(a) !== undefined && doorOf(b) !== undefined && doorOf(a) !== doorOf(b)
const isMark = (name) => !/^(fw|nds|ag)-/.test(name) // `is-late`, `sm`: says nothing about whose element it is
const byClass = new Map()
for (const rule of rules) for (const name of rule.last.classes) byClass.set(name, [...(byClass.get(name) ?? []), rule])
const meets = (a, b) => a === b || together[number.get(a)].has(number.get(b))
const standsIn = (one, outer) => around[number.get(one)].has(number.get(outer))
function onOneElement(a, b) {
  if (a.last.after !== b.last.after || (a.last.tag && b.last.tag && a.last.tag !== b.last.tag)) return false
  if (apart(a.ranges, b.ranges)) return false
  if (a.last.holds || b.last.holds) return false // `:has(.x)`: what is inside is not known here
  for (const [name, value] of a.last.marks) if (value !== undefined && b.last.marks.get(name) !== undefined && b.last.marks.get(name) !== value) return false
  const refused = (one, other) => one.last.without.some((not) => (/^\.[\w-]+$/.test(not) && other.last.classes.includes(not.slice(1))) || other.last.states.includes(not.replace(/^:/, '')) || (/^\[[\w-]+\]$/.test(not) && other.last.marks.has(not.slice(1, -1))))
  if (refused(a, b) || refused(b, a)) return false
  // `:root.dark` and `:root:not(.dark)`
  const other = (one, two) => one.root.some((step) => two.root.some((root) => step.without.some((not) => root.classes.includes(not.slice(1)))))
  if (other(a, b) || other(b, a)) return false
  if (!a.last.classes.every((one) => b.last.classes.every((other) => meets(one, other)))) return false
  const own = [...new Set([...a.last.classes, ...b.last.classes])].filter((name) => !isMark(name))
  if (own.length === 0 || ![...a.last.partly, ...b.last.partly].every((some) => own.some((name) => name.includes(some)))) return false
  // All that one asks for the other asks for too, and it stands inside the same part: where the longer one fits, both do.
  const within = (one, longer) => one.around.length > 0 && one.around.every((name) => longer.around.includes(name)) && one.last.classes.every((name) => longer.last.classes.includes(name))
  if (within(a, b) || within(b, a)) return true
  const outer = [a.around, b.around].map((all) => all.filter((name) => !isMark(name)))
  if (outer.some((all) => all.length > 0) && !own.some((name) => name.startsWith('fw-'))) return false // a button of the design system stands everywhere
  if (!own.every((one) => outer.every((all) => all.every((name) => standsIn(one, name))))) return false
  return outer[0].every((one) => outer[1].every((other) => meets(one, other) || standsIn(one, other) || standsIn(other, one)))
}
const stronger = (a, b) => a.split('.').map(Number).reduce((found, count, at) => found || Math.sign(count - Number(b.split('.')[at])), 0) > 0
/** `span.fw-x`: every element with that class is a span. */
const isOn = ({ tag, classes }) => tag === '' || classes.some((name) => tags[number.get(name)].size === 1 && tags[number.get(name)].has(tag))
/** A third rule that is stronger than both, for the same element and at least the same widths, has settled it: the order says nothing any more. */
function settled(a, b, property) {
  const classes = new Set([...a.last.classes, ...b.last.classes])
  const states = new Set([...a.last.states, ...b.last.states])
  return [...classes].some((name) =>
    byClass.get(name)?.some(
      (rule) =>
        rule.says.has(property) && rule.around.length === 0 && rule.last.after === a.last.after && !rule.last.holds && rule.last.without.length === 0 && rule.last.marks.size === 0 && isOn(rule.last) &&
        rule.last.classes.every((one) => classes.has(one)) && rule.last.states.every((one) => states.has(one)) && stronger(rule.weight, a.weight) &&
        covers(rule.ranges, a.ranges, b.ranges),
    ),
  )
}
const faults = new Map()
for (const rule of rules)
  for (const name of rule.last.classes)
    for (const near of [name, ...[...together[number.get(name)]].map((at) => names[at])])
      for (const other of byClass.get(near) ?? []) {
        if (other.file <= rule.file || other.weight !== rule.weight || twoDoors(rule.file, other.file)) continue
        const what = [...rule.says].filter(([property, value]) => other.says.has(property) && other.says.get(property) !== value && !settled(rule, other, property)).map(([property]) => property)
        if (what.length === 0 || !onOneElement(rule, other)) continue
        faults.set(`${rule.file}:${rule.line} ${rule.selector}\n${other.file}:${other.line} ${other.selector}`, { a: { file: rule.file, line: rule.line, selector: rule.selector }, b: { file: other.file, line: other.line, selector: other.selector }, says: what.map((property) => [property.replace(' !', ''), rule.says.get(property), other.says.get(property)]) })
      }

const found = [...faults.values()]
if (args.includes('--json')) console.log(JSON.stringify(found, null, 1))
else if (found.length === 0) console.log(`check-css-order: ok (${rules.length} rules, ${elements.length} elements; no look hangs on the order of the stylesheets)`)
else {
  console.error(`check-css-order: ${found.length} pair(s) of rules stand on one element, equally strong, in two files: which one wins changes from build to build\n`)
  for (const { a, b, says } of found) console.error(`  ${a.file}:${a.line}  ${a.selector}\n  ${b.file}:${b.line}  ${b.selector}\n      ${says.slice(0, 4).map(([property, one, other]) => `${property}: ${one} / ${other}`).join('; ')}\n`)
  console.error('Give the rule that is meant one class more: say on what it stands (`.fw-hint.fw-late`). See the head of this file.')
}
process.exitCode = found.length > 0 ? 1 : 0
