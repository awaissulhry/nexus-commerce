import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ errors: [] as Array<{ sku: string; error: string }>, notRead: new Map<string, string>(), unknown: 0, words: '' }))
vi.mock('../lib/cron/clustered.js', () => ({ default: { schedule: vi.fn(), validate: () => true } }))
vi.mock('../utils/cron-observability.js', () => ({ recordCronRun: async (_job: string, work: () => Promise<string>) => { h.words = await work() } }))
vi.mock('../services/amazon-inventory.service.js', () => ({ amazonInventoryService: {
  isConfigured: async () => true,
  syncFBAInventory: async () => ({ marketplaceId: 'M', rowsFetched: 176, productsUpdated: 0, skusNotFoundInDb: 2, unmatchedSampleSkus: [], errors: h.errors, notRead: h.notRead, unknownErrors: h.unknown }),
} }))

import { runInventorySweep } from './amazon-inventory-sync.job.js'
import { notReadOf } from '../services/fba-read-summary.js'
import { summaryCount } from '../services/runtime-status/cron-status.service.js'

describe('the run summary of the Amazon FBA stock read (readFbaSync reads these words)', () => {
  beforeEach(() => { Object.assign(h, { words: '', notRead: new Map(), unknown: 0 }) })
  it('a clean read: the counts only, as before', async () => {
    h.errors = []
    await runInventorySweep()
    expect(h.words).toBe('marketplace=M fetched=176 updated=0 errors=0 unmatched=2')
    expect(notReadOf(h.words)).toEqual({})
  })
  it('rows not written: the counts first, the products last by reason; both read back', async () => {
    h.errors = [{ sku: 'A', error: 'x' }, { sku: 'A-2', error: 'x' }, { sku: 'B', error: 'x' }, { sku: 'C', error: 'x' }]
    h.notRead = new Map([['p1', 'TWO_SKUS'], ['p2', 'PART'], ['p3', 'TWO_SKUS']])
    h.unknown = 1
    await runInventorySweep()
    expect(h.words).toBe('marketplace=M fetched=176 updated=0 errors=4 unmatched=2 unknown=1 notRead=TWO_SKUS:p1,p3;PART:p2')
    expect(['fetched', 'updated', 'errors', 'unmatched', 'unknown'].map((k) => summaryCount(h.words, k))).toEqual([176, 0, 4, 2, 1])
    expect(notReadOf(h.words)).toEqual({ p1: 'TWO_SKUS', p2: 'PART', p3: 'TWO_SKUS' })
    expect(notReadOf('notRead=NEW_WORD:p9;PART:')).toEqual({})
  })
  it('no FBA location: config=missing, because nothing was written', async () => {
    h.errors = [{ sku: 'CONFIG', error: 'x' }]
    h.unknown = 1
    await runInventorySweep()
    expect(h.words).toBe('marketplace=M fetched=176 updated=0 errors=1 unmatched=2 config=missing unknown=1')
  })
})
