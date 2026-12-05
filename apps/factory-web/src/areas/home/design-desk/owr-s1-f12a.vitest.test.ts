import { describe, expect, it } from 'vitest'
import { deskSchema } from './api'
import { deskJobSubOf } from './model'

/**
 * owr-s1-f12a (OFFICE-ORDERS 45; prototype office.js:81 `custOf(o).name · plural(piecesOf(o), 'piece') · LIFE_WORD[o.life]`): a design
 * card's sub-line is "customer · N pieces · state"; an older answer without them keeps the card's former line.
 */
const words = { pieces: (count: number) => `${count} ${count === 1 ? 'piece' : 'pieces'}`, life: (life: string) => ({ CONFIRMED: 'Confirmed', SENT: 'Sent' })[life] ?? life }

describe('owr-s1-f12a: the design card\'s sub-line', () => {
  it('customer · N pieces · state', () => {
    expect(deskJobSubOf({ party: { name: 'Seed Racing' }, pieces: 12, life: 'CONFIRMED' }, words)).toBe('Seed Racing · 12 pieces · Confirmed')
    expect(deskJobSubOf({ party: { name: 'Seed Racing' }, pieces: 1, life: 'SENT' }, words)).toBe('Seed Racing · 1 piece · Sent')
  })

  it('an older answer (no pieces, no state, or an approval without its customer): none — the card keeps its former line', () => {
    expect(deskJobSubOf({ party: { name: 'Seed Racing' } }, words)).toBeNull()
    expect(deskJobSubOf({ party: null, pieces: 3, life: 'SENT' }, words)).toBeNull()
    expect(deskJobSubOf({ pieces: 3, life: 'SENT' }, words)).toBeNull()
  })

  it('the read takes the new fields, and an older answer without them still reads', () => {
    const base = { asked: [{ kind: 'ORDER', id: 'o-1', number: 'SO-1', subject: null, party: { code: 'C1', name: 'Seed Racing' }, why: 'GIVEN', since: '2026-12-05T09:00:00Z', picture: null }], approvals: [{ approvalId: 'a-1', orderId: 'o-1', number: 'SO-1', subject: null, kind: 'ARTWORK', sentAt: '2026-12-05T09:00:00Z', state: 'OPEN' }], codes: null, floor: [] }
    const old = deskSchema.parse(base)
    expect([old.asked[0]!.pieces, old.asked[0]!.life, old.approvals[0]!.party]).toEqual([undefined, undefined, undefined])
    const now = deskSchema.parse({ ...base, asked: [{ ...base.asked[0], pieces: 4, life: 'CONFIRMED' }], approvals: [{ ...base.approvals[0], party: { code: 'C1', name: 'Seed Racing' }, pieces: 4, life: 'CONFIRMED' }] })
    expect([now.asked[0]!.pieces, now.asked[0]!.life, now.approvals[0]!.pieces, now.approvals[0]!.life]).toEqual([4, 'CONFIRMED', 4, 'CONFIRMED'])
  })
})
