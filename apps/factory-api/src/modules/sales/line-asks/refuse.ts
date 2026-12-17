import { LINE_ASK_REFUSED_ACTION } from '@nexus/factory-domain/sales/order-log/faces'
import type { CommandTools } from '../../../core/command'
import { cellsOfAsk, readAsks, type AskRow } from './store'

/**
 * s2-lines-tabs (session 2 PR 3): the refusal of new-line asks inside a command — the office's Refuse (./office.ts) and the cancel of their
 * order (change-requests/close-on-cancel.ts). The rows are locked by the caller and still ASKED.
 */
export async function refuseInCommand(tools: CommandTools, order: { readonly id: string; readonly companyId: string; readonly partyId: string }, rows: readonly AskRow[], reason: string, byId: string, byCancel = false): Promise<void> {
  for (const row of rows) {
    await tools.tx.orderLineAsk.update({ where: { id: row.id }, data: { status: 'REFUSED', refuseReason: reason, answeredAt: tools.now, answeredById: byId, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
    tools.audit({ action: LINE_ASK_REFUSED_ACTION, recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, before: { askId: row.id, status: row.status, ...cellsOfAsk(row) }, after: { askId: row.id, status: 'REFUSED', refuseReason: reason, ...(byCancel ? { byCancel: true } : {}) }, reason })
  }
  tools.emit({ type: 'order_line_ask.answered', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, partyId: order.partyId, askIds: rows.map((row) => row.id), answer: 'REFUSED', lineIds: [], amendmentId: null } })
}

/**
 * Inside the cancel of the order (change-requests/close-on-cancel.ts): the new lines that still wait are refused with the cancel's words,
 * as its waiting change requests are — nothing waits on a cancelled order.
 */
export async function refuseAsksInCancel(tools: CommandTools, order: { readonly id: string; readonly companyId: string; readonly partyId: string }, answer: string, byId: string): Promise<string[]> {
  await tools.tx.$queryRaw`SELECT a.id FROM "OrderLineAsk" a WHERE a."orderId" = ${order.id}::uuid AND a.status = 'ASKED' ORDER BY a.id FOR UPDATE`
  const rows = (await readAsks(tools.tx, order.id)).filter((row) => row.status === 'ASKED')
  if (rows.length > 0) await refuseInCommand(tools, order, rows, answer, byId, true)
  return rows.map((row) => row.id)
}
