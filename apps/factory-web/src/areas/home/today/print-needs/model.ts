import type { PrintNeedRow } from './api'

/** The page where a missing thing is solved: the product's own tab, the Stock with the material found, or the customer's wish on its order. */
export function needHref(prefix: string, row: Pick<PrintNeedRow, 'kind' | 'on' | 'orders'>): string {
  if (row.kind === 'CUSTOMER_ASKS') return `${prefix}/sales/orders/${encodeURIComponent(row.orders[0]?.id ?? '')}?tab=changes&open=${encodeURIComponent(row.on.id)}`
  if (row.kind === 'MATERIAL') {
    const [item = '', colour] = row.on.id.split(':')
    return `${prefix}/warehouse/stock?item=${encodeURIComponent(item)}${colour ? `&colour=${encodeURIComponent(colour)}` : ''}`
  }
  return `${prefix}/products/styles/${encodeURIComponent(row.on.id)}?tab=${row.kind === 'CERTIFICATE' ? 'compliance' : 'bom'}`
}

/** The orders a row names by their number; the others it counts. */
export const NAMED = 3
/** "SO-1, SO-2, SO-3": the orders a row names; `more`: those it only counts. */
export const ordersOf = (row: Pick<PrintNeedRow, 'orders' | 'count'>): { readonly named: string; readonly more: number } => ({ named: row.orders.slice(0, NAMED).map((order) => order.number).join(', '), more: Math.max(0, row.count - Math.min(NAMED, row.orders.length)) })

/** "12.5000" as people write it: no zeros nobody typed. */
export const plainAmount = (quantity: string): string => (quantity.includes('.') ? quantity.replace(/0+$/, '').replace(/\.$/, '') : quantity)
