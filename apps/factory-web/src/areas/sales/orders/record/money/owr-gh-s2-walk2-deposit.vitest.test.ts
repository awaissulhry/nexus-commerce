import { describe, expect, it } from 'vitest'
import { journeyOf } from '../../../../finance/_shared/model'
import { canOf, order, PAID, SCHEDULE_OPEN, TODAY } from '../../_demo/fixtures'
import type { DepositRequest, Order } from '../../api'
import { planOf } from './plan'

/**
 * owr-gh-s2-walk2-deposit (glitch hunt 12-07, S5's walk 2 on the look copy, rows E36 and E37): a deposit paid in full reads paid — on
 * the order's Money plan before the worker moved its step (the API's followDepositInCommand, on the payment's event), and on its
 * deposit invoice (TD02). No amount and no grain change: only the state words. Every name and number is made up.
 */

const withRequests = (value: Order, requests: DepositRequest[]): Order => ({ ...value, chain: { ...value.chain, depositRequests: requests } })
const plan = (value: Order) => planOf({ order: value, schedule: SCHEDULE_OPEN, settlement: null, can: { ...canOf('owner'), moneyPlan: false, links: false }, stepCan: { manageOrders: true, manageInvoices: true, waive: true }, today: TODAY, stillToPay: null })

describe('owr-gh-s2-walk2-deposit E36 — the deposit paid in full is Paid before its step follows it', () => {
  it('the request PAID, its step still OPEN (the follow not run yet): the row is Paid on the request\'s day, one payment step left', () => {
    expect(SCHEDULE_OPEN.steps[0]).toMatchObject({ kind: 'DEPOSIT', status: 'OPEN', depositRequestId: PAID.id })
    const model = plan(withRequests(order('IN_PRODUCTION'), [PAID]))
    const [deposit, balance] = model.rows
    expect(deposit!.kind).toBe('DEPOSIT')
    expect(deposit!.pill).toEqual({ word: { key: 'moneyTab.plan.pill.PAID' }, tone: 'success' })
    expect(deposit!.due).toEqual({ key: 'moneyTab.plan.due.paidOn', instants: { date: PAID.paidAt } })
    expect(deposit!.done && !deposit!.openAtFirst).toBe(true)
    expect(deposit!.left).toBeNull()
    expect(deposit!.short).toBeNull()
    // The amount as before (price grain), nothing else changed.
    expect(deposit!.amount).toBe(SCHEDULE_OPEN.steps[0]!.amount)
    // TotalsSection counts the rows not done: "1 payment step left", never 2.
    expect(model.rows.filter((row) => !row.done).length).toBe(1)
    expect(balance!.kind).toBe('BEFORE_SHIPPING')
    expect(balance!.done).toBe(false)
  })

  it('a request still OPEN with money on it stays Part paid (its step OPEN): only a PAID request moves the step', () => {
    const part = { ...PAID, status: 'OPEN' as const, paidAt: null, paidAmount: 100000 }
    const deposit = plan(withRequests(order('IN_PRODUCTION'), [part])).rows[0]!
    expect(deposit.pill).toEqual({ word: { key: 'moneyTab.plan.pill.PART' }, tone: 'warning' })
    expect(deposit.done).toBe(false)
  })
})

describe('owr-gh-s2-walk2-deposit E37 — a deposit invoice (TD02) says Paid, as its band does', () => {
  it('the Paid step of an issued TD02 is done (made for a deposit already paid); a credit note (TD04) keeps "not for this document"', () => {
    const steps = (docType: 'TD01' | 'TD02' | 'TD04', status: 'ISSUED' | 'DELIVERED' = 'ISSUED') => journeyOf({ status, docType, openAmount: 0 }, null)
    expect(steps('TD02').find((step) => step.key === 'paid')!.state).toBe('done')
    expect(steps('TD02', 'DELIVERED').find((step) => step.key === 'paid')!.state).toBe('done')
    expect(steps('TD04').find((step) => step.key === 'paid')!.state).toBe('skipped')
    // A goods invoice as before: Paid once delivered and nothing open.
    expect(steps('TD01').find((step) => step.key === 'paid')!.state).toBe('todo')
    expect(steps('TD01', 'DELIVERED').find((step) => step.key === 'paid')!.state).toBe('done')
  })
})
