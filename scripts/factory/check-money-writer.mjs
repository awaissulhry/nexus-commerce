#!/usr/bin/env node
/**
 * check-money-writer — RULE: the factory's screens write an amount ONLY through the one money writer, lib/i18n/format.ts
 * (`formatMoney`, `formatLegalMoney`, `formatNumber(…, { style: 'currency' })`, `formatBareMoney`), never by hand (Owner
 * 2026-12-17, N18: "one eye button that hides every amount"). The eye's mask (lib/money-privacy) reads exactly what that writer
 * writes, so an amount built by hand is an amount the eye leaves on the screen — and a number with its own decimal mark.
 *
 * In apps/factory-web/src (tests, fixtures, the design labs in src/lib/design and the floor aside — the floor has no eye):
 *   1. no `(x / 100).toFixed(…)` — cents turned into a decimal by hand;
 *   2. no `formatNumber(… / 100 …)` without `style: 'currency'` — a money number with no mark the eye can find (a percent,
 *      `style: 'percent'`, is not money; `Math.round(x * 100) / 100` is a rounding, not cents);
 *   3. no template that glues a number and a currency: `${n} EUR`, `€ ${n}`, `${n} €`, `${n} ${currency}`;
 *   4. no JSX that writes the mark beside a value: `€{n}`, `€ {n}`, `{n} €`, `{n} EUR`.
 * A CSV or export builder (files written for another program, never on a screen) may carry ONE allow comment on the line,
 * or the line above: `// money-writer-allow: <why>`.
 *
 * A ratchet: BASELINE holds the files that build an amount by hand today, with their counts. A file may lose one (lower its
 * count here), never gain one; a file not listed starts at zero. Fix the code; never raise a number to pass.
 *
 * Run: node scripts/factory/check-money-writer.mjs [root]. Exit 1 on any gain, listed as file:line and rule.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const ROOT = process.argv.slice(2).find((arg) => !arg.startsWith('--')) ?? fileURLToPath(new URL('../..', import.meta.url))
const WEB = join(ROOT, 'apps/factory-web/src')
const SKIP_DIRS = new Set(['node_modules', 'generated', '__fixtures__'])
const SKIP_PATHS = ['apps/factory-web/src/lib/design/', 'apps/factory-web/src/floor/', 'apps/factory-web/src/app/(floor)/', 'apps/factory-web/src/lib/i18n/format.ts' /* the writer itself */]
const TEST = /\.(test|spec)\.[cm]?tsx?$/
const FIXTURE = /fixture/i
const SOURCE = /\.tsx?$/
const ALLOW = /\/\/\s*money-writer-allow:\s*\S/
const ALLOW_ABOVE = /^\s*\/\/\s*money-writer-allow:\s*\S/ // a comment line of its own, right above

/** The currency marks a hand-built amount glues on: the symbols and the codes the factory trades in. */
const MARK = String.raw`(?:€|£|US\$|\$|CHF|EUR|USD|GBP|JPY)`
const MARK_BEFORE = new RegExp(String.raw`(?:^|[^\p{L}\p{N}])${MARK}[ \u00a0\u202f]?$`, 'u') // text ending in a mark, then the value
const MARK_AFTER = new RegExp(String.raw`^[ \u00a0\u202f]?(?:€|£|CHF|EUR|USD|GBP|JPY)(?![\p{L}\p{N}])`, 'u') // the value, then text starting with a mark
const CURRENCY = /(?:^|\.)(?:currency|currencyCode)$/i
const GAP = /^[ \u00a0\u202f]?$/

/**
 * The files that build an amount by hand today (N18, 2026-12-17), with their counts: mostly the CSV builders of a list
 * (`(minor / 100).toFixed(2)` beside a currency column), the plain decimal that opens a money field, and a few screen texts
 * the eye still hides through their currency mark (options' "+35,00 EUR"). A file may lose one, never gain one.
 */
const BASELINE = {
'apps/factory-web/src/areas/finance/_shared/model.ts': 1,
  'apps/factory-web/src/areas/finance/bank/model.ts': 1,
  'apps/factory-web/src/areas/finance/costing/model.ts': 1,
  'apps/factory-web/src/areas/finance/costing/ppv/model.ts': 1,
  'apps/factory-web/src/areas/finance/costing/variances/model.ts': 1,
  'apps/factory-web/src/areas/finance/margins/model.ts': 1,
  'apps/factory-web/src/areas/finance/payables/record/view/RecordTabs.tsx': 1,
  'apps/factory-web/src/areas/finance/payments/list/view/PaymentsListView.tsx': 2,
  'apps/factory-web/src/areas/finance/receivables/credit/model.ts': 1,
  'apps/factory-web/src/areas/finance/receivables/model.ts': 1,
  'apps/factory-web/src/areas/home/reports/model.ts': 1,
  'apps/factory-web/src/areas/planning/mrp/PlanPage.tsx': 1,
  'apps/factory-web/src/areas/plant/_shared/model.ts': 2,
  'apps/factory-web/src/areas/plant/ppe/model.ts': 1,
  'apps/factory-web/src/areas/plant/risk/model.ts': 1,
  'apps/factory-web/src/areas/production/scrap/model.ts': 1,
  'apps/factory-web/src/areas/products/options/model.ts': 2,
  'apps/factory-web/src/areas/products/styles/cost/typed/model.ts': 1,
  'apps/factory-web/src/areas/purchasing/claims/list/ClaimsPage.tsx': 2,
  'apps/factory-web/src/areas/purchasing/claims/model.ts': 1,
  'apps/factory-web/src/areas/purchasing/orders/list/OrdersPage.tsx': 1,
  'apps/factory-web/src/areas/purchasing/requests/RequestsPage.tsx': 1,
  'apps/factory-web/src/areas/purchasing/subcontracting/list/SubcontractingPage.tsx': 2,
  'apps/factory-web/src/areas/quality/complaints/model.ts': 1,
  'apps/factory-web/src/areas/quality/defects/model.ts': 1,
  'apps/factory-web/src/areas/quality/ncr/list/view-model.ts': 1,
  'apps/factory-web/src/areas/sales/customers/terms/model.ts': 1,
  'apps/factory-web/src/areas/sales/inquiries/model.ts': 1,
  'apps/factory-web/src/areas/sales/orders/model.ts': 1,
  'apps/factory-web/src/areas/sales/returns/model.ts': 2,
  'apps/factory-web/src/areas/warehouse/counts/list/CountsPage.tsx': 1,
  'apps/factory-web/src/areas/warehouse/moves/MovesPage.tsx': 1,
  'apps/factory-web/src/areas/warehouse/receipts/list/ReceiptsPage.tsx': 1,
  'apps/factory-web/src/areas/warehouse/shipments/model.ts': 1,
  'apps/factory-web/src/areas/warehouse/stock/StockPage.tsx': 1,
  'apps/factory-web/src/links/pay/view/PayView.tsx': 1,
  'apps/factory-web/src/portal/customer/orders/OrderPage.tsx': 2,
}

const posix = (path) => path.split(sep).join('/')
const found = new Map()

function files(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) || FIXTURE.test(entry.name) ? [] : files(path)
    return SOURCE.test(entry.name) && !TEST.test(entry.name) && !FIXTURE.test(entry.name) && !entry.name.endsWith('.d.ts') ? [path] : []
  })
}

const strip = (node) => {
  let at = node
  while (ts.isParenthesizedExpression(at) || ts.isAsExpression(at) || ts.isNonNullExpression(at)) at = at.expression
  return at
}
/** `Math.round(x * 100)`: a rounding to two places, not cents turned into a decimal. */
const rounding = (node) => {
  const at = strip(node)
  return ts.isCallExpression(at) && /^Math\.(?:round|floor|ceil|trunc)$/.test(at.expression.getText())
}
/** `x / 100` (the cents into a decimal). */
const byHundred = (node) => {
  const at = strip(node)
  return ts.isBinaryExpression(at) && at.operatorToken.kind === ts.SyntaxKind.SlashToken && ts.isNumericLiteral(strip(at.right)) && Number(strip(at.right).text) === 100 && !rounding(at.left)
}
const holdsByHundred = (node) => {
  let hit = false
  const walk = (at) => {
    if (hit) return
    if (byHundred(at)) hit = true
    else ts.forEachChild(at, walk)
  }
  walk(node)
  return hit
}
/** `style: 'currency'` (the writer's mark) or `style: 'percent'` (a percent, `/ 100` makes it a fraction: not money). */
const isWrittenStyle = (options) =>
  options !== undefined &&
  ts.isObjectLiteralExpression(strip(options)) &&
  strip(options).properties.some((property) => ts.isPropertyAssignment(property) && property.name.getText() === 'style' && ts.isStringLiteralLike(property.initializer) && ['currency', 'percent'].includes(property.initializer.text))
/** A currency code read from data: `currency`, `row.currency`, `row.currency ?? ''`. */
const currencyValue = (node) => {
  let at = strip(node)
  while (ts.isBinaryExpression(at) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(at.operatorToken.kind)) at = strip(at.left)
  return CURRENCY.test(at.getText())
}

function scan(path) {
  const file = posix(relative(ROOT, path))
  if (SKIP_PATHS.some((skip) => file.startsWith(skip))) return
  const text = readFileSync(path, 'utf8')
  if (!/\/\s*100\b|€|£|\$|CHF|EUR|USD|GBP|JPY|currency/i.test(text)) return
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const lines = text.split('\n')
  const note = (node, rule) => {
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line
    if (ALLOW.test(lines[line] ?? '') || ALLOW_ABOVE.test(lines[line - 1] ?? '')) return
    const list = found.get(file) ?? []
    list.push(`${file}:${line + 1}  ${rule}`)
    found.set(file, list)
  }
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      // 1. (x / 100).toFixed(…)
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'toFixed' && byHundred(callee.expression)) note(node, '(x / 100).toFixed(…): write it with formatMoney / formatBareMoney')
      // 2. formatNumber(… / 100 …) without style: 'currency'
      if (ts.isIdentifier(callee) && callee.text === 'formatNumber' && node.arguments[0] && holdsByHundred(node.arguments[0]) && !isWrittenStyle(node.arguments[2]))
        note(node, "formatNumber(… / 100 …) without style: 'currency': write it with formatMoney / formatBareMoney")
    }
    // 3. a template gluing a number and a currency
    if (ts.isTemplateExpression(node)) {
      const pieces = [node.head.text, ...node.templateSpans.flatMap((span) => [span.expression, span.literal.text])]
      for (let at = 1; at < pieces.length; at += 2) {
        const before = pieces[at - 1]
        const value = pieces[at]
        const after = pieces[at + 1]
        const next = pieces[at + 2]
        const glued =
          MARK_BEFORE.test(before) ||
          MARK_AFTER.test(after) ||
          (next !== undefined && GAP.test(after) && (currencyValue(value) || currencyValue(next)) && currencyValue(value) !== currencyValue(next))
        if (glued) {
          note(value, 'a template that glues a number and a currency: write it with formatMoney')
          break
        }
      }
    }
    // 4. JSX writing the mark beside a value
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
      const children = node.children
      for (let at = 0; at < children.length; at += 1) {
        const child = children[at]
        if (!ts.isJsxExpression(child) || !child.expression) continue
        const before = children[at - 1]
        const after = children[at + 1]
        if ((before && ts.isJsxText(before) && MARK_BEFORE.test(before.text)) || (after && ts.isJsxText(after) && MARK_AFTER.test(after.text))) {
          note(child, 'JSX that writes a currency mark beside a value: write it with formatMoney')
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}

for (const path of files(WEB)) scan(path)

const gains = []
const lower = []
for (const [file, list] of [...found].sort(([a], [b]) => a.localeCompare(b))) {
  const allowed = BASELINE[file] ?? 0
  if (list.length > allowed) gains.push({ file, list, allowed })
  else if (list.length < allowed) lower.push(`${file}: ${list.length} (baseline ${allowed}) — lower its number in BASELINE`)
}
for (const [file, allowed] of Object.entries(BASELINE)) if (!found.has(file)) lower.push(`${file}: 0 (baseline ${allowed}) — remove it from BASELINE`)

const total = [...found.values()].reduce((sum, list) => sum + list.length, 0)
if (process.argv.includes('--list')) for (const [file, list] of found) console.log(`  '${file}': ${list.length},`)
for (const line of lower) console.log(`note  ${line}`)
if (gains.length > 0) {
  console.error(`check-money-writer: ${gains.length} file(s) build an amount by hand beyond the baseline:`)
  for (const { file, list, allowed } of gains) {
    console.error(`  ${file}: ${list.length} (baseline ${allowed})`)
    for (const hit of list) console.error(`    ${hit}`)
  }
  process.exit(1)
}
console.log(`check-money-writer: ok (${total} amount(s) built by hand in ${found.size} baseline file(s); no file gained one)`)
