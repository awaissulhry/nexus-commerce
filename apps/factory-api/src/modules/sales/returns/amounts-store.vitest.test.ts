import { describe, expect, it } from 'vitest'
import { amountSumsOf, askedPiecesOf, checkOfLines, type AmountCell, type ProposalRow } from './amounts-store'

/**
 * s4 (N28; review #15): the pure parts of the amounts' store — the check of each row from its amounts in force, the pieces a row
 * was asked for after a split, the sums of a case. No database.
 */

const AT = new Date('2026-12-10T09:00:00.000Z')
let next = 0
const row = (lineId: string, side: 'BRAND' | 'FACTORY', amount: number, extra: Partial<ProposalRow> = {}): ProposalRow => ({
  id: `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`,
  returnId: 'r-1',
  returnLineId: lineId,
  side,
  amount,
  currency: 'EUR',
  note: null,
  acceptsId: null,
  enteredById: 'someone',
  withdrawnAt: null,
  withdrawnById: null,
  withdrawReason: null,
  createdAt: AT,
  ...extra,
})

const cell = (patch: Partial<AmountCell>): AmountCell => ({
  currency: 'EUR',
  lineValue: null,
  brandAmount: null,
  factoryAmount: null,
  amountMatch: 'NONE',
  amountDiff: null,
  agreedAmount: null,
  aboveValue: false,
  brandAt: null,
  factoryAt: null,
  ...patch,
})

describe('checkOfLines', () => {
  it('reads Equal, Not equal (factory − brand), Agreed and none from the amounts in force only', () => {
    const accepted = row('agreed', 'FACTORY', 4_000)
    const proposals = [
      row('equal', 'BRAND', 10_000),
      row('equal', 'FACTORY', 10_000),
      row('differ', 'BRAND', 48_000),
      row('differ', 'FACTORY', 44_000),
      accepted,
      row('agreed', 'BRAND', 4_000, { acceptsId: accepted.id }),
      row('one-side', 'BRAND', 9_000),
      // A withdrawn amount counts for nothing.
      row('one-side', 'FACTORY', 9_000, { withdrawnAt: AT, withdrawnById: 'someone', withdrawReason: 'replaced' }),
    ]
    const checks = checkOfLines(
      ['equal', 'differ', 'agreed', 'one-side', 'none'].map((id) => ({ id, value: 50_000 })),
      proposals,
    )
    expect(checks.get('equal')).toMatchObject({ amountMatch: 'EQUAL', agreedAmount: 10_000, amountDiff: 0 })
    expect(checks.get('differ')).toMatchObject({ amountMatch: 'NOT_EQUAL', amountDiff: -4_000, agreedAmount: null })
    expect(checks.get('agreed')).toMatchObject({ amountMatch: 'AGREED', agreedAmount: 4_000 })
    expect(checks.get('one-side')).toMatchObject({ amountMatch: 'NONE', brandAmount: 9_000, factoryAmount: null })
    expect(checks.get('none')).toMatchObject({ amountMatch: 'NONE', brandAmount: null, factoryAmount: null })
  })

  it('says when the agreed amount is above what the row is worth (a warning, never a refusal)', () => {
    const checks = checkOfLines([{ id: 'l', value: 3_000 }], [row('l', 'BRAND', 4_000), row('l', 'FACTORY', 4_000)])
    expect(checks.get('l')).toMatchObject({ amountMatch: 'EQUAL', agreedAmount: 4_000, aboveValue: true })
  })
})

describe('askedPiecesOf', () => {
  it('counts a line’s own pieces plus those of the lines split from it (the amounts stay on the parent)', () => {
    const asked = askedPiecesOf([
      { id: 'parent', quantity: 2, parentLineId: null },
      { id: 'split', quantity: 3, parentLineId: 'parent' },
      { id: 'split-of-split', quantity: 1, parentLineId: 'split' },
      { id: 'alone', quantity: 4, parentLineId: null },
    ])
    expect(Object.fromEntries(asked)).toEqual({ parent: 6, split: 4, 'split-of-split': 1, alone: 4 })
  })

  it('never loops on a broken chain', () => {
    const asked = askedPiecesOf([
      { id: 'a', quantity: 1, parentLineId: 'b' },
      { id: 'b', quantity: 1, parentLineId: 'a' },
    ])
    expect(asked.get('a')).toBe(2)
    expect(asked.get('b')).toBe(2)
  })
})

describe('amountSumsOf', () => {
  it('sums the case’s rows in its currency, counts the rows that differ and leaves another currency out', () => {
    const sums = amountSumsOf(
      [
        cell({ lineValue: 48_000, brandAmount: 48_000, factoryAmount: 44_000, amountMatch: 'NOT_EQUAL', amountDiff: -4_000 }),
        cell({ lineValue: 26_000, brandAmount: 26_000, factoryAmount: 26_000, amountMatch: 'EQUAL', agreedAmount: 26_000 }),
        cell({ lineValue: null }),
        cell({ currency: 'USD', lineValue: 99_000, brandAmount: 99_000 }),
      ],
      'EUR',
    )
    expect(sums).toEqual({ currency: 'EUR', lineValue: 74_000, brandTotal: 74_000, factoryTotal: 70_000, agreedTotal: 26_000, rowsNotEqual: 1 })
  })

  it('is null for a case without a row', () => {
    expect(amountSumsOf([], 'EUR')).toBeNull()
  })
})
