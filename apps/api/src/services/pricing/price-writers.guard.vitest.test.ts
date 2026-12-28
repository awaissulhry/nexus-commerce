/**
 * Who may change a price that exists. A new file here fails: write the price through a door instead.
 *   a price of a listing: `writeChannelPrices` (`pim/channel-price-write.service.ts`)
 *   the master price:     `masterPriceService.update` (`master-price.service.ts`), which brings the listings along
 * And one table for each thing: price rules live in `RepricingRule`, sales in `PriceSale`.
 *
 * Read from source (named columns only; a first price of a NEW product or listing is not a change).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const files = (readdirSync(ROOT, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.includes('test-support')).map((f) => ({ file: f.split('\\').join('/'), source: readFileSync(join(ROOT, f), 'utf8') }))

/** The text between the brackets of a call. */
function argument(source: string, from: number): string {
  let [depth, at] = [1, from]
  while (at < source.length && depth > 0) { const c = source[at++]; if (c === '(') depth++; else if (c === ')') depth-- }
  return source.slice(from, at - 1).replace(/\/\/.*$/gm, '').replace(/select:\s*\{[^}]*\}/g, '')
}
function changing(model: string, columns: RegExp): string[] {
  const call = new RegExp(`\\.${model}\\.(update|updateMany|upsert|updateManyAndReturn)\\(`, 'g')
  return files.filter(({ source }) => [...source.matchAll(call)].some((m) => {
    const arg = argument(source, m.index! + m[0].length)
    // Of an upsert only its `update` half changes a price that exists.
    return columns.test(m[1] === 'upsert' ? arg.slice(arg.indexOf('update:'), arg.indexOf('create:') > arg.indexOf('update:') ? arg.indexOf('create:') : undefined) : arg)
  })).map((f) => f.file).sort()
}
const using = (pattern: RegExp) => files.filter(({ source }) => pattern.test(source)).map((f) => f.file).sort()

describe('the writers of a price', () => {
  it('a price of a listing', () => {
    expect(changing('channelListing', /\b(price|salePrice|priceOverride)\s*[:,}]/)).toEqual([
      'services/listing-wizard/shopify-publish.adapter.ts', // the first price of a listing the wizard is publishing
      'services/master-price.service.ts', // the door of the master price
      'services/pim/variant-listing-copy.service.ts', // the draft listing of a new size gets the price of its sister
    ])
  })
  it('the master price, the floor and the ceiling', () => {
    expect(changing('product', /\b(basePrice|minPrice|maxPrice)\s*[:,}]/)).toEqual([
      'jobs/catalog-refresh.job.ts', // the night job "catalogue from Amazon": off unless NEXUS_ENABLE_CATALOG_SYNC_CRON=1
      'routes/inventory.ts', // the old bulk upload of a file; no page calls it
      'services/import.service.ts', // nobody calls it
      'services/master-price.service.ts',
      'services/sync/etsy-sync.service.ts', // only by "Run now"
    ])
  })
  it('🔴 no rule writes a price: automatic pricing only suggests', () => {
    for (const { file, source } of files.filter((f) => /^(services\/pricing\/auto\/|services\/repricing-|jobs\/repricing-)/.test(f.file))) expect(/writeChannelPrices|masterPriceService/.test(source), file).toBe(false)
  })
})

describe('one table for each thing', () => {
  it('🔴 the old table of price rules is only read, by the copy', () => {
    expect(using(/\.(pricingRule|pricingRuleProduct|pricingRuleVariation)\.(find|count|create|update|upsert|delete|aggregate|groupBy)/)).toEqual(['services/pricing/auto/old-rules.ts'])
  })
  it('🔴 sales have two writers, and an eBay markdown made elsewhere becomes a sale at once', () => {
    expect(using(/\.(priceSale|priceSaleLine)\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(/)).toEqual(['services/pricing/sales/sale-records.ts', 'services/pricing/sales/sale-write.ts'])
    const makers = using(/\.ebayMarkdown\.(create|createMany|upsert)\(/)
    expect(makers).toEqual(['routes/listings-syndication.routes.ts', 'services/pricing/ebay-price-promotion.service.ts', 'services/pricing/sales/sale-write.ts'])
    // The draft of `ebay-price-promotion` is made for one caller: Claude's tool, which says it.
    for (const file of ['routes/listings-syndication.routes.ts', 'services/agents/tools/pricing.tools.ts']) expect(files.find((f) => f.file === file)!.source).toContain('followMarkdown(')
  })
})
