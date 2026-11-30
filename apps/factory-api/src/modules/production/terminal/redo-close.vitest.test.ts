import { describe, expect, it } from 'vitest'
import { CLIENT_SCAN_ID } from '@nexus/factory-domain/production/scans/rules'
import { costingHandlers } from '../../costing/actual/handlers'
import { earningsHandlers } from '../../people/earnings/jobs'
import { REDO_CLOSE_REASON, redoCloseClientId } from './redo-close'

/**
 * owr-s5-13 (look row W-93; the Owner's yes of 2026-11-30: "The redo round adds no pay and no cost") — the redo round writes a START
 * (the worker's tap) and a HAND_BACK (its Done closes the stretch: ./redo-close.ts), never a REPORT, a CORRECTION or a PARTIAL. What
 * pays and what costs never reads those two: written, not run (Owner rule: checks at the end). The PostgreSQL side (no earnings, no
 * cost entry, no scan event after a whole round) is ./redo-start.pg.vitest.test.ts.
 */

/** A caller the handler may not touch: any read or command throws. */
const untouchable = new Proxy({}, { get: () => { throw new Error('the handler read or wrote for a timing mark') } })

const timed = (kind: 'START' | 'HAND_BACK') => ({
  eventId: `00000000-0000-7000-8000-00000000000${kind === 'START' ? 1 : 2}`,
  type: 'production.operation_timed',
  subject: '00000000-0000-7000-8000-000000000010',
  companyId: '00000000-0000-7000-8000-000000000011',
  siteId: '00000000-0000-7000-8000-000000000012',
  payload: { workOrderId: '00000000-0000-7000-8000-000000000010', number: 'SEED-WO-0001', bundleId: '00000000-0000-7000-8000-000000000013', scanId: '00000000-0000-7000-8000-000000000014', operationId: '00000000-0000-7000-8000-000000000015', operationSeq: 10, kind, pauseReasonCode: null, pieces: 0, team: 0, postedBy: 'FLOOR' },
})

describe('the redo round adds no pay and no cost (W-93)', () => {
  it('earnings: a START or a HAND_BACK is time, never pieces — the handler returns before it reads anything', async () => {
    const handler = earningsHandlers().find((entry) => entry.name === 'people.earningsFromScan')!
    expect(handler.events).toContain('production.operation_timed')
    for (const kind of ['START', 'HAND_BACK'] as const) {
      await expect(handler.handle(timed(kind) as never, { caller: untouchable, attempt: 1 } as never)).resolves.toBeUndefined()
    }
  })

  it('cost: the cost ledger never listens to a timing mark (it books LABOUR from a REPORT or a CORRECTION)', () => {
    for (const handler of costingHandlers()) expect(handler.events).not.toContain('production.operation_timed')
  })

  it('the closing HAND_BACK: a client scan id the floor\'s rule takes, and short words', () => {
    expect(redoCloseClientId('0190f0e2-4c1d-7a3b-9e55-2f1c8d7a6b10')).toMatch(CLIENT_SCAN_ID)
    expect(REDO_CLOSE_REASON.length).toBeLessThanOrEqual(200)
  })
})
