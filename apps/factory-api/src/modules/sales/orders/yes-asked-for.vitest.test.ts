import { describe, expect, it } from 'vitest'
import { snapshotOf, type OrderSnapshot } from '@nexus/factory-domain/sales/amendments/amendments'
import { PRICE_REASONS } from '@nexus/factory-domain/sales/amendments/reasons'
import type { CommandTools } from '../../../core/command'
import type { RequestRef } from '../../../platform/approvals-out/adapter'
import { acceptedChangeFees } from '../../invoicing/from-shipment/fees'
import { REACCEPTANCE_ADAPTER } from './reacceptance'

/**
 * A yes is a yes to what its page named, the fees with it, and the ask keeps what that was. An ask from before this rule (no such row)
 * named its own version only: its yes never bills the fee of an earlier one. Every name, number and amount is made up.
 */

/** One line of some pieces at a price. */
const at = (price: number, pieces: number): OrderSnapshot =>
  snapshotOf({ customerRef: null, requestedDate: null, promiseDate: null, paymentTerms: null, currency: 'EUR', taxMode: 'IT_B2B', netAmount: price * pieces * 100, vatAmount: 0, grossAmount: price * pieces * 100 }, [
    { id: 'L1', seq: 10, kind: 'SIZE_GRID', styleId: 'S', colourwayId: 'C', description: null, note: null, quantity: pieces, unitPrice: String(price), netAmount: price * pieces * 100, vatRatePct: '22.00', vatAmount: 0, closedShortQuantity: null, sizes: [{ size: '50', quantity: pieces, unitPrice: null }] },
  ] as never)

const change = (revision: number, before: OrderSnapshot, after: OrderSnapshot, more: Record<string, unknown>) => ({ id: `a${revision}`, orderId: 'order-1', companyId: 'company-1', revision, before, after, reacceptanceNeeded: true, priceDeltaLines: null, feeAmount: null, depositRequestId: null, order: { id: 'order-1', number: 'SO-1', currency: 'EUR', status: 'CONFIRMED' }, ...more })
/** A piece more with a fee of 25.00, then a split with an office remark for its reason, then a price typed on Prices. */
const CHANGES = [
  change(1, at(100, 10), at(100, 11), { reason: 'One more, cut on its own.', feeAmount: 2500 }),
  change(2, at(100, 11), at(100, 8), { reason: 'They pay late.', reacceptanceNeeded: false }),
  change(3, at(100, 8), at(120, 8), { reason: PRICE_REASONS.typed }),
]

/** The order with its third version asked; `audits`: the rows its history holds; `status`: the customer's answer to it. */
function world(status: 'OPEN' | 'APPROVED') {
  const audits: { action?: string; recordId: string; after?: unknown; reason?: string }[] = []
  const matches = (wanted: unknown, value: unknown): boolean => wanted === undefined || (typeof wanted === 'object' && wanted !== null ? ((wanted as { in?: unknown[] }).in?.includes(value) ?? true) : wanted === value)
  const asks = [{ id: 'ask-3', recordId: 'a3', status }]
  const tables: Record<string, unknown> = {
    salesOrderAmendment: {
      findMany: async ({ where }: { where: { feeAmount?: unknown } }) => (where.feeAmount ? CHANGES.filter((row) => row.feeAmount) : CHANGES),
      findUnique: async ({ where }: { where: { id: string } }) => CHANGES.find((row) => row.id === where.id) ?? null,
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => CHANGES.find((row) => row.id === where.id),
    },
    approvalRequest: { findMany: async ({ where }: { where: { status?: unknown; recordId?: unknown } }) => asks.filter((ask) => matches(where.status, ask.status) && matches(where.recordId, ask.recordId)) },
    auditLog: { findMany: async ({ where }: { where: { action: unknown } }) => audits.filter((row) => matches(where.action, row.action)) },
    style: { findMany: async ({ where }: { where: { id: unknown } }) => [{ id: 'S', code: 'MADE-UP', name: 'Made-up suit' }].filter((row) => matches(where.id, row.id)) },
    colourway: { findMany: async ({ where }: { where: { id: unknown } }) => [{ id: 'C', code: 'RED', name: 'Red' }].filter((row) => matches(where.id, row.id)) },
  }
  const db = new Proxy(tables, { get: (known, name) => known[name as string] ?? { findMany: async () => [], findUnique: async () => null } })
  const tools = { tx: db, now: new Date('2026-12-17T10:00:00Z'), context: { audience: 'office', actorId: 'person-1' }, audit: (row: (typeof audits)[number]) => audits.push(row) } as unknown as CommandTools
  return { db: db as never, tools, audits }
}
const REQUEST = { id: 'ask-3', companyId: 'company-1', recordId: 'a3', recordType: 'SalesOrderAmendment' } as RequestRef

describe('what a yes is a yes to', () => {
  it('asked now: the ask keeps the versions its page names, and the yes to it bills the fee of the first', async () => {
    const { db, tools, audits } = world('APPROVED')
    await REACCEPTANCE_ADAPTER.onAsked!(tools, REQUEST)
    expect(audits).toEqual([{ action: 'orders.yesAskedFor', recordType: 'SalesOrder', recordId: 'order-1', companyId: 'company-1', after: { approvalRequestId: 'ask-3', amendmentId: 'a3', revision: 3, names: [1, 2, 3] }, reason: 'The customer is asked to accept: revision 1, 2, 3.' }])
    expect((await acceptedChangeFees(db, ['order-1'])).map((fee) => [fee.revision, fee.feeAmount])).toEqual([[1, 2500]])
  })

  it('asked before this rule: the page shows its own version with the price of its line and no earlier fee, and the yes to it never bills one', async () => {
    const { db } = world('APPROVED')
    const page = await REACCEPTANCE_ADAPTER.content(db, REQUEST, 'en')
    expect([page.priceFacts, page.revisedOrder!.diff.lines.map((line) => [line.piecesBefore, line.piecesAfter, line.priceChanged])]).toEqual([[{ label: 'Made-up suit · Red', value: '8 × €120.00' }], [[8, 8, true]]])
    expect(await acceptedChangeFees(db, ['order-1'])).toEqual([])
  })

  it('not answered yet: nothing is accepted; a version this command put back is not named', async () => {
    const { db, tools, audits } = world('OPEN')
    await REACCEPTANCE_ADAPTER.onAsked!(tools, REQUEST, 1)
    expect(audits[0]!.after).toMatchObject({ names: [2, 3] })
    expect(await acceptedChangeFees(db, ['order-1'])).toEqual([])
  })

  it('"Why it changed": the words typed on a change that asks for a yes; a remark typed on a split is the office\'s', async () => {
    const { db, tools } = world('OPEN')
    await REACCEPTANCE_ADAPTER.onAsked!(tools, REQUEST)
    const page = await REACCEPTANCE_ADAPTER.content(db, REQUEST, 'en')
    expect(page.revisedOrder!.reason).toBe('One more, cut on its own.')
    expect(JSON.stringify(page)).not.toMatch(/pay late|Prices sheet/)
    // A yes to it is a yes to every price: the line's, and the fee of the change its page names.
    expect(page.priceFacts!.map((fact) => fact.label)).toEqual(['Made-up suit · Red', 'Change fee'])
    // The whole difference since the last yes: 10 pieces at 100 → 8 at 120.
    expect(page.revisedOrder!.diff.lines.map((line) => [line.piecesBefore, line.piecesAfter, line.priceChanged])).toEqual([[10, 8, true]])
  })
})
