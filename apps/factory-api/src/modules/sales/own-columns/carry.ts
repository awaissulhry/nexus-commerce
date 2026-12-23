import { isUseOn, OWN_COLUMN_LIMITS, USE_OFF_FROM } from '@nexus/factory-domain/sales/own-columns/rules'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Prisma } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import { USE_SELECT, VALUE_SELECT } from './store'

/**
 * The customer's own columns go with the order at Confirm (owb- order workflow, S1 po1.5; design § 5zi C "the next order starts with
 * the columns of the last one"; the accept's ONE line map, B-CP-077). Inside the accept's command (the office's scope), after the
 * order and its lines are made: every column ON the request becomes a use of the order in the same place, and every value of a
 * request line is copied onto each order line the map made from it. A line taken out is in no map (it counts nowhere), so its values
 * stay behind; a column switched off is not carried. Returns what it carried (counts, for the accept's audit row).
 */
export async function carryOwnColumns(
  tx: CommandTx,
  request: { readonly id: string; readonly companyId: string; readonly partyId: string },
  orderId: string,
  lineMap: readonly { readonly requestLineId: string; readonly into: readonly { readonly lineId: string }[] }[],
  actorId: string,
  now: Date,
): Promise<{ readonly uses: number; readonly values: number }> {
  const uses = (await tx.orderLineColumnUse.findMany({ where: { portalOrderRequestId: request.id }, select: USE_SELECT, orderBy: [{ seq: 'asc' }, { id: 'asc' }] })).filter((use) => isUseOn(use.seq))
  if (uses.length === 0) return { uses: 0, values: 0 }
  await tx.orderLineColumnUse.createMany({ data: uses.map((use) => ({ id: newId(), companyId: request.companyId, partyId: request.partyId, salesOrderId: orderId, portalOrderRequestId: null, columnId: use.columnId, seq: use.seq, createdById: actorId, createdAt: now, updatedAt: now })) })
  const requestLineIds = lineMap.map((entry) => entry.requestLineId)
  const values = requestLineIds.length === 0 ? [] : await tx.orderLineOwnValue.findMany({ where: { portalOrderRequestLineId: { in: requestLineIds }, columnId: { in: uses.map((use) => use.columnId) } }, select: VALUE_SELECT })
  const copies = lineMap.flatMap((entry) =>
    values
      .filter((value) => value.portalOrderRequestLineId === entry.requestLineId)
      .flatMap((value) => entry.into.map((line) => ({ id: newId(), partyId: request.partyId, columnId: value.columnId, salesOrderLineId: line.lineId, portalOrderRequestLineId: null, valueText: value.valueText, valueNumber: value.valueNumber, valueDate: value.valueDate, valueBool: value.valueBool, createdById: actorId, createdAt: now, updatedAt: now }))),
  )
  if (copies.length > 0) await tx.orderLineOwnValue.createMany({ data: copies })
  return { uses: uses.length, values: copies.length }
}

/**
 * owb-po-lms3 (design § 5zi C "the next order starts with the columns of the last one"; the prototype's round 34; web A's finding):
 * a NEW draft starts with the columns ON the party's newest order or draft that uses any — the record of the party's newest use row
 * switched on — in their order, a closed column skipped, at most OWN_COLUMN_LIMITS.perRecord. Only the columns, never a value.
 * Inside the draft's create command (the portal's partner scope or the office's), for the draft's own party only. Returns the
 * column ids it put on (for the create's audit row).
 */
export async function startWithLastColumns(tx: CommandTx, draft: { readonly id: string; readonly companyId: string; readonly partyId: string }, actorId: string, now: Date): Promise<string[]> {
  const newest = await tx.orderLineColumnUse.findFirst({ where: { partyId: draft.partyId, seq: { lt: USE_OFF_FROM }, OR: [{ portalOrderRequestId: null }, { portalOrderRequestId: { not: draft.id } }] }, select: { salesOrderId: true, portalOrderRequestId: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
  if (!newest) return []
  const record = newest.salesOrderId ? { salesOrderId: newest.salesOrderId } : { portalOrderRequestId: newest.portalOrderRequestId }
  const uses = (await tx.orderLineColumnUse.findMany({ where: { partyId: draft.partyId, ...record }, select: { columnId: true, seq: true }, orderBy: [{ seq: 'asc' }, { id: 'asc' }] })).filter((use) => isUseOn(use.seq))
  if (uses.length === 0) return []
  const open = new Set((await tx.partyLineColumn.findMany({ where: { id: { in: uses.map((use) => use.columnId) }, partyId: draft.partyId, closedAt: null }, select: { id: true } })).map((row) => row.id))
  const columnIds = [...new Set(uses.map((use) => use.columnId).filter((id) => open.has(id)))].slice(0, OWN_COLUMN_LIMITS.perRecord)
  if (columnIds.length === 0) return []
  await tx.orderLineColumnUse.createMany({ data: columnIds.map((columnId, at) => ({ id: newId(), companyId: draft.companyId, partyId: draft.partyId, salesOrderId: null, portalOrderRequestId: draft.id, columnId, seq: at + 1, createdById: actorId, createdAt: now, updatedAt: now })) })
  return columnIds
}

/**
 * s2-grid (session 2 PR 1, the Owner's plan D4: "the next order starts with them"): a NEW draft starts with the lines grid's layout of
 * the party's newest draft or order that has one (hidden columns, order, labels — an own column's label goes with the column, which
 * startWithLastColumns puts on first). Inside the draft's create command (the portal's partner scope, its party's rows only; or the
 * office's, by the party by name). Returns whether it took one (for the create's audit row).
 */
export async function startWithLastLayout(tx: CommandTx, draft: { readonly id: string; readonly partyId: string }): Promise<boolean> {
  const rows = await tx.$queryRaw<{ lineLayout: unknown }[]>`
    SELECT "lineLayout" FROM (
      SELECT r."lineLayout", r."updatedAt" FROM "PortalOrderRequest" r WHERE r."partyId" = ${draft.partyId}::uuid AND r."id" <> ${draft.id}::uuid AND r."lineLayout" IS NOT NULL
      UNION ALL
      SELECT o."lineLayout", o."updatedAt" FROM "SalesOrder" o WHERE o."partyId" = ${draft.partyId}::uuid AND o."lineLayout" IS NOT NULL
    ) newest ORDER BY "updatedAt" DESC LIMIT 1`
  const layout = rows[0]?.lineLayout
  if (layout === undefined || layout === null) return false
  await tx.portalOrderRequest.update({ where: { id: draft.id }, data: { lineLayout: layout as Prisma.InputJsonValue }, select: { id: true } })
  return true
}
