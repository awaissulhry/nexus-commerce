/**
 * SAFE-3 / SAFE-3b (Bulk Operations) — the job options each outbound job is added with.
 *
 * 🔴 WHAT THIS GUARDS.
 *   1. `fireOutboundJobs` and a stock movement pass the table's priority to the queue: a sale's stock push 1, another
 *      stock push 2, price and text 10, everything else 5.
 *   2. No outbound job is added without one: every `'sync-job'` add in the API passes its options through
 *      `withOutboundPriority` (a source scan, so a new add cannot forget it).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ addJob: vi.fn() }))
vi.mock('../lib/queue.js', () => ({ outboundSyncQueue: { name: 'outbound-sync' }, readCacheQueue: null, searchIndexQueue: null, redis: null, addJobSafely: (...a: unknown[]) => h.addJob(...a) }))
vi.mock('../db.js', () => ({ default: { product: { findUnique: async () => null } } }))

import { fireOutboundJobs } from './outbound-enqueue.js'
import { afterStockMovementCommit } from './stock-movement.service.js'

beforeEach(() => { h.addJob.mockReset(); h.addJob.mockResolvedValue({ enqueued: true }) })
const optsByJob = () => Object.fromEntries(h.addJob.mock.calls.map(call => [call[3].jobId, call[3]]))

describe('SAFE-3b — the priority each outbound job is added with', () => {
  it('fireOutboundJobs: price and text 10, stock 2, everything else 5', async () => {
    await fireOutboundJobs([
      { id: 'q-price', productId: 'p1', syncType: 'PRICE_UPDATE', holdUntil: null },
      { id: 'q-text', productId: 'p1', syncType: 'CONTENT_UPDATE', holdUntil: null },
      { id: 'q-stock', productId: 'p1', syncType: 'QUANTITY_UPDATE', holdUntil: null },
      { id: 'q-sync', productId: 'p1', syncType: 'LISTING_SYNC', holdUntil: null },
    ], { source: 'TEST' })
    expect(optsByJob()).toEqual({
      'q-price': { delay: 0, jobId: 'q-price', priority: 10 },
      'q-text': { delay: 0, jobId: 'q-text', priority: 10 },
      'q-stock': { delay: 0, jobId: 'q-stock', priority: 2 },
      'q-sync': { delay: 0, jobId: 'q-sync', priority: 5 },
    })
  })

  it('a stock movement: a sale\'s push 1 (sent at once), a manual edit\'s push 2 (after its hold)', async () => {
    const result = (id: string) => ({ cascade: { queuedSyncIds: [id] }, stockout: { resolvedLocationId: null, prevAvailable: 0, nextAvailable: 0 } }) as never
    await afterStockMovementCommit({ productId: 'p1', reason: 'ORDER_PLACED' } as never, result('q-sale'))
    await afterStockMovementCommit({ productId: 'p1', reason: 'MANUAL_ADJUSTMENT' } as never, result('q-manual'))
    const opts = optsByJob()
    expect(opts['q-sale']).toMatchObject({ delay: 0, jobId: 'q-sale', priority: 1 })
    expect(opts['q-manual']).toMatchObject({ jobId: 'q-manual', priority: 2 })
    expect(opts['q-manual'].delay).toBeGreaterThan(0)
  })
})

describe('SAFE-3b — no outbound job without a priority', () => {
  const src = fileURLToPath(new URL('..', import.meta.url))
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : files(path)
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : []
  })

  it('every \'sync-job\' add passes its options through withOutboundPriority', () => {
    const adds: Array<{ at: string; call: string }> = []
    for (const file of files(src)) {
      const text = readFileSync(file, 'utf8')
      for (let i = text.indexOf("'sync-job'"); i !== -1; i = text.indexOf("'sync-job'", i + 1)) {
        // The rest of the call: from the job name to the end of its statement (an add is a few lines long).
        const end = text.indexOf('\n\n', i)
        adds.push({ at: `${relative(src, file)}:${text.slice(0, i).split('\n').length}`, call: text.slice(i, Math.min(end === -1 ? text.length : end, i + 700)) })
      }
    }
    // Every add to the outbound queue is one of these: a job under another name would go past the check below without its priority.
    const toTheQueue = files(src).flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/addJobSafely\(\s*outboundSyncQueue\b|\boutboundSyncQueue\s*\.\s*add(?:Bulk)?\(/g)].map(() => relative(src, file)))
    expect(toTheQueue.length).toBeGreaterThanOrEqual(12)
    expect(adds.map((add) => add.at.split(':')[0]).sort()).toEqual(toTheQueue.sort())
    expect(adds.filter(add => !add.call.includes('withOutboundPriority(')).map(add => add.at)).toEqual([])
  })
})
