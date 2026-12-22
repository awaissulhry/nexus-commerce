import { describe, expect, it } from 'vitest'
import { deskSchema } from './api'

/** A card says the customer and the pieces; an older answer without them still reads. */
describe('what a design card says of its order', () => {
  it('the read takes the new fields, and an older answer without them still reads', () => {
    const base = { asked: [{ kind: 'ORDER', id: 'o-1', number: 'SO-1', subject: null, party: { code: 'C1', name: 'Seed Racing' }, why: 'GIVEN', since: '2026-12-05T09:00:00Z', picture: null }], approvals: [{ approvalId: 'a-1', orderId: 'o-1', number: 'SO-1', subject: null, kind: 'ARTWORK', sentAt: '2026-12-05T09:00:00Z', state: 'OPEN' }], codes: null, floor: [] }
    const old = deskSchema.parse(base)
    expect([old.asked[0]!.pieces, old.asked[0]!.life, old.approvals[0]!.party]).toEqual([undefined, undefined, undefined])
    const now = deskSchema.parse({ ...base, asked: [{ ...base.asked[0], pieces: 4, life: 'CONFIRMED' }], approvals: [{ ...base.approvals[0], party: { code: 'C1', name: 'Seed Racing' }, pieces: 4, life: 'CONFIRMED' }] })
    expect([now.asked[0]!.pieces, now.asked[0]!.life, now.approvals[0]!.pieces, now.approvals[0]!.life]).toEqual([4, 'CONFIRMED', 4, 'CONFIRMED'])
  })
})
