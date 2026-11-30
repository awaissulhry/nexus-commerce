import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * owr-s4-1 step 1.5 — the wall "ONE price function, never a second price source" (plan.md § 1 group 1, common rules § 5): today's
 * list chain is built and read ONLY by the one price function and the places it is made of. A unit price for a customer is read
 * through A/modules/pricing (agreedOrListPrices → factory-domain sales/pricing agreedOrListPrice), never by calling the list chain
 * on its own:
 *
 *   priceChainOf(   only in apps/factory-api/src/modules/pricing/**, …/modules/sales/pricelists/** (where it lives) and
 *                   …/modules/sales/quotes/list-price.ts (the orders' and quotes' chain: chainForQuote; quotes stay on the list,
 *                   S4 lead answer 7)
 *   priceFrom(      the same three places, and in factory-domain only sales/pricelists/** (where it lives) and sales/pricing/** (the
 *                   one function)
 *
 * Source files only (tests and testing/ folders aside); comments are ignored. A reader found elsewhere is swapped to the one
 * function, never added here. (owr-s4-1: S2's portal catalogue, which built and read the chain itself, now asks the one price
 * function's module — A/modules/pricing/portal.ts portalChainOf — after S2's yes of 2026-11-30.)
 */

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url))
const API = join(ROOT, 'apps/factory-api/src')
const DOMAIN = join(ROOT, 'packages/factory-domain/src')
const SKIP = new Set(['node_modules', 'dist', 'generated', 'testing'])
const TEST = /\.(test|spec)\.[cm]?tsx?$/

const posix = (path: string): string => path.split(sep).join('/')

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return SKIP.has(name) ? [] : sources(path)
    return /\.[cm]?ts$/.test(name) && !TEST.test(name) && !name.endsWith('.d.ts') ? [path] : []
  })
}

/** The file's text without its comments (block and line comments; strings are kept). */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')
}

/** Every file (repository path) that CALLS `name(` — the definition `function name(` aside. */
function callersOf(name: string, dirs: readonly string[]): string[] {
  const call = new RegExp(`(?<![\\w.])${name}\\(`, 'g')
  const definition = new RegExp(`function\\s+${name}\\s*\\(`, 'g')
  return dirs
    .flatMap((dir) => sources(dir))
    .filter((file) => {
      const text = code(readFileSync(file, 'utf8'))
      return (text.match(call)?.length ?? 0) > (text.match(definition)?.length ?? 0)
    })
    .map((file) => posix(relative(ROOT, file)))
    .sort()
}

const ALLOWED_API = (path: string): boolean =>
  path.startsWith('apps/factory-api/src/modules/pricing/') || path.startsWith('apps/factory-api/src/modules/sales/pricelists/') || path === 'apps/factory-api/src/modules/sales/quotes/list-price.ts'
const ALLOWED_DOMAIN = (path: string): boolean => path.startsWith('packages/factory-domain/src/sales/pricelists/') || path.startsWith('packages/factory-domain/src/sales/pricing/')

describe('one price source (owr-s4-1 step 1.5)', () => {
  it('priceChainOf( is called only by the one price function, the price lists and the orders\' / quotes\' chain', () => {
    expect(callersOf('priceChainOf', [API, DOMAIN]).filter((path) => !ALLOWED_API(path))).toEqual([])
  })

  it('priceFrom( is called only by the one price function, the price lists and the orders\' / quotes\' chain', () => {
    expect(callersOf('priceFrom', [API, DOMAIN]).filter((path) => !ALLOWED_API(path) && !ALLOWED_DOMAIN(path))).toEqual([])
  })

  it('the one function itself reads the list chain (the fallback) — the wall is not empty by accident', () => {
    expect(callersOf('priceFrom', [DOMAIN])).toContain('packages/factory-domain/src/sales/pricing/agreed-or-list-price.ts')
    expect(callersOf('priceChainOf', [API])).toContain('apps/factory-api/src/modules/sales/quotes/list-price.ts')
  })
})

/**
 * owr-s4-12 — "agreed" means one thing: the readers that SAY "agreed" (the Products list's "Agreed price" column and its margin:
 * agreedRangeOf; the Cost tab's "Price against cost" rows: agreedPricesOf) read the agreed prices (AgreedPrice, OFFER and AGREED)
 * and never a price list — a customer's list is not an agreed price. (An order line still falls back to the list for its PRICE:
 * the one price function above, unchanged.)
 */
describe('"agreed" means one thing (owr-s4-12)', () => {
  const AGREED_READERS = ['apps/factory-api/src/modules/pricing/agreed-cells.ts', 'apps/factory-api/src/modules/costing/price-against-cost/read.ts'] as const

  it('the agreed readers never read a price list, its entries or a customer\'s list', () => {
    for (const file of AGREED_READERS) {
      const text = code(readFileSync(join(ROOT, file), 'utf8'))
      expect(text, file).not.toMatch(/\.priceList\w*\./)
      expect(text, file).not.toMatch(/priceListId/)
      expect(text, file).not.toMatch(/(?<![\w.])(priceFrom|priceChainOf)\(/)
    }
  })

  it('they read the agreed prices — the wall is not empty by accident', () => {
    expect(code(readFileSync(join(ROOT, AGREED_READERS[0]), 'utf8'))).toMatch(/\.agreedPrice\.findMany\(/)
    expect(code(readFileSync(join(ROOT, AGREED_READERS[1]), 'utf8'))).toMatch(/agreedCellsOf\(/)
  })
})
