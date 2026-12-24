/** 🔴 The old FBA page said "Successfully imported" when it had only counted, and wrote eBay's values over shared facts with no question. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { amazonCountWords, importDoneWords, importLines, nothingToImport, runEbayImport, type EbayImportPreview } from './ebayImport'

afterEach(() => vi.unstubAllGlobals())
const look = (more: Partial<EbayImportPreview> = {}): EbayImportPreview => ({ total: 3, newProducts: [], fills: { facts: 0, products: 0 }, overwrites: [], inBin: [], ...more })

describe('import words', () => {
  it('names what is new, what is filled and what is in the bin', () => {
    expect(importLines(look({ newProducts: ['A', 'B'], fills: { facts: 5, products: 1 }, inBin: ['C'] }))).toEqual([
      'eBay has 3 items.', '2 products are new. Nexus makes them without a price.', "5 empty facts on 1 product get eBay's value.",
      '1 item belongs to a product in the bin. Nexus leaves it alone.',
    ])
    expect(nothingToImport(look())).toBe(true)
    expect(nothingToImport(look({ newProducts: ['A'] }))).toBe(false)
  })
  it('the answer counts what was left alone and names a failure', () => {
    expect(importDoneWords({ total: 3, created: 1, updated: 0, leftAlone: 2, products: [{ sku: 'X', action: 'error', error: 'no room' }] }))
      .toBe('Import from eBay: 1 product made, 0 products changed, 2 facts left as in Nexus. 1 product failed: X, no room')
  })
  it('🔴 the Amazon button never says "imported"', () => {
    expect(amazonCountWords(7)).toMatch(/^Nexus has 7 Amazon products\. This button only counts them\./)
    expect(readFileSync(join(__dirname, 'ManageInventoryClient.tsx'), 'utf8')).not.toMatch(/Successfully imported/)
  })
  it('🔴 sends only the facts with a tick, with both values the person saw', async () => {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ data: { created: 0 } }))); vi.stubGlobal('fetch', f)
    await runEbayImport([{ sku: 'A', field: 'name', label: 'Name', from: 'ours', to: 'theirs' }])
    expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toEqual({ overwrite: [{ sku: 'A', field: 'name', from: 'ours', to: 'theirs' }] })
  })
})
