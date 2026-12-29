import { describe, expect, it } from 'vitest'
import type { Reader } from '../quotes/store'
import { everyCut, readCuts } from './store'

/** 1 January 01:30 in Karachi, still 31 December in Italy. */
const NIGHT = new Date('2026-12-31T20:30:00.000Z')

/** One order line of a company, one leather cut of it in the night, and a bundle made an hour later. */
const read = (timezone: string): Reader =>
  ({
    salesOrderLine: { findFirst: async () => ({ order: { companyId: 'company-1' } }) },
    company: { findUnique: async () => ({ timezone }), findFirst: async () => ({ timezone }), findMany: async () => [{ id: 'company-1', timezone }] },
    workOrderSize: { findMany: async () => [{ id: 'cell-1', salesOrderLineId: 'line-1' }] },
    cutLogPiece: { findMany: async () => [{ workOrderSizeId: 'cell-1', serverTime: NIGHT }] },
    bundle: { findMany: async () => [{ workOrderSizeId: 'cell-1', createdAt: new Date(NIGHT.getTime() + 3_600_000) }] },
  }) as unknown as Reader

describe('the first cut of a line', () => {
  it('is of the day at the company of the order, not of Italy’s', async () => {
    expect((await readCuts(read('Asia/Karachi'), ['line-1'])).get('line-1')).toEqual({ day: '2027-01-01', leather: true })
    expect((await readCuts(read('Europe/Rome'), ['line-1'])).get('line-1')).toEqual({ day: '2026-12-31', leather: true })
  })

  it('each cut keeps its own moment beside it', async () => {
    expect((await everyCut(read('Asia/Karachi'), ['line-1'])).map((cut) => cut.at.toISOString())).toEqual(['2026-12-31T20:30:00.000Z', '2026-12-31T21:30:00.000Z'])
  })
})
