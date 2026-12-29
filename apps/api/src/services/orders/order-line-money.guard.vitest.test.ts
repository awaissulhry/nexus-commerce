/**
 * No reader multiplies the price of an order line by its pieces itself: on eBay the price is already the price of the whole
 * line, so the invoice, the takings, the customs form and nine other places counted it twice (24 December 2026). The one
 * home is packages/shared/order-lines.ts, with services/orders/line-money.ts for the rows and for SQL.
 *
 * It fails on a new "price × quantity" anywhere in the API, the web and the shared package. Is your price not the price of
 * an order line (a catalogue price, a listing, a supplier's cost)? Add the file below with that reason.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../../..')
const HOME = ['packages/shared/order-lines.ts', 'apps/api/src/services/orders/line-money.ts']
/** Files whose price is another price. The number is how often: a new one in the same file fails too. */
const OTHER_PRICES: Record<string, { times: number; why: string }> = {
  'apps/api/src/routes/fulfillment.routes.ts': { times: 1, why: 'the catalogue price, for an estimate of 30 days' },
  'apps/api/src/services/fba-inbound/read.service.ts': { times: 1, why: 'the cost price of the pieces of a shipment to Amazon' },
  'apps/api/src/services/order-ingestion.service.ts': { times: 1, why: 'the catalogue price, of a made-up order' },
  'apps/api/src/services/revenue/compute.ts': { times: 2, why: 'the price of the listing and of the catalogue: an estimate while the channel holds the price back' },
  // Order lines of the ads pages: right for Amazon, too high for an eBay line with 2 or more pieces. To repair with the ads.
  // The total of the order shared out over its lines by their pieces: no line price is multiplied.
  'apps/api/src/services/advertising/places/ebay.ts': { times: 1, why: 'advertising: the total of an order, by pieces' },
  'apps/api/src/services/advertising/orders-dayparting.service.ts': { times: 1, why: 'advertising' },
  'apps/api/src/services/advertising/true-profit-rollup.service.ts': { times: 1, why: 'advertising' },
}

const PRICE = String.raw`(?:[\w$]+\??\.)*"?(?:\w*[pP]rice(?:Cents|Eur)?|unitIncl|unitGross)"?!?`
const COUNT = String.raw`(?:[\w$]+\??\.)*"?(?:quantity|qty|pieces|units|quantityOrdered)"?\b`
const wrap = (word: string) => String.raw`(?:\(*(?:Number|num|toNumber|parseFloat|Math\.round|decimalToCents)?\(*\s*${word}\s*(?:(?:\?\?|\|\|)\s*0\s*)?\)*(?:\s*\*\s*100\s*\)*)?)`
const TIMES = new RegExp(`${wrap(PRICE)}\\s*\\*\\s*${wrap(COUNT)}|${wrap(COUNT)}\\s*\\*\\s*${wrap(PRICE)}(?![\\w])`, 'g')
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '')
/** Line by line, and only the lines that hold a price and a "*": the whole of three apps is read in a second or two. */
const found = (source: string) => (/[pP]rice|unitIncl|unitGross/.test(source) ? code(source).split('\n') : [])
  .filter((line) => line.includes('*') && /[pP]rice|unitIncl|unitGross/.test(line) && line.length < 5000)
  .flatMap((line) => [...line.replace(/(^|[^:'"`])\/\/.*$/, '$1').matchAll(TIMES)].map((m) => m[0].trim()))

describe('the one home of what an order line is worth', () => {
  it('the detector sees the ways it was written before', () => {
    for (const line of ['Number(it.price) * it.quantity', 'oi.quantity * oi.price', 'i.price * i.quantity', 'num(it.price) * it.quantity', 'unitPrice * qty', 'Number(it.price ?? 0) * it.quantity', 'Number(it.price || 0) * Number(it.quantity || 0)', 'Math.round(unitPrice * 100) * (it.quantity ?? 0)', 'x."price" * x."quantity"', 'unitIncl * it.quantity'])
      expect({ line, seen: found(line).length }).toEqual({ line, seen: 1 })
    for (const line of ['// price * quantity', 'it.lineTotal', 'price * 1.22', 'quantity * weight', 'prices[i]']) expect({ line, seen: found(line).length }).toEqual({ line, seen: 0 })
  })
  it('🔴 the helper of the pages (price of ONE piece × pieces) is never used on a row of the database', () => {
    const files = execFileSync('git', ['grep', '-l', '--untracked', 'lineTotalOf', '--', 'apps/api/src'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((f) => f && !/\.test\.ts$/.test(f))
    // The reader of Amazon's new orders has a function of its own with this name.
    expect(files.filter((f) => /import \{[^}]*\blineTotalOf\b[^}]*\} from '@nexus\/shared/.test(readFileSync(join(ROOT, f), 'utf8')))).toEqual([])
  })
  it('🔴 nobody else multiplies', () => {
    const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'apps/api/src', 'apps/web/src', 'packages/shared'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 })
      .split('\n').filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$|\/__tests__\/|\/dist\/|\/app\/proto\//.test(f) && !HOME.includes(f))
    expect(files.length).toBeGreaterThan(3000)
    const hits: Record<string, string[]> = {}
    for (const file of files) {
      let source: string
      try { source = readFileSync(join(ROOT, file), 'utf8') } catch { continue } // deleted, not committed yet
      const lines = found(source)
      if (lines.length > (OTHER_PRICES[file]?.times ?? 0)) hits[file] = lines
    }
    expect(hits).toEqual({})
  }, 60_000)
})
