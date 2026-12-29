import { SALES_ORDER_STATUSES } from '../../margins/api'
import { ORDER_MARGIN_FILTERS } from '@nexus/factory-domain/views/filters/lists/finance'
import { withAsk, type Ask } from '@nexus/factory-domain/views/filters/spec'
import { sameTerm } from '@nexus/factory-domain/views/filters/term'
import { HAND_MARGIN_REFUSALS, targetPctOf } from '@nexus/factory-domain/costing/margins/hand-lines'
import { isApiError } from '../../../../lib/api/errors'
import { decimalOf, decimalSumOf } from '../../../../lib/prices-sheet/decimal-sum'
import type { MarginHandLine, OrderMargin, OrderMarginRow } from '../../margins/api'
import type { MarginsCan } from '../../margins/model'

/** Costs & margins › By order, pure: what the list says of an order, its "Show" buttons, what may be added and how it comes back. */

// ---- "Show": each button is a field of the filter bar ---------------------------------------------------------------------------

export const SHOWS = ['year', 'work', 'goal'] as const
export type Show = (typeof SHOWS)[number]
/** In work: made or on its way out, not finished. */
export const IN_WORK = ['IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'] as const satisfies readonly (typeof SALES_ORDER_STATUSES)[number][]
const FIELD: Readonly<Record<Show, string>> = { year: 'ordered', work: 'status', goal: 'floor' }
const askOf = (show: Show, today: string): Ask => (show === 'year' ? { kind: 'day', words: [], from: `${today.slice(0, 4)}-01-01`, to: null } : { kind: 'choice', values: show === 'work' ? [...IN_WORK] : ['yes'] })
export const isShown = (term: string, show: Show, today: string): boolean => term !== '' && sameTerm(term, withAsk(term, FIELD[show], askOf(show, today)))
/** The button's field on, or off when it is on already; the other fields stay. */
export const toggled = (term: string, show: Show, today: string): string => withAsk(term, FIELD[show], isShown(term, show, today) ? null : askOf(show, today))
/** "Below our goal" needs the margin right, as its field does. */
export const showsFor = (can: Pick<MarginsCan, 'margin'>): readonly Show[] => SHOWS.filter((show) => show !== 'goal' || (can.margin && ORDER_MARGIN_FILTERS.fields.some((field) => field.key === 'floor')))

// ---- a row -----------------------------------------------------------------------------------------------------------------------

/** Not every cost of the order is known: no number then, never a guess. */
export const costUnknown = (row: Pick<OrderMarginRow, 'estimateCost'>): boolean => row.estimateCost === null
export const earnTone = (amount: number | string | null | undefined): 'good' | 'bad' | 'none' => (amount === null || amount === undefined ? 'none' : Number(amount) < 0 ? 'bad' : 'good')
/** The products no cost is known for yet. */
export const withoutCost = (detail: Pick<OrderMargin, 'lines'>): string[] => [...new Set(detail.lines.filter((line) => line.estimateCost === null).map((line) => line.style.name.trim() || line.style.code))]

/** The finished work orders with a planned part on which nothing is booked: why their cost is not known. */
export const notBookedOf = (detail: Pick<OrderMargin, 'workOrderShares'>): { readonly number: string; readonly parts: OrderMargin['workOrderShares'][number]['notBooked'] }[] =>
  detail.workOrderShares
    .map((share) => ({ number: share.workOrder.number, parts: share.notBooked.filter((part) => !(share.noPrice && part === 'material')) }))
    .filter((row) => row.parts.length > 0)
/** The work orders for which material left that has no price yet: what they cost so far is not all. */
export const withoutPrice = (detail: Pick<OrderMargin, 'workOrderShares'>): string[] => detail.workOrderShares.filter((share) => share.noPrice === true).map((share) => share.workOrder.number)

// ---- a cost, the goal -------------------------------------------------------------------------------------------------------------

/** Who works out costs adds one, on an order that is not finished; the goal needs the margin right too. */
export const mayAdd = (permissions: readonly string[]): boolean => permissions.includes('costing.ledger.manage') && permissions.includes('money.cost')
export const mayGoal = (permissions: readonly string[]): boolean => mayAdd(permissions) && permissions.includes('money.margin')
export const isOver = (detail: Pick<OrderMargin, 'order'>): boolean => detail.order.status === 'CLOSED' || detail.order.status === 'CANCELLED'

/** A typed amount in the currency's small unit; null: not an amount above 0 a cost can have. */
export function minorOf(text: string): number | null {
  const typed = decimalSumOf(text)
  const amount = typed.kind === 'value' ? decimalOf(typed.value) : null
  if (!amount || !amount.greaterThan(0) || amount.greaterThan('21474836')) return null
  return amount.times(100).toDecimalPlaces(0).toNumber()
}
export interface CostDraft {
  readonly name: string
  readonly amount: string
}
export const costHeld = (draft: CostDraft): string | null => (draft.name.trim().length < 3 ? 'add.need.name' : minorOf(draft.amount) === null ? 'add.need.amount' : null)
/** A typed goal as the server takes it; empty: no goal of its own. `undefined`: not a percent. */
export function goalOf(text: string): string | null | undefined {
  const plain = text.trim().replace(/%$/, '').trim().replace(',', '.')
  if (plain === '') return null
  return targetPctOf(plain) ?? undefined
}

/** The line the server has just made: the one that was not there before. */
export const newLineOf = (before: readonly MarginHandLine[] | undefined, after: readonly MarginHandLine[] | undefined): MarginHandLine | null => (after ?? []).find((line) => !(before ?? []).some((old) => old.id === line.id)) ?? null

const PATH = /^handMargin\/([A-Z_]+)$/
/** The server's no in the page's words. */
export function refusedKey(error: unknown): string {
  if (!isApiError(error)) return 'no.other'
  const code = error.issues.map((issue) => PATH.exec(String(issue.path ?? ''))?.[1]).find(Boolean)
  if (code && (HAND_MARGIN_REFUSALS as readonly string[]).includes(code)) return `no.${code}`
  return error.kind === 'forbidden' ? 'no.forbidden' : error.kind === 'unavailable' ? 'no.offline' : 'no.other'
}

// ---- the address: By order, By customer or product, and the big table of before ---------------------------------------------------

export type CostsView = 'order' | 'group' | 'table'
export const viewOf = (params: { get(name: string): string | null } | null): CostsView => (params?.get('view') === 'table' ? 'table' : params?.get('by') === 'group' ? 'group' : 'order')
export const withView = (href: string, view: CostsView): string => (view === 'order' ? href : `${href}${href.includes('?') ? '&' : '?'}${view === 'table' ? 'view=table' : 'by=group'}`)
