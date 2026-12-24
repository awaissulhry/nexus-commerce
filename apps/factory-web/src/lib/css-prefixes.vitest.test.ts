import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Next round PR-6 (C2, C3) — app CSS is global: in a built web every stylesheet a visit has loaded stays, so one class defined in
 * two files takes whichever came last. Two pairs did: `.fw-pc-*` (the customer's price window AND Planning › Capacity: `.fw-pc-row`
 * a grid in one, a flex row in the other) and `.fw-pch-*` (the capacity Load heatmap AND the portal Home). The price window now
 * owns `fw-cpw-` and the heatmap `fw-ldm-`; capacity keeps `fw-pc-`, the portal Home keeps `fw-pch-`. This test holds the four
 * families to ONE defining file each (comments left out: product-cell.css names `.fw-pc` in its header) and the renamed views to
 * their own family. It is a test of these pairs only, not a check of every prefix.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url))
const read = (path: string): string => readFileSync(join(SRC, path), 'utf8')

const cssFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return cssFiles(path)
    return entry.name.endsWith('.css') ? [relative(SRC, path)] : []
  })

const inFamily = (name: string, family: string): boolean => name === family || name.startsWith(`${family}-`)
const withoutComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '')
/** Every class a stylesheet defines (a `.name` in a selector; custom properties `--fw-…` have no dot). */
const classesOf = (css: string): Set<string> => new Set([...withoutComments(css).matchAll(/\.(fw-[a-z0-9-]+)/g)].map((match) => match[1]!))
/** Every `fw-` word a view names — a class, an id or an aria reference. */
const wordsOf = (source: string): string[] => [...source.matchAll(/(?<![\w-])(fw-[a-z0-9-]+)/g)].map((match) => match[1]!)
const idsOf = (source: string): Set<string> => new Set([...source.matchAll(/\bid="(fw-[a-z0-9-]+)"/g)].map((match) => match[1]!))

const PRICE_WINDOW_CSS = 'areas/sales/orders/price-check/price-check.css'
const LOGINS_CSS = 'areas/sales/customers/logins/logins.css'
const CAPACITY_CSS = 'areas/planning/capacity/capacity.css'
const PORTAL_HOME_CSS = 'portal/customer/home/customer-home.css'

/** family → the ONE stylesheet that defines it. */
const OWNERS: Record<string, string> = {
  'fw-cpw': PRICE_WINDOW_CSS,
  'fw-pc': CAPACITY_CSS,
  'fw-ldm': CAPACITY_CSS,
  'fw-pch': PORTAL_HOME_CSS,
  // Settings draws the logins: with the names of the lines' grid (`fw-lg-cell`) every order sheet stood crooked after it.
  'fw-cll': LOGINS_CSS,
}

describe('PR-6 C2 + C3 — each of the two clashing class families has ONE stylesheet', () => {
  const sheets = cssFiles(SRC).map((path) => ({ path, classes: classesOf(read(path)) }))

  it('reads the whole app (hundreds of stylesheets), the four owners among them', () => {
    expect(sheets.length).toBeGreaterThan(100)
    for (const owner of Object.values(OWNERS)) expect(sheets.map((sheet) => sheet.path)).toContain(owner)
  })

  for (const [family, owner] of Object.entries(OWNERS)) {
    it(`.${family} / .${family}-* is defined in ${owner} only`, () => {
      const definers = sheets.filter((sheet) => [...sheet.classes].some((name) => inFamily(name, family))).map((sheet) => sheet.path)
      expect(definers).toEqual([owner])
    })
  }

  it('the comment test: product-cell.css names `.fw-pc` in a comment and defines none of it', () => {
    const css = read('lib/product-cell/product-cell.css')
    expect(css).toContain('`.fw-pc`')
    expect([...classesOf(css)].filter((name) => inFamily(name, 'fw-pc'))).toEqual([])
  })
})

describe('PR-6 C2 + C3 — the renamed views name only their own family, and every class they name is defined', () => {
  const VIEWS: { path: string; own: string; owner: string; old: string }[] = [
    { path: 'areas/sales/orders/price-check/PriceCheckDialog.tsx', own: 'fw-cpw', owner: PRICE_WINDOW_CSS, old: 'fw-pc' },
    { path: 'areas/sales/orders/list/view/OrdersListView.tsx', own: 'fw-cpw', owner: PRICE_WINDOW_CSS, old: 'fw-pc' },
    { path: 'areas/planning/capacity/view/LoadHeatmap.tsx', own: 'fw-ldm', owner: CAPACITY_CSS, old: 'fw-pch' },
  ]

  for (const view of VIEWS) {
    it(`${view.path}: no ${view.old} word left; each ${view.own} class is in ${view.owner}`, () => {
      const source = read(view.path)
      const words = wordsOf(source)
      expect(words.filter((word) => inFamily(word, view.old))).toEqual([])
      const own = [...new Set(words.filter((word) => inFamily(word, view.own)))]
      expect(own.length).toBeGreaterThan(0)
      const defined = classesOf(read(view.owner))
      const ids = idsOf(source)
      expect(own.filter((word) => !defined.has(word) && !ids.has(word))).toEqual([])
    })
  }

  it('the door and the Columns label of the Orders sheet are the price window’s (fw-cpw-door, fw-cpw-cols, fw-cpw-cols-label)', () => {
    const defined = classesOf(read(PRICE_WINDOW_CSS))
    for (const name of ['fw-cpw-door', 'fw-cpw-cols', 'fw-cpw-cols-label', 'fw-cpw-row']) expect(defined.has(name), name).toBe(true)
  })
})

/**
 * One class, one stylesheet: a class that two files define by itself (`.fw-x {`) looks on a page as whichever was loaded last says, so a page is
 * right until somebody opened the other one. The names that are written twice today stand in two-owners.json; the list only gets shorter.
 */
describe('no class gets a second stylesheet', () => {
  const owners = new Map<string, Set<string>>()
  for (const path of cssFiles(SRC))
    for (const [, selectors] of withoutComments(read(path)).matchAll(/([^{}]+)\{/g))
      for (const selector of selectors!.split(',')) {
        const name = /^\.(fw-[a-z0-9-]+)$/.exec(selector.trim())?.[1]
        if (name) owners.set(name, (owners.get(name) ?? new Set()).add(path))
      }
  const twice = [...owners].filter(([, files]) => files.size > 1)
  const known = new Set(JSON.parse(read('lib/two-owners.json')) as string[])

  it('a new one takes another name; one that was repaired leaves the list', () => {
    expect(twice.filter(([name]) => !known.has(name)).map(([name, files]) => `${name}: ${[...files].join(' and ')}`)).toEqual([])
    const still = new Set(twice.map(([name]) => name))
    expect([...known].filter((name) => !still.has(name))).toEqual([])
  })
})
