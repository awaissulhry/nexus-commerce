import { describe, expect, it } from 'vitest'
import { claimWithVat, creditSettles, keptOpen, keptStateOf, sureClaim, type TieCandidate } from './claims'

describe('a claim of broken goods beside the invoice', () => {
  it('is told with the VAT of its goods; two rates have no average', () => {
    expect(claimWithVat(1_890, ['22.00'])).toBe(2_306)
    expect(claimWithVat(10_000, ['22.00', '22.00'])).toBe(12_200)
    expect(claimWithVat(10_000, ['0.00'])).toBe(10_000)
    expect(claimWithVat(10_000, ['22.00', '4.00'])).toBeNull()
    expect(claimWithVat(10_000, [])).toBeNull()
  })
  it('two sums settle each other within two cents', () => {
    expect([creditSettles(2_306, 2_304), creditSettles(2_306, 2_303)]).toEqual([true, false])
  })
  it('what was kept back: open until the credit note, or a person, settles it', () => {
    const kept = (over: object = {}) => ({ amount: 2_306, credited: null, done: false, ...over })
    const claim = { status: 'ACCEPTED', remedy: 'CREDIT', creditWaits: false }
    expect([keptOpen(kept()), keptOpen(kept({ credited: 1_830 })), keptOpen(kept({ credited: 3_000 })), keptOpen(kept({ credited: 1_830, done: true }))]).toEqual([2_306, 476, -694, 0])
    expect([keptStateOf(kept(), claim), keptStateOf(kept(), { ...claim, status: 'CLOSED', creditWaits: true }), keptStateOf(kept(), { ...claim, status: 'CLOSED' }), keptStateOf(kept(), { ...claim, remedy: 'REPLACEMENT' }), keptStateOf(kept(), { ...claim, status: 'REJECTED' })]).toEqual(['WAITS', 'CREDIT_WAITS', 'NO_CREDIT', 'NO_CREDIT', 'NO_CREDIT'])
    expect([keptStateOf(kept({ credited: 2_305 }), claim), keptStateOf(kept({ credited: 1_830 }), claim), keptStateOf(kept({ credited: 3_000 }), claim), keptStateOf(kept({ done: true }), claim)]).toEqual([null, 'REST', 'MORE', null])
  })
})

describe('the one claim a credit note can only be for', () => {
  const claim = (id: string, over: Partial<TieCandidate> = {}): TieCandidate => ({ id, accepted: true, fits: true, sameOrder: true, sameGoods: true, noOrder: false, after: true, saidNo: false, ...over })

  it('is found when supplier, order, goods and sum are the same, and nothing else fits', () => {
    expect(sureClaim([claim('A')], 0)).toBe('A')
    expect(sureClaim([claim('A'), claim('B', { fits: false }), claim('C', { sameOrder: false })], 0)).toBe('A')
  })

  it('is nobody’s guess: a second one that fits, a twin of the credit note, other goods, a claim nobody answered, an older credit note, a no', () => {
    expect(sureClaim([claim('A'), claim('B')], 0)).toBeNull()
    expect(sureClaim([claim('A'), claim('B', { sameOrder: false, noOrder: true })], 0)).toBeNull()
    expect(sureClaim([claim('A'), claim('B', { accepted: false })], 0)).toBeNull()
    expect(sureClaim([claim('A')], 1)).toBeNull()
    for (const over of [{ accepted: false }, { fits: false }, { sameOrder: false }, { sameGoods: false }, { after: false }, { saidNo: true }]) expect(sureClaim([claim('A', over)], 0)).toBeNull()
  })
})
