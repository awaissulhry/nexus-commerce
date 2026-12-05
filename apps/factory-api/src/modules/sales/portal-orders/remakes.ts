import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command' // owr-buildc-f5f6s: the order read's own client (a command's answer too)
import { customerNumberOf } from '@nexus/factory-domain/sales/customer-numbers'

/**
 * owr-s2-1 (R5 P15 "Remake of order 13" on the sheet's rows; the order record's own rule, owb-po-lms1, now in ONE place): the past
 * order each record of the customer remakes, by the customer's own number —
 *
 *   a reorder   its Draft/Sent order of source REORDER (an ORDER: the requests it was confirmed from; a Draft or Sent row: itself)
 *               copied order lines (PortalOrderRequestLine.sourceOrderLineId) → their order, the party's own, never itself; the
 *               most named wins (ties: the smaller id)
 *   a return    else, for an ORDER only, the order a return's remake replaces (ReturnAuthorisation.replacementOrderId), the newest
 *
 * Read with the caller's client in the TENANT's scope, every row filtered by THIS party (the brand wall: never another customer's
 * order or number); never an office series. Absent from the map: none.
 */

export interface RemakeOf {
  readonly id: string
  readonly yourNumber: { readonly seq: number; readonly words: { readonly it: string; readonly en: string } }
}

/**
 * owr-buildc-f5f6s (OFFICE-ORDERS row 13): the past order's id each of these orders and requests of the party remakes — the rule of the
 * file's head without the number (the office names it by its own number, the portal by the customer's: remakesOf). Absent: none.
 */
export async function remakePastsOf(client: FactoryClient | CommandTx, partyId: string, ids: { readonly orderIds: readonly string[]; readonly requestIds: readonly string[] }): Promise<Map<string, string>> {
  const orderIds = [...new Set(ids.orderIds)]
  const requestIds = [...new Set(ids.requestIds)]
  if (orderIds.length === 0 && requestIds.length === 0) return new Map()
  // The reorders: an order's requests of source REORDER, and the Draft/Sent rows' own (whatever their source: a copied line says it).
  const reorders = orderIds.length > 0 ? await client.portalOrderRequest.findMany({ where: { salesOrderId: { in: orderIds }, partyId, source: 'REORDER' }, select: { id: true, salesOrderId: true } }) : []
  const recordOfRequest = new Map<string, string>([...reorders.flatMap((row) => (row.salesOrderId ? [[row.id, row.salesOrderId] as const] : [])), ...requestIds.map((id) => [id, id] as const)])
  const copied = recordOfRequest.size > 0 ? await client.portalOrderRequestLine.findMany({ where: { requestId: { in: [...recordOfRequest.keys()] }, partyId, sourceOrderLineId: { not: null } }, select: { requestId: true, sourceOrderLineId: true } }) : []
  const sourceIds = [...new Set(copied.flatMap((row) => (row.sourceOrderLineId ? [row.sourceOrderLineId] : [])))]
  const pastLines = sourceIds.length > 0 ? await client.salesOrderLine.findMany({ where: { id: { in: sourceIds }, partyId }, select: { id: true, orderId: true } }) : []
  const orderOfLine = new Map(pastLines.map((line) => [line.id, line.orderId]))
  const named = new Map<string, Map<string, number>>()
  for (const row of copied) {
    const record = recordOfRequest.get(row.requestId)
    const past = row.sourceOrderLineId ? orderOfLine.get(row.sourceOrderLineId) : undefined
    if (!record || !past || past === record) continue
    const counts = named.get(record) ?? new Map<string, number>()
    counts.set(past, (counts.get(past) ?? 0) + 1)
    named.set(record, counts)
  }
  const pastOf = new Map<string, string>()
  for (const [record, counts] of named) {
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0]
    if (best) pastOf.set(record, best)
  }
  // Else (an ORDER): the order a return's remake replaces, the newest return first.
  const unnamed = orderIds.filter((id) => !pastOf.has(id))
  if (unnamed.length > 0) {
    const returns = await client.returnAuthorisation.findMany({ where: { replacementOrderId: { in: unnamed }, partyId, salesOrderId: { not: null } }, select: { replacementOrderId: true, salesOrderId: true }, orderBy: [{ requestedAt: 'desc' }, { id: 'asc' }] })
    for (const row of returns) if (row.replacementOrderId && row.salesOrderId && row.salesOrderId !== row.replacementOrderId && !pastOf.has(row.replacementOrderId)) pastOf.set(row.replacementOrderId, row.salesOrderId)
  }
  return pastOf
}

/** The past order each of these orders and requests of the party remakes (see the file's head). */
export async function remakesOf(client: FactoryClient, partyId: string, ids: { readonly orderIds: readonly string[]; readonly requestIds: readonly string[] }): Promise<Map<string, RemakeOf>> {
  const out = new Map<string, RemakeOf>()
  const pastOf = await remakePastsOf(client, partyId, ids)
  const pastIds = [...new Set(pastOf.values())]
  if (pastIds.length === 0) return out
  const pasts = await client.salesOrder.findMany({ where: { id: { in: pastIds }, partyId }, select: { id: true, customerSeq: true } })
  const numberOf = new Map(pasts.flatMap((past) => {
    const yourNumber = customerNumberOf('ORDER', past.customerSeq)
    return yourNumber ? [[past.id, yourNumber] as const] : []
  }))
  for (const [record, past] of pastOf) {
    const yourNumber = numberOf.get(past)
    if (yourNumber) out.set(record, { id: past, yourNumber })
  }
  return out
}
