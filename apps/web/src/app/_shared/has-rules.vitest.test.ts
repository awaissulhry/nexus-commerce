/**
 * No `:has()` rule that makes the browser restyle the whole page.
 *
 * `#main-content:has([data-orders-fill]) > :last-child` is a rule with `:has()` in front and a last part without a name (no class, id,
 * attribute or tag). The browser keeps, for all `:has()` rules together, a list of the names that may change with them; a nameless last
 * part means "anything". ONE such rule in the css that is loaded is enough: then every change anywhere, a button drawn in a cell, makes it
 * work out the styles of every element again. Measured on Products, 25 December 2026: 3,287 of 3,384 elements and 35 ms for one button,
 * against 2 elements and 0.1 ms without; the opening of a list has some twenty such changes.
 *
 * The cure: ask the last part itself, `#main-content > :last-child:has([data-orders-fill])`, or give the last part its class.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import postcss, { type Container, type Document } from 'postcss'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..', '..', '..', '..', '..')

/** Cut at `marks` that stand outside every bracket. */
function cut(text: string, marks: string): string[] {
  const out: string[] = []
  let depth = 0
  let from = 0
  for (let i = 0; i < text.length; i++) {
    if ('(['.includes(text[i])) depth++
    else if (')]'.includes(text[i])) depth--
    else if (depth === 0 && marks.includes(text[i])) { out.push(text.slice(from, i)); from = i + 1 }
  }
  return [...out, text.slice(from)].map((part) => part.trim()).filter(Boolean)
}
const parts = (selector: string) => cut(selector.replace(/\s*([>+~])\s*/g, '$1'), ' >+~')
const inside = (part: string) => /^:(?:is|where)\((.*)\)$/s.exec(part)?.[1]
/** Has the part a class, an id, an attribute or a tag of its own? What stands in `:not()` or `:has()` names nothing. */
function named(part: string): boolean {
  const list = inside(part)
  if (list) return cut(list, ',').every((one) => named(parts(one).at(-1)!))
  let depth = 0
  let own = ''
  for (const ch of part) { if (ch === '(') depth++; if (depth === 0) own += ch; if (ch === ')') depth-- }
  return /[.#[]|^[a-z]/i.test(own.replace(/::?[\w-]+/g, ''))
}
export function restylesEverything(selector: string): boolean {
  const all = parts(selector.replace(/:global\(((?:[^()]|\([^()]*\))*)\)/g, '$1'))
  const list = all.length === 1 ? inside(all[0]) : undefined
  if (list) return cut(list, ',').some(restylesEverything)
  return all.slice(0, -1).some((part) => part.includes(':has(')) && !named(all.at(-1)!)
}
const onPaper = (node: Container | Document | undefined): boolean => !!node && ((node.type === 'atrule' && 'params' in node && /^\s*print\b/.test(String(node.params))) || onPaper(node.parent))

function offenders(folder: string): string[] {
  const found: string[] = []
  for (const name of readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.css'))) {
    const file = join(ROOT, folder, name)
    const css = readFileSync(file, 'utf8')
    if (!css.includes(':has(')) continue
    postcss.parse(css).walkRules((rule) => {
      if (onPaper(rule.parent)) return
      for (const selector of cut(rule.selector, ',')) if (restylesEverything(selector)) found.push(`${relative(ROOT, file)}: ${selector}`)
    })
  }
  return found
}

describe('a :has() rule names what it changes', () => {
  it('knows the bad form', () => {
    for (const bad of ['#main:has([data-x]) > :last-child', '.a:has(.b) *', '.a:has(> :nth-child(2)) > :not(:first-child)', ':where(.g .cell:not(:has(.t))) > :where(:not(.c))', ':where(.g .cell:not(:has(.t))) > * > :not(:has(*), button, [role="button"])', ':is(.ok, .a:has(.b) > *)', ':global(body:has(> .p)) > :global(:not(.p))']) expect(restylesEverything(bad), bad).toBe(true)
    for (const good of ['#main > :last-child:has([data-x])', '.a:has(.b)', '.a:has(.b) .c', '.a:has(.b) > :is(.c, .d)', 'body:has(> .x) .toasts', ':where(.g .cell) > :not(:has(*), button)', '.a:has(.b) > td', '.a > *', ':root:has([data-x]) [data-y]']) expect(restylesEverything(good), good).toBe(false)
  })

  it('in the pages', () => {
    expect(offenders('apps/web/src')).toEqual([])
  })

  /* Three lines of the grid wait for the Owner's yes (packages/ui: a patch). Not one more; none when they are cured. */
  it('in the design system', () => {
    const left = offenders('packages/ui/src')
    expect(left.filter((one) => !one.startsWith('packages/ui/src/grid/theme/grid.css: :where(.nds-ag-nexus .ag-cell-value:not(:has(.nds-tooltip)))'))).toEqual([])
    expect(left.length).toBeLessThanOrEqual(3)
  })
})
