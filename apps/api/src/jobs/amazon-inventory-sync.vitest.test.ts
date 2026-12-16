import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ errors: [] as Array<{ sku: string; error: string }>, words: '' }))
vi.mock('../lib/cron/clustered.js', () => ({ default: { schedule: vi.fn(), validate: () => true } }))
vi.mock('../utils/cron-observability.js', () => ({ recordCronRun: async (_job: string, work: () => Promise<string>) => { h.words = await work() } }))
vi.mock('../services/amazon-inventory.service.js', () => ({ amazonInventoryService: {
  isConfigured: async () => true,
  syncFBAInventory: async () => ({ marketplaceId: 'M', rowsFetched: 176, productsUpdated: 0, skusNotFoundInDb: 2, unmatchedSampleSkus: [], errors: h.errors }),
} }))

import { runInventorySweep } from './amazon-inventory-sync.job.js'

describe('the run summary of the Amazon FBA stock read (readFbaSync reads these words)', () => {
  beforeEach(() => { h.words = '' })
  it('rows not written: the count only', async () => {
    h.errors = [{ sku: 'A', error: 'x' }, { sku: 'A-2', error: 'x' }]
    await runInventorySweep()
    expect(h.words).toBe('marketplace=M fetched=176 updated=0 errors=2 unmatched=2')
  })
  it('no FBA location: config=missing, because nothing was written', async () => {
    h.errors = [{ sku: 'CONFIG', error: 'x' }]
    await runInventorySweep()
    expect(h.words).toBe('marketplace=M fetched=176 updated=0 errors=1 unmatched=2 config=missing')
  })
})
