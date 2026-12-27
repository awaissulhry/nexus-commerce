/** "Show the SKUs" on Health: a nightly run names the SKUs it failed on in its own summary, and the health read takes them out again. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ runs: [] as Array<Record<string, unknown>>, forecast: vi.fn(), sweep: vi.fn() }))
vi.mock('../../db.js', () => ({
  default: { cronRun: { create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { const run = { id: `run-${h.runs.length}`, ...data }; h.runs.push(run); return run }), update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(h.runs.find((r) => r.id === where.id)!, data)) } },
}))
vi.mock('../advertising/ads-settled-facts.js', () => ({ primeSettledWindow: vi.fn(async () => undefined) }))
vi.mock('../forecast.service.js', () => ({ generateForecastsForAll: h.forecast }))
vi.mock('../auto-po.service.js', () => ({ runAutoPoSweep: h.sweep }))

import { FAILED_SKUS_MAX, failedSkusTail, readFailedSkus } from './failed-skus.js'
import { runForecastTick } from '../../jobs/forecast.job.js'
import { runAutoPoCronOnce } from '../../jobs/auto-po-replenishment.job.js'

beforeEach(() => { h.runs = [] })

describe('the end of a summary', () => {
  it('goes in and comes out; a SKU stands once, A to Z; a SKU may hold spaces, commas and dots', () => {
    const summary = `errors=3${failedSkusTail(['GALE, M', 'A.1', 'GALE, M', 'Boot 43'])}`
    expect(summary).toBe('errors=3 · failed SKUs: A.1; Boot 43; GALE, M')
    expect(readFailedSkus(summary)).toEqual({ summary: 'errors=3', failed: { skus: ['A.1', 'Boot 43', 'GALE, M'], more: 0 } })
  })
  it('nothing failed: nothing is written; an old summary stays as it was', () => {
    expect(failedSkusTail([])).toBe('')
    expect(readFailedSkus('series=4 rows=360 errors=2')).toEqual({ summary: 'series=4 rows=360 errors=2', failed: null })
    expect(readFailedSkus(null)).toEqual({ summary: null, failed: null })
  })
  it('a bad night does not fill the row: the first names, and how many more', () => {
    const { failed } = readFailedSkus(failedSkusTail(Array.from({ length: FAILED_SKUS_MAX + 12 }, (_, i) => `S${String(i).padStart(3, '0')}`)))
    expect([failed!.skus.length, failed!.skus[0], failed!.more]).toEqual([FAILED_SKUS_MAX, 'S000', 12])
  })
})

describe('the runs', () => {
  const forecast = (errors: Array<{ identity: string; error: string }>) => ({ seriesProcessed: 4, rowsWritten: 180, durationMs: 1, byRegime: {}, errors })
  it('the forecast: a series that failed makes the run "partly", with the SKUs by name', async () => {
    h.forecast.mockResolvedValueOnce(forecast([{ identity: 'GALE-M|AMAZON|IT', error: 'x' }, { identity: 'GALE-M|EBAY|GLOBAL', error: 'x' }, { identity: 'A|B|AMAZON|DE', error: 'x' }]))
    await runForecastTick()
    expect(h.runs[0]).toMatchObject({ status: 'PARTIAL', outputSummary: 'series=4 rows=180 errors=3 · failed SKUs: A|B; GALE-M' })
  })
  it('the forecast: all well is a success without names', async () => {
    h.forecast.mockResolvedValueOnce(forecast([]))
    await runForecastTick()
    expect(h.runs[0]).toMatchObject({ status: 'SUCCESS', outputSummary: 'series=4 rows=180 errors=0' })
  })
  it('auto-PO: the SKUs of the order that could not be made', async () => {
    h.sweep.mockResolvedValueOnce({ posCreated: 1, eligibleCount: 3, errorCount: 1, runLogId: 'r', suppliers: [{ decision: 'CREATED', lines: [{ sku: 'OK' }] }, { decision: 'FAILED', lines: [{ sku: 'BOOT-43' }, { sku: 'BOOT-42' }] }] })
    await runAutoPoCronOnce()
    expect(h.runs[0]).toMatchObject({ status: 'PARTIAL', outputSummary: '1 POs from 3 eligible recs (errors=1) · failed SKUs: BOOT-42; BOOT-43' })
  })
})
