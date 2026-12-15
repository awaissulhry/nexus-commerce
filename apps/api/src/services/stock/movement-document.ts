/**
 * ISR v2 K (tables) — the document a stock movement belongs to, so the ledger can open the other lines of it.
 *
 * There is no batch id. The lines of one document carry the same `referenceType` + `referenceId`; an order's lines carry
 * its `orderId` (or reference the order). A movement by hand, an Amazon FBA read, a bin move or a single hold has no
 * document: it stands alone.
 *
 *   key      "<stored reference type>:<id>", an order always "Order:<id>"
 *   others   how many other movements the document has, whatever the list's filters say
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'

interface Referenced { referenceType?: string | null; referenceId?: string | null; orderId?: string | null }
export interface MovementDocument { key: string; others: number }

/** "StockTransfer", "STOCK_TRANSFER" and "stocktransfer" are one kind (as in movement-names.ts). */
const kindOf = (type: string | null | undefined) => (type ?? '').replace(/_/g, '').toUpperCase()
const DOCUMENT_KINDS = new Set([
  'STOCKTRANSFER', 'INBOUNDSHIPMENT', 'CYCLECOUNT', 'CASECOUNT', 'BULKIMPORT', 'BULKIMPORTREVERT', 'BULKACTIONJOB',
  'FBAINBOUNDSHIPMENT', 'RETURN', 'WORKORDER',
])
const ORDER_TYPES = ['Order', 'ORDER']

export function documentKeyOf(m: Referenced): string | null {
  if (m.referenceType && m.referenceId && DOCUMENT_KINDS.has(kindOf(m.referenceType))) return `${m.referenceType}:${m.referenceId}`
  if (m.orderId) return `Order:${m.orderId}`
  if (m.referenceId && m.referenceType && ORDER_TYPES.includes(m.referenceType)) return `Order:${m.referenceId}`
  return null
}

/** The movements that may belong to the document. `documentKeyOf` has the last word (a return of an order is the return's). */
function candidates(key: string): { order: string } | { type: string; id: string } | null {
  const cut = key.indexOf(':')
  const type = key.slice(0, cut)
  const id = key.slice(cut + 1)
  if (cut < 1 || !id) return null
  if (type === 'Order') return { order: id }
  return DOCUMENT_KINDS.has(kindOf(type)) ? { type, id } : null
}

/** One document's movements as a where; null when the key names no document. */
export function documentWhere(key: string): Prisma.StockMovementWhereInput | null {
  const c = candidates(key)
  if (!c) return null
  if ('type' in c) return { referenceType: c.type, referenceId: c.id }
  return {
    OR: [
      { referenceType: { in: ORDER_TYPES }, referenceId: c.order },
      { orderId: c.order, OR: [{ referenceType: null }, { referenceId: null }, { referenceType: { notIn: STORED_DOCUMENT_TYPES } }] },
    ],
  }
}
/** The reference types as the services write them: an order's where leaves these lines to their own document. */
const STORED_DOCUMENT_TYPES = [
  'StockTransfer', 'InboundShipment', 'CycleCount', 'CaseCount', 'BulkImport', 'BulkImportRevert', 'BulkActionJob',
  'FbaInboundShipment', 'Return', 'WorkOrder',
]

/** Each row with its `document`. One grouped count for the page, on the reference and order indexes. */
export async function withMovementDocuments<T extends Referenced>(rows: readonly T[]): Promise<Array<T & { document: MovementDocument | null }>> {
  const keys = [...new Set(rows.map(documentKeyOf).filter((k): k is string => !!k))]
  const idsByType = new Map<string, string[]>()
  const orders: string[] = []
  for (const key of keys) {
    const c = candidates(key)!
    if ('order' in c) orders.push(c.order)
    else idsByType.set(c.type, [...(idsByType.get(c.type) ?? []), c.id])
  }
  const or: Prisma.StockMovementWhereInput[] = [...idsByType].map(([referenceType, ids]) => ({ referenceType, referenceId: { in: ids } }))
  if (orders.length) or.push({ orderId: { in: orders } }, { referenceType: { in: ORDER_TYPES }, referenceId: { in: orders } })
  const groups = or.length
    ? await prisma.stockMovement.groupBy({ by: ['referenceType', 'referenceId', 'orderId'], where: { OR: or }, _count: { _all: true } })
    : []
  const lines = new Map<string, number>()
  for (const g of groups) {
    const key = documentKeyOf(g)
    if (key) lines.set(key, (lines.get(key) ?? 0) + g._count._all)
  }
  return rows.map((r) => {
    const key = documentKeyOf(r)
    return { ...r, document: key ? { key, others: Math.max(0, (lines.get(key) ?? 1) - 1) } : null }
  })
}
