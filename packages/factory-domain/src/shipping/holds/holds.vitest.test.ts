import { describe, expect, it } from 'vitest'
import { placeProblems, placeRefusal, reasonsInForce, releasePermissionFor, releaseProblems, releaseRefusal, waitsForCreditOnly, type HoldFacts } from './holds'
import { SHIPPING_HOLDS_ADDS, SHIPPING_HOLDS_MANAGE, SHIPPING_HOLDS_RELEASE } from './permissions'
import { addedAfterYes, addedWords, COUNTED_AGAIN_WORDS, LIFT_WORDS, OFF_AGAIN_WORDS, systemHoldPlan, wantedHolds, whoSaidYes, yesWords, type SystemHoldFacts } from './system'

// Made-up facts: dates, numbers and codes are invented for the test.
const at = (iso: string) => new Date(iso)
const hold = (over: Partial<HoldFacts>): HoldFacts => ({ id: 'h1', reason: 'CUSTOMER_REQUEST', placedAt: at('2026-11-10T08:00:00Z'), placedById: 'person-1', releasedAt: null, releasedById: null, ...over })

describe('goods that wait for the credit limit alone', () => {
  it('only the system\'s own credit hold: any other one, or a person\'s, stops the goods as before', () => {
    const system = { reason: 'CREDIT', bySystem: true }
    expect([[system], [], [system, { reason: 'QUALITY', bySystem: false }], [{ reason: 'CREDIT', bySystem: false }], [{ reason: 'OTHER', bySystem: true }]].map(waitsForCreditOnly)).toEqual([true, false, false, false, false])
  })
})

describe('placing and releasing a hold (LOG-017)', () => {
  it('needs words for OTHER only, at most 2000 characters', () => {
    expect(placeProblems({ reason: 'OTHER', words: ' ' })).toMatchObject([{ path: 'words', message: 'Say in words why the shipment is held.' }])
    expect(placeProblems({ reason: 'CUSTOMER_REQUEST' })).toEqual([])
    expect(placeProblems({ reason: 'QUALITY', words: 'x'.repeat(2001) })[0]!.path).toBe('words')
    expect(releaseProblems('')).toHaveLength(1)
    expect(releaseProblems('The customer paid by transfer.')).toEqual([])
  })

  it('holds only a shipment that has not left, once per reason in force', () => {
    expect(placeRefusal({ number: 'SH-1', status: 'SHIPPED' }, 'QUALITY', [])?.code).toBe('NOT_OPEN')
    expect(placeRefusal({ number: 'SH-1', status: 'PACKED' }, 'QUALITY', [hold({ reason: 'QUALITY' })])?.code).toBe('ALREADY_HELD')
    expect(placeRefusal({ number: 'SH-1', status: 'PACKED' }, 'QUALITY', [hold({ reason: 'QUALITY', releasedAt: at('2026-11-11T08:00:00Z') })])).toBeNull()
    expect(placeRefusal({ number: 'SH-1', status: 'DRAFT' }, 'CREDIT', [hold({ reason: 'QUALITY' })])).toBeNull()
  })

  it('lets only allowed roles release: money and system holds need shipping.holds.release', () => {
    expect(releasePermissionFor('CUSTOMER_REQUEST', false)).toBe(SHIPPING_HOLDS_MANAGE)
    expect(releasePermissionFor('BALANCE_UNPAID', false)).toBe(SHIPPING_HOLDS_RELEASE)
    expect(releasePermissionFor('OTHER', true)).toBe(SHIPPING_HOLDS_RELEASE)
    const desk = (permission: string) => permission === SHIPPING_HOLDS_MANAGE
    expect(releaseRefusal('SH-1', hold({ reason: 'QUALITY' }), desk)).toBeNull()
    expect(releaseRefusal('SH-1', hold({ reason: 'CREDIT' }), desk)?.code).toBe('MAY_NOT_RELEASE')
    expect(releaseRefusal('SH-1', hold({ reason: 'QUALITY', placedById: null }), desk)?.message).toMatch(/system's hold/)
    expect(releaseRefusal('SH-1', hold({ releasedAt: at('2026-11-11T08:00:00Z') }), () => true)?.code).toBe('NOT_IN_FORCE')
    // The system's own for credit goes with a yes to the credit, whoever may release the others.
    expect(releaseRefusal('SH-1', hold({ reason: 'CREDIT', placedById: null }), () => true)?.code).toBe('NEEDS_A_YES')
    expect(releaseRefusal('SH-1', hold({ reason: 'CREDIT' }), () => true)).toBeNull()
  })

  it('lists the reasons in force in their order, and gives the warehouse and finance their permissions', () => {
    expect(reasonsInForce([hold({ reason: 'OTHER' }), hold({ reason: 'CREDIT' }), hold({ reason: 'QUALITY', releasedAt: at('2026-11-11T08:00:00Z') })])).toEqual(['CREDIT', 'OTHER'])
    expect(SHIPPING_HOLDS_ADDS).toEqual({ warehouse: [SHIPPING_HOLDS_MANAGE], finance: [SHIPPING_HOLDS_MANAGE, SHIPPING_HOLDS_RELEASE] })
  })
})

describe("the system's holds (FIN-079, LQ1:01)", () => {
  const base: SystemHoldFacts = { customerCode: 'TEST-C1', orderNumber: 'SO-TEST-1', balanceOpenSince: null, creditHeld: null, holds: [] }

  // owb- (order workflow, S3 ss1 step 1.4; R39 (a)): flipped — the balance before shipping is no longer a hold (a warning when the
  // goods leave, modules/shipping); the system lifts its old balance holds, never a person's.
  it('never wants the balance before shipping, open or not, and lifts its own old balance hold', () => {
    const open = { ...base, balanceOpenSince: at('2026-11-01T09:00:00Z') }
    expect(wantedHolds(open)).toEqual([])
    expect(systemHoldPlan(open).place).toEqual([])
    const placed = hold({ id: 'sys', reason: 'BALANCE_UNPAID', placedById: null })
    expect(systemHoldPlan({ ...open, holds: [placed] }).lift.map((row) => row.id)).toEqual(['sys'])
    expect(systemHoldPlan({ ...base, holds: [placed] }).lift.map((row) => row.id)).toEqual(['sys'])
    expect(LIFT_WORDS.BALANCE_UNPAID).toMatch(/no longer holds the shipment/)
  })

  it("never lifts a person's balance hold (the hand hold stays), and never places one again", () => {
    const personal = hold({ id: 'p', reason: 'BALANCE_UNPAID', placedById: 'person-1' })
    expect(systemHoldPlan({ ...base, balanceOpenSince: at('2026-11-01T09:00:00Z'), holds: [personal] })).toEqual({ place: [], lift: [] })
    const letGo = hold({ id: 'sys', reason: 'BALANCE_UNPAID', placedById: null, releasedAt: at('2026-11-05T10:00:00Z'), releasedById: 'finance-1' })
    expect(systemHoldPlan({ ...base, balanceOpenSince: at('2026-11-06T09:00:00Z'), holds: [letGo] }).place).toEqual([])
  })

  // owr-s2-21 (pin moved: account holds mapped to CREDIT, QUALITY and OTHER shipment holds) — the Owner, 2026-11-30 13:02: a customer hold
  // stops only new orders; running orders ship. The facts no longer carry the account holds: only the credit check holds a shipment.
  it('wants the CREDIT hold from the credit check alone, in the same words; nothing else', () => {
    expect(wantedHolds(base)).toEqual([])
    const since = at('2026-11-03T09:00:00Z')
    expect(wantedHolds({ ...base, creditHeld: { since } })).toEqual([{ reason: 'CREDIT', since, words: 'TEST-C1 is over the credit limit: the shipment waits until finance lets it go, and the hold lifts itself when the credit allows it.' }])
    expect(wantedHolds({ ...base, creditHeld: { since: null } })).toEqual([expect.objectContaining({ reason: 'CREDIT', since: new Date(0) })])
    expect(Object.keys(base)).not.toContain('accountHolds')
  })

  it('lifts its own old QUALITY and OTHER holds (placed for an account hold) in words that say why; a person\'s stays; the credit hold stays while held', () => {
    const quality = hold({ id: 'q', reason: 'QUALITY', placedById: null })
    const other = hold({ id: 'o', reason: 'OTHER', placedById: null })
    const persons = hold({ id: 'p', reason: 'OTHER', placedById: 'person-1' })
    const credit = hold({ id: 'c', reason: 'CREDIT', placedById: null })
    const plan = systemHoldPlan({ ...base, creditHeld: { since: at('2026-11-01T09:00:00Z') }, holds: [quality, other, persons, credit] })
    expect(plan.lift.map((row) => row.id)).toEqual(['q', 'o'])
    expect(plan.place).toEqual([])
    expect(LIFT_WORDS.QUALITY).toBe("A customer's account hold no longer holds a shipment: only new orders wait, running orders ship.")
    expect(LIFT_WORDS.OTHER).toBe(LIFT_WORDS.QUALITY)
    // Without the credit check's hold, its own CREDIT hold lifts too (its words as before).
    expect(systemHoldPlan({ ...base, holds: [credit] }).lift.map((row) => row.id)).toEqual(['c'])
    expect(LIFT_WORDS.CREDIT).toBe("The customer's credit allows the shipment now: the account hold for credit is released and the credit check lets it go.")
  })
})

describe('the words of a hold for the credit are read back as they were written', () => {
  it('who said yes, and how many pieces were added after it; no other words are taken for either', () => {
    expect(whoSaidYes(yesWords('Seed Fiona'))).toBe('Seed Fiona')
    expect(addedAfterYes(addedWords(3))).toBe(3)
    for (const words of [null, '', ...Object.values(LIFT_WORDS), OFF_AGAIN_WORDS, COUNTED_AGAIN_WORDS]) expect([whoSaidYes(words), addedAfterYes(words)]).toEqual([null, null])
    expect(addedAfterYes(yesWords('Seed Fiona'))).toBeNull()
    expect(whoSaidYes(addedWords(3))).toBeNull()
  })
})
