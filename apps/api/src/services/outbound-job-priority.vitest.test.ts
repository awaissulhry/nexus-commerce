/**
 * SAFE-3 (Bulk Operations) — stock pushes leave before price and text pushes.
 *
 * 🔴 WHAT THIS GUARDS. BullMQ 5 takes a job with NO priority before any prioritized job, and a lower number first. A
 * price or text push gets 10, so a quantity push (none, or 1 for a sale) always leaves first: a big price change no
 * longer holds a sale's stock push back. Checked on the job options `fireOutboundJobs` passes to the queue.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ addJob: vi.fn() }))
vi.mock('../lib/queue.js', () => ({ outboundSyncQueue: { name: 'outbound-sync' }, addJobSafely: (...a: unknown[]) => h.addJob(...a) }))
vi.mock('../db.js', () => ({ default: {} }))

import { fireOutboundJobs } from './outbound-enqueue.js'
import { outboundJobPriority, PRICE_CONTENT_JOB_PRIORITY } from './outbound-job-priority.js'

beforeEach(() => { h.addJob.mockReset(); h.addJob.mockResolvedValue({ enqueued: true }) })

describe('SAFE-3 — the job priority of an outbound push', () => {
  it('price and text pushes get 10; stock and every other push get none (taken first)', () => {
    expect(PRICE_CONTENT_JOB_PRIORITY).toBe(10)
    expect(outboundJobPriority('PRICE_UPDATE')).toBe(10)
    expect(outboundJobPriority('CONTENT_UPDATE')).toBe(10)
    for (const type of ['QUANTITY_UPDATE', 'LISTING_SYNC', 'FULL_SYNC', 'UNPUBLISH_LISTING', null, undefined]) expect(outboundJobPriority(type)).toBeUndefined()
  })

  it('fireOutboundJobs passes it to the queue, and nothing for a stock push', async () => {
    await fireOutboundJobs([
      { id: 'q-price', productId: 'p1', syncType: 'PRICE_UPDATE', holdUntil: null },
      { id: 'q-text', productId: 'p1', syncType: 'CONTENT_UPDATE', holdUntil: null },
      { id: 'q-stock', productId: 'p1', syncType: 'QUANTITY_UPDATE', holdUntil: null },
    ], { source: 'TEST' })
    const opts = Object.fromEntries(h.addJob.mock.calls.map(call => [call[3].jobId, call[3]]))
    expect(opts['q-price']).toEqual({ delay: 0, jobId: 'q-price', priority: 10 })
    expect(opts['q-text']).toEqual({ delay: 0, jobId: 'q-text', priority: 10 })
    expect(opts['q-stock']).toEqual({ delay: 0, jobId: 'q-stock' })
  })
})
