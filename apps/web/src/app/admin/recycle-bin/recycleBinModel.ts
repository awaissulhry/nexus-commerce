/** The recycle bin page's words and counts. Pure. */
export type BinKind = 'product' | 'order' | 'inboundShipment' | 'shipment' | 'purchaseOrder'
export interface BinEntity { key: BinKind; label: string; href: string; count: number; oldestDeletedAt: string | null }
export interface BinPurgePlan {
  kind: BinKind
  goes: Array<{ id: string; label: string; detail: string | null; deletedAt: string }>
  stays: Array<{ id: string; label: string; reason: string }>
  more: boolean
}

const ONE: Record<BinKind, [string, string]> = {
  product: ['product', 'products'], order: ['order', 'orders'], inboundShipment: ['incoming shipment', 'incoming shipments'],
  shipment: ['outgoing shipment', 'outgoing shipments'], purchaseOrder: ['purchase order', 'purchase orders'],
}
export const things = (kind: BinKind, n: number): string => `${n.toLocaleString('en-GB')} ${ONE[kind][n === 1 ? 0 : 1]}`

/** "12 days ago" — from a day in the past; an empty bin has none. */
export function ageWords(iso: string | null, now = Date.now()): string {
  if (!iso) return ''
  const days = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 86_400_000))
  return days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`
}

/** The days typed in the field: a whole number of 0 or more, else null (the button then says why it waits). */
export function daysOf(text: string): number | null {
  return /^\d{1,5}$/.test(text.trim()) ? Number(text.trim()) : null
}

export const askTitle = (plan: BinPurgePlan): string =>
  plan.goes.length === 0 ? 'Nothing can be deleted for good' : `Delete ${things(plan.kind, plan.goes.length)} for good?`
export const doneWords = (kind: BinKind, purged: number, stays: number): string =>
  `${purged === 0 ? 'Nothing was deleted.' : `${things(kind, purged)} deleted for good.`}${stays > 0 ? ` ${stays} ${stays === 1 ? 'stays' : 'stay'}.` : ''}`
