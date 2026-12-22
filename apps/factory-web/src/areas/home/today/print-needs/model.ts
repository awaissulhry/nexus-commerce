import type { PrintNeedRow } from './api'

/** The page where a missing thing is solved: the product's own tab, or the Stock with the material found. */
export function needHref(prefix: string, row: Pick<PrintNeedRow, 'kind' | 'on'>): string {
  if (row.kind === 'MATERIAL') {
    const [item = '', colour] = row.on.id.split(':')
    return `${prefix}/warehouse/stock?item=${encodeURIComponent(item)}${colour ? `&colour=${encodeURIComponent(colour)}` : ''}`
  }
  return `${prefix}/products/styles/${encodeURIComponent(row.on.id)}?tab=${row.kind === 'CERTIFICATE' ? 'compliance' : 'bom'}`
}

/** "SO-1, SO-2, SO-3": the orders a row names; `more`: those it only counts. */
export const ordersOf = (row: Pick<PrintNeedRow, 'orders' | 'count'>): { readonly named: string; readonly more: number } => ({ named: row.orders.map((order) => order.number).join(', '), more: Math.max(0, row.count - row.orders.length) })

/** "12.5000" as people write it: no zeros nobody typed. */
export const plainAmount = (quantity: string): string => (quantity.includes('.') ? quantity.replace(/0+$/, '').replace(/\.$/, '') : quantity)
