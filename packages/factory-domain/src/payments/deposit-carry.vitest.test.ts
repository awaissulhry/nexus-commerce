import { describe, expect, it } from 'vitest'
import { inCarryOrder, carryNote, carryRequestProblem, depositCarryPlan, type CarryRequest } from './deposit-carry'
import { creditReasonOfCausale, defaultRefundReason, REFUND_REASON_WORDS, REFUND_REASONS } from './refunds'

/** B-W2b-21: a deposit paid without a deposit invoice carried onto the order's invoice (Z8:01); why a refund pays back (Z8:02). Made-up figures. */

const paidNone: CarryRequest = { status: 'PAID', fiscalDocument: 'NONE', orderId: 'order-1', orderNumber: 'SO-2026-0007', currency: 'EUR' }

describe('which deposit is carried', () => {
  it('only a PAID deposit of an order that issues no deposit invoice', () => {
    expect(carryRequestProblem(paidNone)).toBeNull()
    // One with an invoice of its own: only the money no such invoice is due for is offered to the plan; nothing of it, nothing moves.
    expect(carryRequestProblem({ ...paidNone, fiscalDocument: 'TD02' })).toBeNull()
    expect(carryRequestProblem({ ...paidNone, fiscalDocument: 'TD02', status: 'OPEN' })).toBeNull()
    expect(depositCarryPlan({ ...paidNone, fiscalDocument: 'TD02' }, [], []).problem).toContain('has its own deposit invoice')
    // Half of it was paid when all its goods are invoiced: that half moves too.
    expect(carryRequestProblem({ ...paidNone, status: 'OPEN' })).toBeNull()
    expect(carryRequestProblem({ ...paidNone, status: 'CANCELLED' })).toContain('CANCELLED')
    expect(carryRequestProblem({ ...paidNone, orderId: null })).toContain('names no order yet')
  })
})

describe('where each allocation goes', () => {
  const allocations = [
    { id: 'a1', paymentId: 'p1', amount: 30_000 },
    { id: 'a2', paymentId: 'p2', amount: 6_000 },
  ]
  const invoice = (id: string, open: number) => ({ id, number: `FT-2026-000${id}`, currency: 'EUR', open })
  const went = (plan: ReturnType<typeof depositCarryPlan>) => plan.steps.map((step) => [step.allocationId, step.invoiceId, step.amount])
  it('an invoice named takes the money as far as it is open; the rest stays', () => {
    expect(depositCarryPlan(paidNone, allocations, [invoice('i1', 120_000)], 'i1')).toEqual({
      problem: null,
      amount: 36_000,
      stays: 0,
      steps: [
        { allocationId: 'a1', paymentId: 'p1', amount: 30_000, invoiceId: 'i1' },
        { allocationId: 'a2', paymentId: 'p2', amount: 6_000, invoiceId: 'i1' },
      ],
    })
    const part = depositCarryPlan(paidNone, allocations, [invoice('i1', 35_000), invoice('i2', 90_000)], 'i1')
    expect([part.problem, part.amount, part.stays, went(part)]).toEqual([null, 35_000, 1_000, [['a1', 'i1', 30_000], ['a2', 'i1', 5_000]]])
    expect(depositCarryPlan(paidNone, allocations, [invoice('i1', 0)], 'i1').problem).toContain('Nothing is open on invoice')
    expect(depositCarryPlan(paidNone, allocations, [invoice('i1', 120_000)], 'i9').problem).toContain('not an issued invoice')
  })
  it('none named: a deposit of 300, a first part delivery of 200, then one of 500', () => {
    const paid = [{ id: 'a1', paymentId: 'p1', amount: 30_000 }]
    const first = depositCarryPlan(paidNone, paid, [invoice('i1', 20_000)])
    expect([went(first), first.stays]).toEqual([[['a1', 'i1', 20_000]], 10_000])
    const second = depositCarryPlan(paidNone, [{ id: 'a2', paymentId: 'p1', amount: 10_000 }], [invoice('i1', 0), invoice('i2', 50_000)])
    expect([went(second), second.stays]).toEqual([[['a2', 'i2', 10_000]], 0])
    // Both are issued before anything moved: the oldest first, one payment on two invoices.
    expect(went(depositCarryPlan(paidNone, paid, [invoice('i1', 20_000), invoice('i2', 50_000)]))).toEqual([['a1', 'i1', 20_000], ['a1', 'i2', 10_000]])
    expect(went(depositCarryPlan(paidNone, allocations, [invoice('i1', 31_000), invoice('i2', 50_000)]))).toEqual([['a1', 'i1', 30_000], ['a2', 'i1', 1_000], ['a2', 'i2', 5_000]])
    expect(depositCarryPlan(paidNone, allocations, [invoice('i1', 0)]).problem).toContain('stay for its next invoice')
    expect(depositCarryPlan(paidNone, allocations, []).problem).toContain('has no issued invoice')
  })
  it('one step back: never by itself onto the invoice it was taken off, only when a person names it', () => {
    const not = new Set(['i1'])
    const invoices = [invoice('i1', 20_000), invoice('i2', 50_000)]
    expect(went(depositCarryPlan(paidNone, allocations, invoices, null, not))).toEqual([['a1', 'i2', 30_000], ['a2', 'i2', 6_000]])
    expect(depositCarryPlan(paidNone, allocations, [invoice('i1', 20_000)], null, not).problem).toContain('taken off the invoices of order SO-2026-0007 again')
    expect(went(depositCarryPlan(paidNone, allocations, invoices, 'i1', not))).toEqual([['a1', 'i1', 20_000]])
  })
  it('nothing left: carried already', () => {
    expect(depositCarryPlan(paidNone, [], [{ id: 'i1', number: 'FT-2026-00012', currency: 'EUR', open: 120_000 }]).problem).toContain('carried onto the invoice already')
  })
  it('the reversal says why, in the office’s words or the person’s', () => {
    expect(carryNote('SO-2026-0007', 'FT-2026-00012', null)).toBe('Deposit of order SO-2026-0007 carried onto invoice FT-2026-00012: the deposit issues no deposit invoice (fiscal document NONE).')
    expect(carryNote('SO-2026-0007', 'FT-2026-00012', ' Agreed with the customer ')).toBe('Agreed with the customer')
  })
})

describe('why a refund pays money back', () => {
  it('every reason has words in both languages', () => {
    for (const reason of REFUND_REASONS) expect(REFUND_REASON_WORDS[reason].it.length * REFUND_REASON_WORDS[reason].en.length).toBeGreaterThan(0)
  })
  it('reads the reason a credit note’s causale names', () => {
    expect(creditReasonOfCausale('Nota di credito: Reso merce - RMA SEED-RMA-0001 - rif. fattura n. FT-2026-00001 del 28/10/2026 (art. 26 DPR 633/1972)')).toBe('RETURN')
    expect(creditReasonOfCausale('Nota di credito: Restituzione acconto - rif. fattura n. FT-2026-00002 del 28/10/2026 (art. 26 DPR 633/1972)')).toBe('DEPOSIT_REFUND')
    expect(creditReasonOfCausale('Storno parziale')).toBeNull()
    expect(creditReasonOfCausale(null)).toBeNull()
  })
  it('a payment’s unplaced part is an overpayment; a credit note follows its lines, its causale, then what it credits', () => {
    expect(defaultRefundReason({ source: 'PAYMENT' })).toBe('OVERPAYMENT')
    expect(defaultRefundReason({ source: 'CREDIT_NOTE', fromReturn: true, creditReason: 'PRICE_REDUCTION' })).toBe('RETURN')
    expect(defaultRefundReason({ source: 'CREDIT_NOTE', creditReason: 'DEFECT' })).toBe('PRICE_ADJUSTMENT')
    expect(defaultRefundReason({ source: 'CREDIT_NOTE', creditReason: 'DEPOSIT_REFUND' })).toBe('DEPOSIT_BACK')
    expect(defaultRefundReason({ source: 'CREDIT_NOTE', creditReason: 'OTHER', creditsDeposit: true })).toBe('DEPOSIT_BACK')
    expect(defaultRefundReason({ source: 'CREDIT_NOTE', creditReason: null })).toBe('OTHER')
  })
})

describe('several orders on one invoice', () => {
  it('go onto it order by order, the order of the oldest deposit first', () => {
    const rows = [['a1', 'A'], ['b1', 'B'], ['a2', 'A']].map(([id, orderId]) => ({ id, orderId: orderId! }))
    expect(inCarryOrder(rows).map((row) => row.id)).toEqual(['a1', 'a2', 'b1'])
  })
})
