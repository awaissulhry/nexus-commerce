import { describe, expect, it } from 'vitest'
import { EVENT_CATALOGUE } from '../events/catalogue'

/**
 * S5 N25 (server) — a Start for, its Undo and the pause a give makes are entered in the office too: production.operation_timed says so
 * (postedBy OFFICE). Without it the office's act ended in a 500 and rolled back.
 */
describe('production.operation_timed: who entered it', () => {
  const ID = '0190a000-0000-7000-8000-0000000000d1'
  const payload = { workOrderId: ID, number: 'DEMO-WO-0001', siteId: ID, bundleId: ID, scanId: ID, operationId: ID, operationSeq: 30, kind: 'START', pauseReasonCode: null, pieces: 0, team: 0 }
  const parse = (postedBy: string) => EVENT_CATALOGUE.get('production.operation_timed', 1)!.payload.safeParse({ ...payload, postedBy }).success

  it('the floor, the system and the office', () => {
    expect(['FLOOR', 'SYSTEM', 'OFFICE'].map(parse)).toEqual([true, true, true])
    expect(parse('PORTAL')).toBe(false)
  })
})
