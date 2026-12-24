import type { Locale } from '../../../../lib/i18n/locales'
import type { Translate } from '../../../../lib/i18n/messages'
import type { PrintNeedRow } from './api'

/** The page where a missing thing is solved: the product's own tab, the Stock of the plant that misses it with the window that orders it, the order somebody wrote and did not send, or the customer's wish on its order. */
export function needHref(prefix: string, row: Pick<PrintNeedRow, 'kind' | 'on' | 'orders' | 'written'>): string {
  if (row.written) return `${prefix}/purchasing/orders/${encodeURIComponent(row.written.id)}`
  if (row.kind === 'CUSTOMER_ASKS') return `${prefix}/sales/orders/${encodeURIComponent(row.orders[0]?.id ?? '')}?tab=changes&open=${encodeURIComponent(row.on.id)}`
  if (row.kind === 'MATERIAL') {
    const [item = '', colour, site] = row.on.id.split(':')
    return `${prefix}/warehouse/stock?item=${encodeURIComponent(item)}${colour ? `&colour=${encodeURIComponent(colour)}` : ''}${site ? `&at=${encodeURIComponent(site)}` : ''}&buy=1`
  }
  return `${prefix}/products/styles/${encodeURIComponent(row.on.id)}?tab=${row.kind === 'CERTIFICATE' ? 'compliance' : row.kind === 'PROTECTION' ? 'overview' : 'bom'}`
}

/** The orders a row names by their number; the others it counts. */
export const NAMED = 3
/** "SO-1, SO-2, SO-3": the orders a row names; `more`: those it only counts. */
export const ordersOf = (row: Pick<PrintNeedRow, 'orders' | 'count'>): { readonly named: string; readonly more: number } => ({ named: row.orders.slice(0, NAMED).map((order) => order.number).join(', '), more: Math.max(0, row.count - Math.min(NAMED, row.orders.length)) })

/** "3.5840" M2 as people read it: "3.584 m²", with the comma of their language and the unit in words. */
export const plainAmount = (amount: { readonly quantity: string; readonly uom: string }, locale: Locale, t: Translate): string =>
  t(`orders.lacks.unit.${amount.uom}`, { count: Number(amount.quantity), amount: new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(Number(amount.quantity)) })

/** A role by its name in the reader's language; a role of their own keeps the name they gave it. */
export function roleNameOf(role: { readonly key: string; readonly name: string }, t: Translate): string {
  const key = `orders.lacks.role.${role.key}`
  const word = t(key)
  return word === key ? role.name : word
}

/** Who solves it, by the role's name in the reader's language (a role of their own keeps its name); null: nobody can yet. */
export function solverOf(row: Pick<PrintNeedRow, 'solvedBy'>, t: Translate): string | null {
  const names = row.solvedBy.map((role) => roleNameOf(role, t))
  return names.length === 0 ? null : names.slice(0, SOLVERS).join(` ${t('orders.lacks.or')} `)
}
const SOLVERS = 2
