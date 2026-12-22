import { describe, expect, it } from 'vitest'
import { neverBilledPartsOf, orderMoneyPartsOf, type OrderMoneyLine } from '../orders/later-columns'
import { ADDS_UP_KEYS, addsUpOf, MONEY_WORDS, noticeProblem, stepStateOf } from './money'

/** owb- po2.2: the customer's Money tab — a step's state and when "I paid" is refused (design § 5m "no loophole"). */
describe('the payment plan’s steps', () => {
  const today = '2026-11-28'
  it('paid, part paid, due, late and later', () => {
    expect(stepStateOf({ amount: 300, paid: 300, due: '2026-11-01', settled: false, dueWithoutDay: true }, today)).toBe('PAID')
    expect(stepStateOf({ amount: 300, paid: 0, due: null, settled: true, dueWithoutDay: false }, today)).toBe('PAID')
    expect(stepStateOf({ amount: 300, paid: 100, due: '2026-11-01', settled: false, dueWithoutDay: true }, today)).toBe('PART_PAID')
    expect(stepStateOf({ amount: 300, paid: 0, due: '2026-11-27', settled: false, dueWithoutDay: true }, today)).toBe('LATE')
    expect(stepStateOf({ amount: 300, paid: 0, due: today, settled: false, dueWithoutDay: true }, today)).toBe('DUE')
    expect(stepStateOf({ amount: 300, paid: 0, due: '2026-12-20', settled: false, dueWithoutDay: true }, today)).toBe('LATER')
    expect(stepStateOf({ amount: 700, paid: 0, due: null, settled: false, dueWithoutDay: false }, today)).toBe('LATER')
    expect(stepStateOf({ amount: 300, paid: 0, due: null, settled: false, dueWithoutDay: true }, today)).toBe('DUE')
  })

  // owr-s1-money (P rec.js:626 `asked`): a step paid on the invoice, its invoice issued — due from the invoice on, late after its own day.
  it('an asked step (its invoice issued): DUE before its day and on it, LATE after; paid and part paid as any step', () => {
    const today = '2026-11-30'
    expect(stepStateOf({ amount: 700, paid: 0, due: '2026-12-30', settled: false, dueWithoutDay: false, asked: true }, today)).toBe('DUE')
    expect(stepStateOf({ amount: 700, paid: 0, due: today, settled: false, dueWithoutDay: false, asked: true }, today)).toBe('DUE')
    expect(stepStateOf({ amount: 700, paid: 0, due: '2026-11-29', settled: false, dueWithoutDay: false, asked: true }, today)).toBe('LATE')
    expect(stepStateOf({ amount: 700, paid: 200, due: '2026-12-30', settled: false, dueWithoutDay: false, asked: true }, today)).toBe('PART_PAID')
    expect(stepStateOf({ amount: 700, paid: 700, due: '2026-12-30', settled: false, dueWithoutDay: false, asked: true }, today)).toBe('PAID')
    // Not asked (no invoice yet): later, as before.
    expect(stepStateOf({ amount: 700, paid: 0, due: '2026-12-30', settled: false, dueWithoutDay: false }, today)).toBe('LATER')
  })
})

describe('"I paid: tell the factory…"', () => {
  const today = '2026-11-28'
  it('refused when nothing is still to pay, for no amount, above what is open, or on a day ahead', () => {
    expect(noticeProblem({ amount: 100, stillToPay: 0, paidOn: today, today })).toBe('NOTHING_TO_PAY')
    expect(noticeProblem({ amount: 0, stillToPay: 500, paidOn: today, today })).toBe('AMOUNT')
    expect(noticeProblem({ amount: 501, stillToPay: 500, paidOn: today, today })).toBe('TOO_MUCH')
    expect(noticeProblem({ amount: 500, stillToPay: 500, paidOn: '2026-11-29', today })).toBe('FUTURE')
    expect(noticeProblem({ amount: 500, stillToPay: 500, paidOn: '2026-11-20', today })).toBeNull()
  })

  it('says every refusal in English and Italian ("voi")', () => {
    for (const words of Object.values(MONEY_WORDS)) {
      expect(words.en.length).toBeGreaterThan(10)
      expect(words.it.length).toBeGreaterThan(10)
    }
    expect(MONEY_WORDS.STEP.it).toContain('Scegliete')
  })
})

/**
 * Next round 2026-12-18 (A4): "How it adds up" came to total − credit notes − paid, so with pieces closed short (walk T13) it did not reach
 * still to pay. Every part of the ONE rule is a row now: the sum IS still to pay — closed short, credited, written off, paid too much.
 */
describe('how it adds up (addsUpOf)', () => {
  // 17 pieces of € 100 + 22 % VAT (one line), 4 closed short: never billed = 4/17 of 2074.00 = 488.00.
  const line: OrderMoneyLine = { quantity: 17, closedShortQuantity: 4, feeCredited: false, netAmount: 170000, vatAmount: 37400 }
  const sumOf = (rows: readonly { readonly amount: number }[]) => rows.reduce((sum, row) => sum + row.amount, 0)
  // Next round (Q1 = A): a charge of € 50 + 22 % VAT the factory credited — never billed, in its own row (Cancelled charges).
  const fee: OrderMoneyLine = { quantity: 1, closedShortQuantity: null, feeCredited: true, netAmount: 5000, vatAmount: 1100 }
  const rowsFor = (paid: number, invoice?: { creditedGross: number; writtenOff: number }, goods: OrderMoneyLine = line, fees: readonly OrderMoneyLine[] = []) => {
    const lines = [goods, ...fees]
    const charges = fees.reduce((sum, row) => sum + row.netAmount, 0)
    const vat = lines.reduce((sum, row) => sum + row.vatAmount, 0)
    const orderTotal = 170000 + charges + vat
    const facts = { grossAmount: orderTotal, lines, depositPlaced: paid, depositRefunded: 0, invoices: invoice ? [{ placed: 0, refunded: 0, creditedGross: invoice.creditedGross, writtenOff: invoice.writtenOff, part: 1, whole: 1 }] : [] }
    const parts = orderMoneyPartsOf(facts)
    return { parts, rows: addsUpOf({ lines: 170000, charges, vat, orderTotal, neverBilled: parts.neverBilled, neverBilledFees: neverBilledPartsOf(lines).fees, credited: parts.credited, paid: parts.paid, writtenOff: parts.writtenOff }) }
  }
  const amountOf = (rows: readonly { readonly key: string; readonly amount: number }[], key: string) => rows.find((row) => row.key === key)!.amount

  it('the words are the number: pieces closed short and a credited charge are two rows; together the ONE rule\'s never billed', () => {
    const { parts, rows } = rowsFor(50000, undefined, line, [fee])
    expect(parts.neverBilled).toBe(48800 + 6100)
    expect([amountOf(rows, 'NEVER_BILLED'), amountOf(rows, 'CANCELLED_CHARGES')]).toEqual([-48800, -6100])
    expect(sumOf(rows)).toBe(parts.balance)
    // Only pieces: no charge row (0, never −0); only a credited charge: no pieces row.
    expect(Object.is(amountOf(rowsFor(50000).rows, 'CANCELLED_CHARGES'), 0)).toBe(true)
    const onlyFee = rowsFor(0, undefined, { ...line, closedShortQuantity: null }, [fee])
    expect([amountOf(onlyFee.rows, 'NEVER_BILLED'), amountOf(onlyFee.rows, 'CANCELLED_CHARGES')]).toEqual([0, -6100])
    expect(sumOf(onlyFee.rows)).toBe(onlyFee.parts.balance)
  })

  it('every key, in order; the cancelled pieces are a row (− never billed) and the sum is still to pay', () => {
    const { parts, rows } = rowsFor(50000)
    expect(rows.map((row) => row.key)).toEqual([...ADDS_UP_KEYS])
    expect(parts.neverBilled).toBe(48800)
    expect(rows.find((row) => row.key === 'NEVER_BILLED')!.amount).toBe(-48800)
    expect(sumOf(rows)).toBe(parts.balance)
    expect(parts.balance).toBe(207400 - 48800 - 50000)
    // A zero part is 0, never −0.
    expect(Object.is(rows.find((row) => row.key === 'CREDIT_NOTES')!.amount, 0)).toBe(true)
  })

  it('with a credit note and a write-off, the sum is still to pay', () => {
    const { parts, rows } = rowsFor(50000, { creditedGross: 10000, writtenOff: 300 })
    expect(rows.find((row) => row.key === 'WRITTEN_OFF')!.amount).toBe(-300)
    expect(sumOf(rows)).toBe(parts.balance)
  })

  it('paid in full before 4 pieces were cancelled: paid too much is its row (a plus), still to pay 0, the sum 0', () => {
    const { parts, rows } = rowsFor(207400)
    expect(parts.balance).toBe(0)
    expect(rows.find((row) => row.key === 'PAID_TOO_MUCH')!.amount).toBe(48800)
    expect(sumOf(rows)).toBe(0)
  })
})
