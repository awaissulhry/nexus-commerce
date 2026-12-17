import { LINE_ASK_REFUSED_ACTION, LINE_ASK_WITHDRAWN_ACTION } from '@nexus/factory-domain/sales/order-log/faces'
import type { CommandTools } from '../../../core/command'
import { ASK_COLUMNS, cellsOfAsk, type AskRow } from './store'

/**
 * s2-lines-tabs (session 2 PR 3): the refusal of new-line asks inside a command — the office's Refuse (./office.ts) and the cancel of their
 * order (endLineAsksInCommand below). The rows are locked by the caller and still ASKED.
 */
export async function refuseInCommand(tools: CommandTools, order: { readonly id: string; readonly companyId: string; readonly partyId: string }, rows: readonly AskRow[], reason: string, byId: string, byCancel = false): Promise<void> {
  for (const row of rows) {
    await tools.tx.orderLineAsk.update({ where: { id: row.id }, data: { status: 'REFUSED', refuseReason: reason, answeredAt: tools.now, answeredById: byId, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
    tools.audit({ action: LINE_ASK_REFUSED_ACTION, recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, before: { askId: row.id, status: row.status, ...cellsOfAsk(row) }, after: { askId: row.id, status: 'REFUSED', refuseReason: reason, ...(byCancel ? { byCancel: true } : {}) }, reason })
  }
  tools.emit({ type: 'order_line_ask.answered', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, partyId: order.partyId, askIds: rows.map((row) => row.id), answer: 'REFUSED', lineIds: [], amendmentId: null } })
}

/** The new lines that ended with their order, nobody answering them: WITHDRAWN, and the history says why (as its change requests end there). */
async function withdrawWithOrder(tools: CommandTools, order: { readonly id: string; readonly companyId: string; readonly partyId: string }, rows: readonly AskRow[], why: string): Promise<void> {
  for (const row of rows) {
    await tools.tx.orderLineAsk.update({ where: { id: row.id }, data: { status: 'WITHDRAWN', withdrawnAt: tools.now, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
    tools.audit({ action: LINE_ASK_WITHDRAWN_ACTION, recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, before: { askId: row.id, status: row.status }, after: { askId: row.id, status: 'WITHDRAWN', ...cellsOfAsk(row), endedWithOrder: true, why }, reason: why })
  }
  tools.emit({ type: 'order_line_ask.withdrawn', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, partyId: order.partyId, askIds: rows.map((row) => row.id) } })
}

/**
 * The order ends (CANCELLED or CLOSED; its row holds that state already, the database checks it): the new lines that still wait end with
 * it, inside the same command. A person's cancel (`byId`) refuses them with its words, as its waiting change requests are
 * (change-requests/close-on-cancel.ts). No office person (a system cancel there; the close of the order, orders/asks-follow.ts endAsksOf):
 * the database lets only an office person refuse, so they end as WITHDRAWN. No new line stays asked on an order that ended.
 */
export async function endLineAsksInCommand(tools: CommandTools, order: { readonly id: string; readonly companyId: string; readonly partyId: string }, why: string, byId: string | null): Promise<string[]> {
  await tools.tx.$queryRaw`SELECT a.id FROM "OrderLineAsk" a WHERE a."orderId" = ${order.id}::uuid AND a.status = 'ASKED' ORDER BY a.id FOR UPDATE`
  const rows = await tools.tx.orderLineAsk.findMany({ where: { orderId: order.id, partyId: order.partyId, status: 'ASKED' }, select: ASK_COLUMNS, orderBy: { id: 'asc' } })
  if (rows.length === 0) return []
  if (byId) await refuseInCommand(tools, order, rows, why, byId, true)
  else await withdrawWithOrder(tools, order, rows, why)
  return rows.map((row) => row.id)
}
