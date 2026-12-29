import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * A sum is never cut. "€ 1,927,…" is no sum: on the pages of customers and suppliers, on the pages behind a link and in the parts they share with the
 * office, no element whose class ends its text in "…" holds a formatted amount. Give the sum its own line, or draw it smaller (lib/kpi-tile), instead.
 * It sees a sum that is made where it is drawn (`{money(total)}`) and a class that is written there; not `{row.amountText}`, nor a class from a variable.
 */
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const FOLDERS = ['portal', 'links', 'lib']
const filesOf = (folder: string, end: string): string[] =>
  readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith(end) && !file.includes('.test.'))
    .map((file) => join(folder, file))

/** The classes whose text ends in "…" when it has no room. */
function cuttingClasses(css: string): Set<string> {
  const out = new Set<string>()
  for (const [, selectors, body] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/text-overflow:\s*ellipsis/.test(body ?? '')) continue
    for (const selector of (selectors ?? '').split(',')) for (const [, name] of (selector.trim().split(/[\s>+~]+/).pop() ?? '').matchAll(/\.([a-zA-Z][\w-]*)/g)) out.add(name!)
  }
  return out
}

const isAmount = (name: string): boolean => /(money|euro|price|amount|sum)(of|words|text|label)?$/i.test(name) && !/^(set|on|parse|use|is|has|may|read|hide|show)/.test(name)

/** Every element of such a class with an amount in it, as "line class". */
function cutAmounts(source: string, cutting: ReadonlySet<string>): string[] {
  const file = ts.createSourceFile('page.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: string[] = []
  const hasAmount = (node: ts.Node): boolean => {
    if (ts.isCallExpression(node)) {
      const called = node.expression
      if (isAmount(ts.isIdentifier(called) ? called.text : ts.isPropertyAccessExpression(called) ? called.name.text : '')) return true
    }
    return ts.forEachChild(node, (child) => hasAmount(child) || undefined) ?? false
  }
  const visit = (node: ts.Node): void => {
    if (ts.isJsxElement(node)) {
      const named = node.openingElement.attributes.properties.find((one): one is ts.JsxAttribute => ts.isJsxAttribute(one) && one.name.getText() === 'className')
      const cuts = [...(named?.initializer?.getText() ?? '').matchAll(/[a-zA-Z][\w-]*/g)].map(([name]) => name).filter((name) => cutting.has(name))
      if (cuts.length > 0 && node.children.some(hasAmount)) found.push(`${file.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${cuts.join(' ')}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

describe('a sum is never cut by "…"', () => {
  it('the check finds a sum in an element that ends in "…", also inside its words, and leaves names alone', () => {
    const cutting = cuttingClasses('.a, .b .c { overflow: hidden; text-overflow: ellipsis; } .d { white-space: nowrap; }')
    expect([...cutting]).toEqual(['a', 'c'])
    const page = (inside: string, name = 'c') => `export const X = () => <p className="x ${name}">${inside}</p>`
    expect(cutAmounts(page('{money(total)}'), cutting)).toEqual(['1 c'])
    expect(cutAmounts(page("<b>{t('paid', { sum: euroWords(sum, locale) })}</b>"), cutting)).toEqual(['1 c'])
    expect(cutAmounts(page('{name}'), cutting)).toEqual([])
    expect(cutAmounts(page('{money(total)}', 'd'), cutting)).toEqual([])
  })

  it('no page of a customer, a supplier or a link does it, and no part they share', () => {
    const cutting = cuttingClasses(
      filesOf('.', '.css')
        .map((file) => readFileSync(join(ROOT, file), 'utf8'))
        .join('\n'),
    )
    expect(cutting.size).toBeGreaterThan(100)
    const found = FOLDERS.flatMap((folder) => filesOf(folder, '.tsx')).flatMap((file) => cutAmounts(readFileSync(join(ROOT, file), 'utf8'), cutting).map((one) => `${file}:${one}`))
    expect(found).toEqual([])
  })
})
