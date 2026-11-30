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
 * function, never added here. NOTE (owr-s4-1): S2's portal catalogue (modules/sales/portal-ordering/catalogue.ts) still calls both
 * until its reader swap (step 1.3, S2's yes in LF2/shared-asks.md) lands; this wall is red until then, by design.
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
