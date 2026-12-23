import { describe, expect, it } from 'vitest'
import { indexOrders, orderRefOf } from './views'

/**
 * N16 (owner round 2026-12-17, Session 3 PR 3): the brand's book says the SAME step of an order as the order's own page in the portal — the
 * step the office shows this customer by hand while it stands, else the facts. Only rows the office showed are read (D1); the book never
 * says "by hand". "Deliver directly" (before shipping) keeps following the facts. Made-up rows only.
 */
const order = (id: string, status: string) => ({ id, companyId: 'c1', customerSeq: 12, customerRef: null, status, promiseDate: null, currency: 'EUR' })
const hand = (orderId: string, step: string) => ({ id: `h-${orderId}`, orderId, step, setAt: new Date('2026-12-17T10:00:00Z') })

async function refOf(status: string, rows: ReturnType<typeof hand>[]) {
  const asked: unknown[] = []
  const client = {
    portalOrderRequest: { findMany: async () => [] },
    brandOrderProduction: { findMany: async () => [] },
    salesOrder: { findMany: async () => [order('o1', status)] },
    salesOrderStepSet: {
      findMany: async (args: { where: unknown }) => {
        asked.push(args.where)
        return rows
      },
    },
  }
  const record = { recordType: 'SalesOrder' as const, recordId: 'o1' }
  const index = await indexOrders(client as never, [record])
  return { ref: orderRefOf(index.of('SalesOrder', 'o1')!, record), asked }
}

describe('N16: the step of an order in the brand book', () => {
  it('a shown step by hand is the life; only rows shown to the customer are asked; the delivery switch follows the facts', async () => {
    const { ref, asked } = await refOf('IN_PRODUCTION', [hand('o1', 'SHIPPED')])
    expect(ref).toMatchObject({ life: 'SHIPPED', lifeNote: null, shipped: false })
    expect(asked).toEqual([{ orderId: { in: ['o1'] }, endedAt: null, showCustomer: true }])
    expect(JSON.stringify(ref)).not.toMatch(/hand/i)
  })
  it('none stands, or the facts say the same: the facts', async () => {
    expect((await refOf('IN_PRODUCTION', [])).ref.life).toBe('IN_PRODUCTION')
    expect((await refOf('CLOSED', [hand('o1', 'CONFIRMED')])).ref.life).toBe((await refOf('CLOSED', [])).ref.life)
  })
})
