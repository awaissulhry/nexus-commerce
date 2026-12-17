#!/usr/bin/env node
/**
 * check-row-actions — RULE: the column of a grid that holds a row's buttons is the design system's `actionsColumn`
 * (`@nexus/ui/grid`), never one drawn by hand (Owner 2026-12-17, N12: "all the button columns … pinned to the right …
 * proper width for the button so that it's never cropped again"). `actionsColumn` pins the column right, measures its own
 * buttons in every language and density (packages/ui/src/grid/renderers/actionsFit.ts), never lets a width, a resize, a
 * saved layout or Customise cut or hide it. A width chosen by hand is the guess that cut "Acti…", "✓ Conferma" and a
 * 44 px ⋯ in a 56 px column.
 *
 * In apps/factory-web/src (tests and the design labs in src/lib/design aside):
 *   1. No column object with `colId` 'more', 'actions', 'act' or 'menu' (the hand-made button column's names), and no
 *      call of a page's own column helper (`column('actions', …)`, `col('more', …)`) with one of these names.
 *   2. No `pinned: 'right'` written by hand: only `actionsColumn` pins a column right, save a data column ALLOW names (the lines grid's 4 price columns, the returns sheet's 3).
 *   3. An object that spreads `actionsColumn(…)` sets none of colId, width, minWidth, maxWidth, flex, pinned, lockPinned,
 *      hide, resizable (the size and the place are the design system's).
 *   4. The last column of a column array (a list of objects with `colId` or `headerName`) is not a hand-made column whose
 *      cell (`cellRenderer`, a name declared in the same file) draws a `<Menu>`, `<Button>` or `<button>`.
 * There is no baseline: the target is zero. ALLOW names the few data columns that only share a name, hold a value with a control, or sit pinned right beside the ⋯ (approved design).
 *
 * Run: node scripts/factory/check-row-actions.mjs [root]. Exit 1 on any violation, listed as file:line and rule.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const ROOT = process.argv[2] ?? fileURLToPath(new URL('../..', import.meta.url))
const WEB = join(ROOT, 'apps/factory-web/src')
const SKIP_DIRS = new Set(['node_modules', 'generated', '__fixtures__'])
const SKIP_PATHS = ['apps/factory-web/src/lib/design/']
const TEST = /\.(test|spec)\.[cm]?tsx?$/
const SOURCE = /\.tsx?$/
const BUTTON_IDS = new Set(['more', 'actions', 'act', 'menu'])
const FORBIDDEN_ON_ACTIONS = new Set(['colId', 'width', 'minWidth', 'maxWidth', 'flex', 'pinned', 'lockPinned', 'hide', 'resizable'])
const BUTTON_TAGS = new Set(['Menu', 'Button', 'button'])
/** Data columns, not the row's buttons: they only share a name with the button column, or hold a value with a control in it. `path|colId`. */
const ALLOW = new Set([
  'apps/factory-web/src/areas/quality/capa/list/view/CapaListView.tsx|actions', // the number of CAPA actions, a number
  'apps/factory-web/src/areas/plant/incidents/view/IncidentsView.tsx|actions', // the incident's actions, words
  'apps/factory-web/src/areas/planning/leather/view/ProtectorsSection.tsx|substitute', // "none in stock" or "2 others in stock" under "Substitute": a value; its button is always held (not certified for the style)
  'apps/factory-web/src/lib/lines-grid/draft/DraftLinesGrid.tsx|price:brand', // approved design: prices beside the ⋯
  'apps/factory-web/src/lib/lines-grid/draft/DraftLinesGrid.tsx|price:same', // approved design: prices beside the ⋯
  'apps/factory-web/src/lib/lines-grid/draft/DraftLinesGrid.tsx|price:factory', // approved design: prices beside the ⋯
  'apps/factory-web/src/lib/lines-grid/draft/DraftLinesGrid.tsx|price:total', // approved design: prices beside the ⋯
  'apps/factory-web/src/lib/returns-grid/view/ReturnsGridView.tsx|brand', // approved design: the two amounts and Same? beside the ⋯
  'apps/factory-web/src/lib/returns-grid/view/ReturnsGridView.tsx|same', // approved design: the two amounts and Same? beside the ⋯
  'apps/factory-web/src/lib/returns-grid/view/ReturnsGridView.tsx|factory', // approved design: the two amounts and Same? beside the ⋯
])

const posix = (path) => path.split(sep).join('/')
const violations = []

function files(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : files(path)
    return SOURCE.test(entry.name) && !TEST.test(entry.name) && !entry.name.endsWith('.d.ts') ? [path] : []
  })
}

const nameOf = (property) => {
  const name = property.name
  if (!name) return undefined
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text
  return undefined
}
const unwrap = (node) => {
  let n = node
  while (n && (ts.isAsExpression(n) || ts.isSatisfiesExpression?.(n) || ts.isParenthesizedExpression(n) || ts.isTypeAssertionExpression?.(n))) n = n.expression
  return n
}
const stringOf = (node) => {
  const n = unwrap(node)
  return n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : undefined
}
const propertyOf = (object, key) => object.properties.find((p) => ts.isPropertyAssignment(p) && nameOf(p) === key)
const isActionsCall = (node) => {
  const n = unwrap(node)
  if (!n || !ts.isCallExpression(n)) return false
  const callee = n.expression
  return (ts.isIdentifier(callee) && callee.text === 'actionsColumn') || (ts.isPropertyAccessExpression(callee) && callee.name.text === 'actionsColumn')
}
/** A page's own column helper: `column('id', header, Renderer, …)` or `col(…)`. */
const LOCAL_HELPERS = new Set(['column', 'col'])
const localColumnCall = (node) => {
  const n = unwrap(node)
  return n && ts.isCallExpression(n) && ts.isIdentifier(n.expression) && LOCAL_HELPERS.has(n.expression.text) ? n : undefined
}
const looksLikeColumn = (node) => {
  if (localColumnCall(node)) return true
  const n = unwrap(node)
  return !!n && ts.isObjectLiteralExpression(n) && n.properties.some((p) => ts.isPropertyAssignment(p) && (nameOf(p) === 'colId' || nameOf(p) === 'headerName'))
}

/** Does this node (a function, an arrow, a component) draw a <Menu>, <Button> or <button> anywhere inside? */
function drawsButtons(node) {
  let found = false
  const walk = (n) => {
    if (found) return
    if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && ts.isIdentifier(n.tagName) && BUTTON_TAGS.has(n.tagName.text)) {
      found = true
      return
    }
    ts.forEachChild(n, walk)
  }
  walk(node)
  return found
}

/** The last real columns of an array: the last element, or the last of each branch of a spread `...(c ? [a] : [b])`. */
function lastColumns(array) {
  const last = array.elements[array.elements.length - 1]
  if (!last) return []
  if (ts.isSpreadElement(last)) {
    const inner = unwrap(last.expression)
    const branches = inner && ts.isConditionalExpression(inner) ? [inner.whenTrue, inner.whenFalse] : [inner]
    return branches.map(unwrap).filter((b) => b && ts.isArrayLiteralExpression(b)).flatMap(lastColumns)
  }
  return [last]
}

for (const file of files(WEB)) {
  const rel = posix(relative(ROOT, file))
  if (SKIP_PATHS.some((prefix) => rel.startsWith(prefix))) continue
  const text = readFileSync(file, 'utf8')
  if (!/colId|pinned|actionsColumn|headerName/.test(text)) continue
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
  const report = (node, rule) => violations.push(`${rel}:${lineOf(node)}  ${rule}`)

  // Names declared in this file (const X = …, function X …) → their declaration, for rule 4.
  const declared = new Map()
  const collect = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) declared.set(n.name.text, n.initializer)
    if (ts.isFunctionDeclaration(n) && n.name) declared.set(n.name.text, n)
    ts.forEachChild(n, collect)
  }
  collect(source)

  const visit = (node) => {
    if (ts.isObjectLiteralExpression(node)) {
      // 1. a hand-made button column by its name
      const colId = propertyOf(node, 'colId')
      const id = colId ? stringOf(colId.initializer) : undefined
      const spreadsActions = node.properties.some((p) => ts.isSpreadAssignment(p) && isActionsCall(p.expression))
      if (id && BUTTON_IDS.has(id) && !spreadsActions && !ALLOW.has(`${rel}|${id}`)) report(node, `rule 1: a hand-made button column (colId '${id}'): use actionsColumn from @nexus/ui/grid`)
      // 2. pinned right by hand (a data column ALLOW names may be; a button column's name never)
      const pinned = propertyOf(node, 'pinned')
      const pinAllowed = id !== undefined && !BUTTON_IDS.has(id) && ALLOW.has(`${rel}|${id}`)
      if (pinned && stringOf(pinned.initializer) === 'right' && !pinAllowed) report(pinned, "rule 2: `pinned: 'right'` by hand: only actionsColumn pins a column right")
      // 3. actionsColumn's size and place are its own
      if (spreadsActions) {
        for (const p of node.properties) {
          const key = ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p) ? nameOf(p) : undefined
          if (key && FORBIDDEN_ON_ACTIONS.has(key)) report(p, `rule 3: \`${key}\` set on actionsColumn: its size and place are the design system's`)
        }
      }
    }
    // 1. (b) a page's own column helper called with a button column's name
    const helper = localColumnCall(node)
    if (helper && node === helper) {
      const id = helper.arguments[0] ? stringOf(helper.arguments[0]) : undefined
      if (id && BUTTON_IDS.has(id) && !ALLOW.has(`${rel}|${id}`)) report(node, `rule 1: a hand-made button column (${helper.expression.text}('${id}', …)): use actionsColumn from @nexus/ui/grid`)
    }
    // 4. the last column of a column array draws buttons by hand
    if (ts.isArrayLiteralExpression(node) && node.elements.filter(looksLikeColumn).length >= 2) {
      for (const last of lastColumns(node)) {
        const column = unwrap(last)
        if (!column || isActionsCall(column)) continue
        // `column('id', header, Renderer, …)` alone, or spread into an object: its third argument is the cell.
        const call = localColumnCall(column) ?? (ts.isObjectLiteralExpression(column) ? column.properties.map((p) => (ts.isSpreadAssignment(p) ? localColumnCall(p.expression) : undefined)).find(Boolean) : undefined)
        if (!call && !ts.isObjectLiteralExpression(column)) continue
        if (ts.isObjectLiteralExpression(column) && column.properties.some((p) => ts.isSpreadAssignment(p) && isActionsCall(p.expression))) continue
        const renderer = ts.isObjectLiteralExpression(column) ? propertyOf(column, 'cellRenderer') : undefined
        const target = renderer ? unwrap(renderer.initializer) : call?.arguments[2] ? unwrap(call.arguments[2]) : undefined
        const body = target && ts.isIdentifier(target) ? declared.get(target.text) : target && (ts.isArrowFunction(target) || ts.isFunctionExpression(target)) ? target : undefined
        const id = (ts.isObjectLiteralExpression(column) ? stringOf(propertyOf(column, 'colId')?.initializer) : undefined) ?? (call?.arguments[0] ? stringOf(call.arguments[0]) : undefined) ?? ''
        if (body && drawsButtons(body) && !ALLOW.has(`${rel}|${id}`)) report(column, `rule 4: the last column draws buttons by hand${id ? ` (colId '${id}')` : ''}: use actionsColumn from @nexus/ui/grid`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}

const unique = [...new Set(violations)]
if (unique.length > 0) {
  console.error(`check-row-actions: ${unique.length} button column(s) not drawn by actionsColumn (@nexus/ui/grid):`)
  for (const line of unique) console.error(`  ${line}`)
  process.exit(1)
}
console.log('check-row-actions: every button column is actionsColumn')
