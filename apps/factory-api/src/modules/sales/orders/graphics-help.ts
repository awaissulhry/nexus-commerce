import type { FactoryClient } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { CommandTx } from '../../../core/command'
import { designSettledOf, GRAPHICS_HELP_GIVEN, type DesignerRecord } from './designer-helps'
import { ORDER_RECORD, REQUEST_RECORD } from './on-the-order'

/**
 * A customer's ask for help with the graphics of an order (../portal-orders/designer-help.ts): an audit row on the order, or on the Draft or
 * Sent order it came from. It waits for the office until the order is given to a designer (./designer.ts, `orders.designer.give`) after it.
 * Read with the caller's client in the TENANT's scope, for records the caller already walled. Ids only: never who asked or who helps.
 */

type Client = FactoryClient | CommandTx

export const GRAPHICS_HELP_ASKED = 'orders.designer.ask'

/** Of these records, the ones whose customer asked for help and nobody was given the graphics since. */
export async function graphicsHelpWaiting(client: Client, records: readonly DesignerRecord[]): Promise<Set<string>> {
  const orderIds = records.flatMap((record) => (isUuid(record.orderId) ? [record.orderId] : []))
  const requestIds = records.flatMap((record) => record.requestIds.filter((requestId) => isUuid(requestId)))
  const which = [...(orderIds.length > 0 ? [{ recordType: ORDER_RECORD, recordId: { in: orderIds } }] : []), ...(requestIds.length > 0 ? [{ recordType: REQUEST_RECORD, recordId: { in: requestIds } }] : [])]
  if (which.length === 0) return new Set()
  const rows = await client.auditLog.findMany({ where: { action: { in: [GRAPHICS_HELP_ASKED, GRAPHICS_HELP_GIVEN] }, OR: which }, select: { action: true, recordType: true, recordId: true, at: true }, orderBy: [{ at: 'asc' }, { id: 'asc' }] })
  const out = new Set<string>()
  const settled = await designSettledOf(client, orderIds)
  for (const record of records) {
    const own = rows.filter((row) => (row.recordType === ORDER_RECORD && row.recordId === record.orderId) || (row.recordType === REQUEST_RECORD && record.requestIds.includes(row.recordId ?? '')))
    // Asked before all of it was printed, or before it left: nobody waits for that any more.
    const until = record.orderId === record.id ? settled.get(record.id) : undefined
    const last = own.at(-1)
    if (last?.action === GRAPHICS_HELP_ASKED && (until === undefined || (until !== null && last.at > until))) out.add(record.id)
  }
  return out
}
