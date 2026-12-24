/**
 * 🔴 WHAT THIS GUARDS. The old FBA page asked "Delete 3 listings?" and deleted three PRODUCTS for good; the Drafts page said
 * "deleted permanently" and did it, also when the draft was live on a channel. Both now name the bin, the products, and what sells.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { binDoneWords, binQuestion, bringBack, moveToBin, readSellingNow } from './moveToBin'

const NONE = { products: 0, channels: [], listings: 0 }
afterEach(() => vi.unstubAllGlobals())
const answer = (body: unknown, status = 200) => { const f = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status })); vi.stubGlobal('fetch', f); return f }

describe('the question', () => {
  it('🔴 names products and the bin, never a listing or "permanently"', () => {
    const q = binQuestion(3, NONE)
    expect(q.title).toBe('Move 3 products to the bin?')
    expect(q.confirmLabel).toBe('Move to the bin')
    expect(`${q.title} ${q.description}`).not.toMatch(/permanent|cannot be undone|delete \d+ listing/i)
    expect(q.description).toContain('Restore brings everything back')
  })
  it('🔴 says that a draft is live, with the number and the channel', () => {
    expect(binQuestion(1, { products: 1, channels: ['EBAY'], listings: 2 }).description).toMatch(/This product is live on 1 channel \(eBay: 2 listings\)\. It stays on sale there/)
  })
  it('a check without an answer is never "not on sale"', () => {
    expect(binQuestion(1, null).description).toMatch(/could not check/)
    expect(binQuestion(1, null).description).not.toMatch(/Nothing of this is on sale/)
  })
  it('says what happened with the true count', () => {
    expect(binDoneWords(1)).toBe('Moved 1 product to the bin.')
    expect(binDoneWords(2, 7)).toBe('Moved 2 products to the bin, with 7 sizes.')
    expect(binDoneWords(0)).toMatch(/Nothing changed/)
  })
})

describe('the calls', () => {
  it('🔴 moves with the sizes to the bin and brings back with the sizes', async () => {
    const f = answer({ changed: 4, skipped: 0 })
    await moveToBin(['a', 'b']); await bringBack(['a', 'b'])
    expect(f.mock.calls.map(([url, init]) => [String(url).replace(/^.*\/api/, '/api'), JSON.parse(String(init?.body))])).toEqual([
      ['/api/products/bulk-soft-delete', { productIds: ['a', 'b'], includeChildren: true }],
      ['/api/products/bulk-restore', { productIds: ['a', 'b'], withSizes: true }],
    ])
  })
  it('a refusal is an error with words; a failed check is "not known"', async () => {
    answer({ error: 'max 200 selected products per call' }, 400)
    await expect(moveToBin(['a'])).rejects.toThrow('max 200')
    expect(await readSellingNow(['a'])).toBeNull()
    answer({ changed: 0, refused: [{ sku: 'T-1', reason: 'joined' }] })
    await expect(bringBack(['a'])).rejects.toThrow('T-1: joined')
  })
})

describe('no page has a way past the bin', () => {
  const src = join(__dirname, '../..')
  it('🔴 the web route that deleted for good is gone, and the pages that delete use the bin, with a way back', () => {
    expect(existsSync(join(src, 'app/api/catalog/products/[id]/route.ts'))).toBe(false)
    const bar = readFileSync(join(src, 'components/inventory/BulkActionBar.tsx'), 'utf8')
    expect(bar).not.toMatch(/Delete Listings|Delete permanently|method: "DELETE"/)
    expect(bar).toContain('moveToBin(')
    const unfinished = readFileSync(join(src, 'app/products/_unfinished/UnfinishedClient.tsx'), 'utf8')
    expect(unfinished).toContain("sendBulk('bulk-soft-delete'"); expect(unfinished).toContain("sendBulk('bulk-restore'")
  })
})
