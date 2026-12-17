import { describe, expect, it } from 'vitest'
import type { CommandTools } from '../../../core/command'
import { endLineAsksInCommand } from './refuse'

/** s2-lines-tabs: the new lines that still wait when their order ends (the database's part: ended-with-order.pg). Every name is made up. */

const NOW = new Date('2026-12-17T10:00:00Z')
const ORDER = { id: 'order-1', companyId: 'company-1', partyId: 'customer-1' }
const WHY = 'The order was cancelled: the event was called off.'
const waiting = (id: string) => ({ id, status: 'ASKED', kind: 'DESCRIBED', description: `Made-up bag ${id}`, size: null, quantity: 3 })

function fakeTools(rows: readonly unknown[]) {
  const written: { where: unknown; data: Record<string, unknown> }[] = []
  const read: unknown[] = []
  const audits: Record<string, any>[] = []
  const events: Record<string, any>[] = []
  const tools = {
    now: NOW,
    tx: {
      $queryRaw: async () => [],
      orderLineAsk: {
        findMany: async ({ where }: { where: unknown }) => (read.push(where), rows),
        update: async (input: { where: unknown; data: Record<string, unknown> }) => (written.push({ where: input.where, data: input.data }), { id: 'x' }),
      },
    },
    audit: (row: Record<string, any>) => audits.push(row),
    emit: (event: Record<string, any>) => events.push(event),
  }
  return { tools: tools as unknown as CommandTools, written, read, audits, events }
}

describe('the new lines that wait when their order ends', () => {
  it('a system cancel: each is withdrawn with the order, nobody answers it, and the history says why', async () => {
    const { tools, written, read, audits, events } = fakeTools([waiting('a'), waiting('b')])
    expect(await endLineAsksInCommand(tools, ORDER, WHY, null)).toEqual(['a', 'b'])
    expect(read).toEqual([{ orderId: 'order-1', partyId: 'customer-1', status: 'ASKED' }]) // this order's and this customer's only
    expect(written.map((row) => row.where)).toEqual([{ id: 'a' }, { id: 'b' }])
    for (const row of written) expect(row.data).toEqual({ status: 'WITHDRAWN', withdrawnAt: NOW, version: { increment: 1 }, updatedAt: NOW })
    expect(audits).toHaveLength(2)
    expect(audits[0]).toMatchObject({ action: 'orders.lineAskWithdrawn', recordType: 'SalesOrder', recordId: 'order-1', before: { askId: 'a', status: 'ASKED' }, after: { status: 'WITHDRAWN', description: 'Made-up bag a', endedWithOrder: true, why: WHY }, reason: WHY })
    expect(events).toEqual([expect.objectContaining({ type: 'order_line_ask.withdrawn', payload: { orderId: 'order-1', partyId: 'customer-1', askIds: ['a', 'b'] } })])
  })

  it('a person\'s cancel: each is refused by that person with the cancel\'s words', async () => {
    const { tools, written, audits, events } = fakeTools([waiting('a')])
    expect(await endLineAsksInCommand(tools, ORDER, WHY, 'person-1')).toEqual(['a'])
    expect(written[0]!.data).toMatchObject({ status: 'REFUSED', refuseReason: WHY, answeredById: 'person-1', answeredAt: NOW })
    expect(audits[0]).toMatchObject({ action: 'orders.lineAskRefused', after: { status: 'REFUSED', byCancel: true }, reason: WHY })
    expect(events[0]).toMatchObject({ type: 'order_line_ask.answered', payload: { answer: 'REFUSED', askIds: ['a'] } })
  })

  it('none waits: nothing is written or told', async () => {
    const { tools, written, audits, events } = fakeTools([])
    expect(await endLineAsksInCommand(tools, ORDER, WHY, null)).toEqual([])
    expect([written, audits, events]).toEqual([[], [], []])
  })
})
