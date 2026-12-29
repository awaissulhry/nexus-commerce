import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * A sum is never cut. "€ 1,927,…" is no sum: on no page of the office, of customers and suppliers, behind a link or on the floor does an element whose
 * class ends its text in "…" hold a formatted amount. Give the sum its own line, or draw it smaller (lib/kpi-tile), instead; a line of words with a sum in
 * it takes `fw-sum-line` beside its own class (lib/sum-line): in a list its column gives it the room, elsewhere it goes on below.
 * It sees a sum that is made where it is drawn (`{money(total)}`) or in a `const` of the same function, and a class that is written there; not
 * `{row.amountText}`, nor a class from a variable.
 */
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const WHOLE = 'fw-sum-line'
/** Here `amount` writes a quantity ("12 pcs"), and a sum is `money`. */
const QUANTITIES = 'areas/quality/ncr/'
const filesOf = (folder: string, end: string): string[] =>
  readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith(end) && !file.includes('.test.'))
    .map((file) => join(folder, file))

/** A list of selectors, cut at its own commas: not at those inside `:is(…)`. */
function selectorsOf(list: string): string[] {
  const out = ['']
  let depth = 0
  for (const sign of list) {
    depth += sign === '(' ? 1 : sign === ')' ? -1 : 0
    if (sign === ',' && depth === 0) out.push('')
    else out[out.length - 1] += sign
  }
  return out.map((one) => one.trim())
}

/** The classes whose text ends in "…" when it has no room, each with the class its parent must have (null: anywhere). */
function cuttingClasses(css: string): Map<string, Set<string | null>> {
  const out = new Map<string, Set<string | null>>()
  for (const [, selectors, body] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/text-overflow:\s*ellipsis/.test(body ?? '')) continue
    for (const selector of selectorsOf(selectors ?? '')) {
      // What is said about others (`:not(…)`, `:has(…)`) names no element of this rule.
      const plain = selector.replace(/:(?:not|has)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, '')
      const under = /^(.*)>\s*(:is\([^()]*\)|[^\s>+~]+)$/.exec(plain)
      const parent = under ? (/\.([a-zA-Z][\w-]*)[^\s>+~]*\s*$/.exec(under[1]!)?.[1] ?? null) : null
      const last = under ? under[2]! : (/(?::is\([^()]*\)|[^\s>+~])+$/.exec(plain)?.[0] ?? '')
      for (const [, name] of last.matchAll(/\.([a-zA-Z][\w-]*)/g)) out.set(name!, (out.get(name!) ?? new Set()).add(parent))
    }
  }
  return out
}

const isAmount = (name: string): boolean => /(money|euro|price|amount|sum)(of|words|text|label)?$/i.test(name) && !/^(set|on|parse|use|is|has|may|read|hide|show)/.test(name)

/** Every element of such a class with an amount in it, as "line class". */
function cutAmounts(source: string, cutting: ReadonlyMap<string, ReadonlySet<string | null>>, quantities = false): string[] {
  const file = ts.createSourceFile('page.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: string[] = []
  const hasAmount = (node: ts.Node): boolean => {
    if (ts.isCallExpression(node)) {
      const called = node.expression
      const name = ts.isIdentifier(called) ? called.text : ts.isPropertyAccessExpression(called) ? called.name.text : ''
      if (isAmount(name) && !(quantities && name === 'amount')) return true
    }
    // A sum that was written a few lines above: `const total = money(…)`, then `{total}`.
    if (ts.isJsxExpression(node) && node.expression && ts.isIdentifier(node.expression) && written(node.expression)) return true
    // What a press does is not what the element says.
    if (ts.isJsxAttribute(node)) return false
    return ts.forEachChild(node, (child) => hasAmount(child) || undefined) ?? false
  }
  /** Whether this name is a `const` of a function around it that an amount was written into. */
  const written = (name: ts.Identifier): boolean => {
    for (let block: ts.Node = name; block; block = block.parent) {
      if (!ts.isBlock(block) && !ts.isSourceFile(block)) continue
      for (const line of block.statements)
        if (ts.isVariableStatement(line)) for (const one of line.declarationList.declarations) if (ts.isIdentifier(one.name) && one.name.text === name.text) return !!one.initializer && !ts.isArrowFunction(one.initializer) && hasAmount(one.initializer)
    }
    return false
  }
  const classesOf = (node: ts.Node | undefined): string[] => {
    const opening = node && ts.isJsxElement(node) ? node.openingElement : undefined
    const named = opening?.attributes.properties.find((one): one is ts.JsxAttribute => ts.isJsxAttribute(one) && one.name.getText() === 'className')
    return [...(named?.initializer?.getText() ?? '').matchAll(/[a-zA-Z][\w-]*/g)].map(([name]) => name)
  }
  const parentOf = (node: ts.Node): ts.Node | undefined => {
    let up = node.parent
    while (up && !ts.isJsxElement(up) && !ts.isFunctionLike(up)) up = up.parent
    return up
  }
  const visit = (node: ts.Node): void => {
    if (ts.isJsxElement(node)) {
      const names = classesOf(node)
      const around = classesOf(parentOf(node))
      const cuts = names.includes(WHOLE) ? [] : names.filter((name) => [...(cutting.get(name) ?? [])].some((parent) => parent === null || around.includes(parent)))
      if (cuts.length > 0 && node.children.some(hasAmount)) found.push(`${file.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${cuts.join(' ')}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

describe('a sum is never cut by "…"', () => {
  it('the check finds a sum in an element that ends in "…", also inside its words, and leaves names alone', () => {
    const cutting = cuttingClasses('.a, .b .c { overflow: hidden; text-overflow: ellipsis; } .d { white-space: nowrap; } .row > :is(.e, .f):not(:has(.g)) { text-overflow: ellipsis; }')
    expect([...cutting.keys()]).toEqual(['a', 'c', 'e', 'f'])
    const page = (inside: string, name = 'c') => `export const X = () => <p className="x ${name}">${inside}</p>`
    expect(cutAmounts(page('{money(total)}'), cutting)).toEqual(['1 c'])
    expect(cutAmounts(page("<b>{t('paid', { sum: euroWords(sum, locale) })}</b>"), cutting)).toEqual(['1 c'])
    expect(cutAmounts(page('{name}'), cutting)).toEqual([])
    expect(cutAmounts(page('{money(total)}', 'd'), cutting)).toEqual([])
    // A line that takes the class of this check stands whole.
    expect(cutAmounts(page('{money(total)}', 'c fw-sum-line'), cutting)).toEqual([])
    // Only under the element the rule names.
    expect(cutAmounts('export const X = () => <p className="row"><b className="e">{money(total)}</b></p>', cutting)).toEqual(['1 e'])
    expect(cutAmounts('export const X = () => <p className="other"><b className="e">{money(total)}</b></p>', cutting)).toEqual([])
    // Written above, said below.
    expect(cutAmounts('export function X() {\n  const total = money(sum)\n  return <p className="c">{total}</p>\n}', cutting)).toEqual(['3 c'])
    expect(cutAmounts(page('{amount(12)}'), cutting, true)).toEqual([])
  })

  it('no page does it, in the office, the portal, behind a link and on the floor', () => {
    const cutting = cuttingClasses(
      filesOf('.', '.css')
        .map((file) => readFileSync(join(ROOT, file), 'utf8'))
        .join('\n'),
    )
    expect(cutting.size).toBeGreaterThan(100)
    const found = filesOf('.', '.tsx').flatMap((file) => cutAmounts(readFileSync(join(ROOT, file), 'utf8'), cutting, file.startsWith(QUANTITIES)).map((one) => `${file}:${one}`))
    expect(found).toEqual([])
  })

  it('the line that stands whole: a new line outside a list, and its column gives it the room in one; the dots come only after a hand', () => {
    const css = readFileSync(join(ROOT, 'lib/sum-line/sum-line.css'), 'utf8')
    expect(css).toMatch(/:not\(\.ag-cell \*\) \{[^}]*text-overflow: clip;[^}]*white-space: normal/)
    // A column that a person made narrower than its sum must not read as a smaller sum.
    expect(css).toMatch(/\.ag-cell \.fw-sum-line \{[^}]*text-overflow: ellipsis/)
    expect(readFileSync(join(ROOT, 'app/layout.tsx'), 'utf8')).toContain("import '../lib/sum-line/sum-line.css'")
    expect(readFileSync(join(ROOT, 'lib/grid-fit/measure.ts'), 'utf8')).toContain("const SUM = '.fw-sum-line'")
  })
})
