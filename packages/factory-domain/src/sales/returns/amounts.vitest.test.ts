import { describe, expect, it } from 'vitest'
import {
  ABOVE_VALUE_WORDS,
  acceptRefusalOf,
  AMOUNT_LIMITS,
  AMOUNT_REFUSAL_WORDS,
  AMOUNT_REFUSALS,
  amountCheckOf,
  amountRefusalOf,
  inForceOf,
  proposalProblems,
  takeBackRefusalOf,
  WITHDRAW_ACTS,
  WITHDRAW_REASON_WORDS,
  withdrawActOf,
  withdrawReasonOf,
  type AmountRow,
} from './amounts'

/** s4 (N28): the two amounts of a return row — Your amount · Same? · Factory amount. */
const row = (over: Partial<AmountRow> & Pick<AmountRow, 'id' | 'side' | 'amount'>): AmountRow => ({ currency: 'EUR', acceptsId: null, withdrawnAt: null, ...over })
const brand = row({ id: 'b1', side: 'BRAND', amount: 48_000 })
const factory = row({ id: 'f1', side: 'FACTORY', amount: 44_000 })

describe('the amount check of a row', () => {
  it('reads ≠ with factory − brand on both doors, and no agreed amount', () => {
    expect(amountCheckOf({ brand, factory, value: 50_000 })).toEqual({ brandAmount: 48_000, factoryAmount: 44_000, amountMatch: 'NOT_EQUAL', amountDiff: -4_000, agreedAmount: null, aboveValue: false })
  })

  it('reads ✓ same when the two amounts are equal, and agreed when one side took the other’s', () => {
    expect(amountCheckOf({ brand: { ...brand, amount: 44_000 }, factory, value: 50_000 })).toMatchObject({ amountMatch: 'EQUAL', amountDiff: 0, agreedAmount: 44_000 })
    const took = row({ id: 'b2', side: 'BRAND', amount: 44_000, acceptsId: 'f1' })
    expect(amountCheckOf({ brand: took, factory, value: 50_000 })).toMatchObject({ amountMatch: 'AGREED', amountDiff: 0, agreedAmount: 44_000, aboveValue: false })
    const officeTook = row({ id: 'f2', side: 'FACTORY', amount: 48_000, acceptsId: 'b1' })
    expect(amountCheckOf({ brand, factory: officeTook, value: 50_000 }).amountMatch).toBe('AGREED')
  })

  it('reopens by itself when the taken row is replaced: the accept points at a withdrawn row', () => {
    const took = row({ id: 'b2', side: 'BRAND', amount: 44_000, acceptsId: 'f1' })
    const newOffer = row({ id: 'f3', side: 'FACTORY', amount: 42_000 })
    expect(amountCheckOf({ brand: took, factory: newOffer, value: 50_000 })).toMatchObject({ amountMatch: 'NOT_EQUAL', amountDiff: -2_000, agreedAmount: null })
  })

  it('reads none when a side has no amount (or only a withdrawn one)', () => {
    expect(amountCheckOf({ brand: null, factory, value: 50_000 })).toEqual({ brandAmount: null, factoryAmount: 44_000, amountMatch: 'NONE', amountDiff: null, agreedAmount: null, aboveValue: false })
    expect(amountCheckOf({ brand: { ...brand, withdrawnAt: '2026-12-17T10:00:00.000Z' }, factory: undefined, value: 50_000 })).toMatchObject({ brandAmount: null, amountMatch: 'NONE' })
  })

  it('warns, never refuses, when the agreed amount is above what the row is worth; a value not known is never exceeded', () => {
    expect(amountCheckOf({ brand: { ...brand, amount: 60_000 }, factory: { ...factory, amount: 60_000 }, value: 50_000 }).aboveValue).toBe(true)
    expect(amountCheckOf({ brand: { ...brand, amount: 60_000 }, factory: { ...factory, amount: 60_000 }, value: null }).aboveValue).toBe(false)
    expect(ABOVE_VALUE_WORDS.en).toMatch(/never goes above/)
    expect(ABOVE_VALUE_WORDS.it.length).toBeGreaterThan(10)
  })

  it('never compares amounts of two currencies', () => {
    expect(amountCheckOf({ brand: { ...brand, amount: 44_000, currency: 'GBP' }, factory, value: 50_000 })).toMatchObject({ amountMatch: 'NOT_EQUAL', amountDiff: null, agreedAmount: null })
  })

  it('finds a side’s amount in force among a row’s rows', () => {
    const rows = [{ ...brand, withdrawnAt: new Date('2026-12-16T10:00:00.000Z') }, row({ id: 'b2', side: 'BRAND', amount: 46_000 }), factory]
    expect(inForceOf(rows, 'BRAND')?.id).toBe('b2')
    expect(inForceOf(rows, 'FACTORY')?.id).toBe('f1')
    expect(inForceOf([], 'FACTORY')).toBeNull()
  })
})

describe('what may change, and the refusals in words', () => {
  it('checks an amount as typed: whole cents from 0 to the limit, words optional', () => {
    expect(proposalProblems(44_000)).toEqual([])
    expect(proposalProblems(0, 'As agreed on the phone')).toEqual([])
    expect(proposalProblems(-1).map((problem) => problem.path)).toEqual(['body/amount'])
    expect(proposalProblems(10.5).map((problem) => problem.path)).toEqual(['body/amount'])
    expect(proposalProblems(AMOUNT_LIMITS.amount + 1).map((problem) => problem.path)).toEqual(['body/amount'])
    expect(proposalProblems('44000').map((problem) => problem.path)).toEqual(['body/amount'])
    expect(proposalProblems(1, '  ').map((problem) => problem.path)).toEqual(['body/note'])
    expect(proposalProblems(1, 'x'.repeat(AMOUNT_LIMITS.note + 1)).map((problem) => problem.path)).toEqual(['body/note'])
  })

  it('holds the amounts of a closed return, a taken-out row and a decided row', () => {
    expect(amountRefusalOf({ status: 'REQUESTED', decided: false })).toBeNull()
    expect(amountRefusalOf({ status: 'RECEIVED', decided: false })).toBeNull()
    expect(amountRefusalOf({ status: 'CLOSED', decided: false })).toBe('CLOSED')
    expect(amountRefusalOf({ status: 'CANCELLED', decided: false, removed: true })).toBe('CLOSED')
    expect(amountRefusalOf({ status: 'AUTHORISED', decided: false, removed: true })).toBe('REMOVED')
    expect(amountRefusalOf({ status: 'INSPECTED', decided: true })).toBe('DECIDED')
  })

  it('takes the other side’s amount only when there is one, as it was read, and not agreed yet', () => {
    expect(acceptRefusalOf({ own: brand, other: factory, seen: 44_000 })).toBeNull()
    expect(acceptRefusalOf({ own: null, other: factory, seen: 44_000 })).toBeNull()
    expect(acceptRefusalOf({ own: brand, other: null, seen: 44_000 })).toBe('NOTHING_TO_ACCEPT')
    expect(acceptRefusalOf({ own: brand, other: { ...factory, withdrawnAt: '2026-12-17T10:00:00.000Z' }, seen: 44_000 })).toBe('NOTHING_TO_ACCEPT')
    expect(acceptRefusalOf({ own: brand, other: factory, seen: 43_000 })).toBe('STALE')
    expect(acceptRefusalOf({ own: row({ id: 'b2', side: 'BRAND', amount: 44_000, acceptsId: 'f1' }), other: factory, seen: 44_000 })).toBe('AGREED_ALREADY')
    expect(acceptRefusalOf({ own: { ...brand, amount: 44_000 }, other: factory, seen: 44_000 })).toBe('AGREED_ALREADY')
  })

  it('takes back only an accept', () => {
    expect(takeBackRefusalOf(row({ id: 'b2', side: 'BRAND', amount: 44_000, acceptsId: 'f1' }))).toBeNull()
    expect(takeBackRefusalOf(brand)).toBe('NOT_AGREED')
    expect(takeBackRefusalOf(null)).toBe('NOT_AGREED')
  })

  it('every refusal has its words in English and Italian, and none names an amount', () => {
    expect([...AMOUNT_REFUSALS]).toEqual(['CLOSED', 'DECIDED', 'REMOVED', 'NOTHING_TO_ACCEPT', 'STALE', 'AGREED_ALREADY', 'NOT_AGREED'])
    for (const code of AMOUNT_REFUSALS) {
      expect(AMOUNT_REFUSAL_WORDS[code].en.length, code).toBeGreaterThan(10)
      expect(AMOUNT_REFUSAL_WORDS[code].it.length, code).toBeGreaterThan(10)
      expect(JSON.stringify(AMOUNT_REFUSAL_WORDS[code]), code).not.toMatch(/\d|€/)
    }
  })
})

describe('automatic withdraws (review #9)', () => {
  it('gives every act fixed words of 1–500 characters in English and Italian, and reads either back', () => {
    for (const act of WITHDRAW_ACTS) {
      for (const words of [WITHDRAW_REASON_WORDS[act].en, WITHDRAW_REASON_WORDS[act].it]) {
        expect(words.trim().length, act).toBeGreaterThan(0)
        expect(words.length, act).toBeLessThanOrEqual(AMOUNT_LIMITS.reason)
        expect(withdrawActOf(words)).toBe(act)
      }
    }
    expect(withdrawReasonOf('REPLACED')).toBe('Replaced by a new amount.')
    expect(withdrawActOf('The customer called: we agreed 400.')).toBeNull()
    expect(withdrawActOf(null)).toBeNull()
  })
})
