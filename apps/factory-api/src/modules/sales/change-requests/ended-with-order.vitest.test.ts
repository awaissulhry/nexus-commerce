import { describe, expect, it } from 'vitest'
import type { CommandTools } from '../../../core/command'
import { closeRequestsInCancel, endRequestsWithOrder, requestsToEnd } from './close-on-cancel'

/** s2-lines-tabs: the change requests that still wait when their order ends, nobody answering (the database's part: line-asks/ended-with-order.pg). */

const NOW = new Date('2026-12-17T10:00:00Z')
const ORDER = { id: 'order-1', companyId: 'company-1', partyId: 'customer-1', language: 'en' }
const CLOSED = 'The order was closed.'
const request = (id: string, counter: string | null = null) => ({ id, kind: 'CHANGE', status: counter ? 'COUNTERED' : 'OPEN', partyId: 'customer-1', companyId: 'company-1', counterApprovalId: counter })
const ANSWERS: Record<string, string> = { agreed: 'APPROVED', refused: 'REFUSED' }

function fakeTools(rows: readonly unknown[], named: readonly string[] = []) {
  const written: { id: string; data: Record<string, unknown> }[] = []
  const audits: Record<string, any>[] = []
  const reads: Record<string, any>[] = []
  const tx = {
    $queryRaw: async () => [],
    orderChangeRequest: {
      findMany: async ({ where }: { where: Record<string, any> }) => (reads.push(where), rows),
      update: async (input: { where: { id: string }; data: Record<string, unknown> }) => (written.push({ id: input.where.id, data: input.data }), { id: input.where.id }),
    },
    approvalRequest: { findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, status: ANSWERS[where.id], reversedAt: null }) },
    auditLog: { count: async ({ where }: { where: { recordId: string } }) => (named.includes(where.recordId) ? 1 : 0) },
    orderLineAsk: { findMany: async () => [] },
  }
  const tools = { now: NOW, context: { audience: 'system' }, tx, audit: (row: Record<string, any>) => audits.push(row), emit: () => undefined }
  return { tools: tools as unknown as CommandTools, tx: tx as never, written, audits, reads }
}

describe('a change request that waits when its order ends', () => {
  it('closed: withdrawn by the system, and both histories say the order was closed, never "cancelled"', async () => {
    const { tools, written, audits, reads } = fakeTools([request('a'), request('b', 'refused')])
    expect(await endRequestsWithOrder(tools, ORDER, CLOSED)).toEqual({ ended: ['a', 'b'], agreed: [] })
    expect(reads).toEqual([{ orderId: 'order-1', status: { in: ['OPEN', 'COUNTERED'] } }])
    expect(written).toEqual(['a', 'b'].map((id) => ({ id, data: { status: 'WITHDRAWN', withdrawnAt: NOW, updatedAt: NOW, version: { increment: 1 } } })))
    expect(audits.map((row) => [row.action, row.recordId, row.reason, row.after.endedWithOrder])).toEqual(
      ['a', 'b'].flatMap((id) => [
        ['orders.endChangeRequest', id, CLOSED, true],
        ['orders.changeRequestWithdrawn', 'order-1', CLOSED, true],
      ]),
    )
    expect(JSON.stringify(audits)).not.toMatch(/cancel/i)
  })

  it('a counter-offer the customer agreed to stays, and is named in the history once', async () => {
    const rows = [request('a', 'agreed')]
    const first = fakeTools(rows)
    expect(await requestsToEnd(first.tx, 'order-1')).toBe(1)
    expect(await endRequestsWithOrder(first.tools, ORDER, CLOSED)).toEqual({ ended: [], agreed: ['a'] })
    expect(first.written).toEqual([])
    expect(first.audits[0]).toMatchObject({ action: 'orders.endChangeRequest', after: { status: 'COUNTERED', endedWithOrder: false, counterAgreed: true, why: CLOSED } })
    // The event comes again: nothing to do, and nothing said twice.
    const again = fakeTools(rows, ['a'])
    expect(await requestsToEnd(again.tx, 'order-1')).toBe(0)
    expect(await endRequestsWithOrder(again.tools, ORDER, CLOSED)).toEqual({ ended: [], agreed: ['a'] })
    expect(again.audits).toEqual([])
  })

  it('a system cancel ends them by the same rule, with its own words', async () => {
    const { tools, written, audits } = fakeTools([request('a')])
    expect(await closeRequestsInCancel(tools, ORDER, { reason: 'Made-up: nobody paid.' })).toEqual(['a'])
    expect(written).toMatchObject([{ id: 'a', data: { status: 'WITHDRAWN' } }])
    expect(audits[0]!.after).toMatchObject({ endedWithOrder: true, why: 'The order was cancelled: Made-up: nobody paid.' })
  })
})
