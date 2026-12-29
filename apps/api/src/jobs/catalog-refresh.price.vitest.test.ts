/** A line of Amazon's report without a price leaves the master price as it is (24 December 2026: it became 0). */
import { expect, it, vi } from 'vitest'

const upserts = vi.hoisted(() => [] as any[])
vi.mock('../services/marketplaces/amazon.service.js', () => ({ AmazonService: class {
  isConfigured = async () => true
  fetchActiveCatalog = async () => [{ sku: 'A', title: 'A', price: 12.5, asin: 'B0A' }, { sku: 'B', title: 'B', price: 0, asin: 'B0B' }, { sku: 'C', title: 'C', asin: 'B0C' }]
} }))
vi.mock('../db.js', () => ({ default: { product: { upsert: vi.fn(async (args: any) => { upserts.push(args) }) } } }))
vi.mock('../utils/cron-observability.js', () => ({ recordCronRun: (_name: string, work: () => Promise<unknown>) => work() }))

it('🔴 only a price above 0 is taken over', async () => {
  const { runCatalogRefresh } = await import('./catalog-refresh.job.js')
  await runCatalogRefresh()
  expect(upserts.map((u) => u.update.basePrice)).toEqual([12.5, undefined, undefined])
})
