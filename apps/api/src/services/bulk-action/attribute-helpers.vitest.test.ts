/**
 * SAFE-1 (Bulk Operations, 2026-12-08) — a bulk job's ATTRIBUTE_UPDATE never writes fulfilment.
 *
 * 🔴 WHAT THIS GUARDS. `fulfillmentMethod` was in the job's scalar allow-list, so a bulk job (or an automation rule
 * that starts one) could clear it on many products and flip their FBA verdict (`lib/amazon-fulfillment.ts`). The
 * preview now skips it and the apply throws the Matrix sentence. Pure helpers plus the service's apply, with a
 * database that throws if touched.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, bulkJobQueue: null, channelSyncQueue: null, addJobSafely: vi.fn() }))

import { BULK_FULFILMENT_REFUSAL } from '../../lib/amazon-fulfillment.js'
import { ATTRIBUTE_SCALAR_ALLOWLIST, readProductAttribute } from './attribute-helpers.js'

describe('readProductAttribute', () => {
  it('🔴 fulfillmentMethod and fulfillmentChannel are refused with the Matrix sentence', () => {
    for (const name of ['fulfillmentMethod', 'fulfillmentChannel']) {
      expect(ATTRIBUTE_SCALAR_ALLOWLIST.has(name)).toBe(false)
      expect(readProductAttribute({ fulfillmentMethod: 'FBA', fulfillmentChannel: 'FBA' }, name)).toEqual({ currentValue: null, kind: 'unsupported', refusal: BULK_FULFILMENT_REFUSAL })
    }
  })

  it('control: an allowed column still reads as a scalar', () => {
    expect(readProductAttribute({ brand: 'Brand X' }, 'brand')).toEqual({ currentValue: 'Brand X', kind: 'scalar' })
  })
})

describe('ATTRIBUTE_UPDATE apply', () => {
  it('🔴 throws the Matrix sentence before anything is written', async () => {
    const { BulkActionService } = await import('../bulk-action.service.js')
    const untouchable = new Proxy({}, { get: () => { throw new Error('the database was touched') } })
    const service = new BulkActionService(untouchable as never) as unknown as {
      processAttributeUpdate(item: unknown, payload: unknown, jobId: string): Promise<unknown>
    }
    // The literal words, not the import: the job must stop on the refusal, not on the untouchable database.
    const failure = await service.processAttributeUpdate({ id: 'p1', fulfillmentMethod: 'FBA' }, { attributeName: 'fulfillmentMethod', value: null }, 'job-1')
      .then(() => null, (err: Error) => err.message)
    expect(failure).toBe('Fulfilment changes use the Matrix\'s Set fulfilment… action. A bulk change never sets it.')
  })
})
