import { priceRefusalWords } from '@nexus/factory-domain/pricing/write-words'
import type { ApiClient } from '../../../../lib/api/client'
import { sameAmount } from '../../../../lib/prices-sheet/decimal-sum'
import { orderKey, refusalToastOf, refusedAnswerOf, type PriceTab } from '../../../../lib/prices-sheet/model'
import type { PriceLine, PriceOrder, PricesRead } from '../../../../lib/prices-sheet/schema'
import { backToAgreed, setOurPrice } from '../../prices-by-customer/api'

/**
 * "Do we agree?", pure: every piece line of the orders in the group it belongs to. Not equal first; then the lines without a price of
 * ours; the equal ones; last those the customer named no price for (nothing to compare, nothing waits).
 */
export const GROUPS = ['neq', 'open', 'eq', 'silent'] as const
export type Group = (typeof GROUPS)[number]
export type Show = 'all' | Group
export const SHOWS: readonly Show[] = ['all', ...GROUPS]

export interface AgreeRow {
  readonly key: string
  /** Where it stands in the list; what it IS now: `groupOf(row.line)` (the two differ while a hand is at its price). */
  readonly group: Group
  readonly order: PriceOrder
  readonly line: PriceLine
}

export const groupOf = (line: Pick<PriceLine, 'own' | 'factory' | 'equal'>): Group => (line.factory.price === null ? 'open' : line.own.price === null ? 'silent' : line.equal === 'EQUAL' ? 'eq' : 'neq')
export const rowKey = (order: Pick<PriceOrder, 'kind' | 'id'>, line: Pick<PriceLine, 'lineId'>): string => `${orderKey(order)}:${line.lineId}`

/**
 * The lines in their groups; `states`: the price states picked in the filter bar (its "not priced" holds both kinds without a compare). `held`: a line
 * whose price somebody types in stays in the group it stood in, whatever its price became meanwhile: moved away, the typing would be lost.
 */
export function rowsOf(read: Pick<PricesRead, 'orders'>, states: readonly string[] = [], held: ReadonlyMap<string, Group> = new Map()): AgreeRow[] {
  const all = read.orders.flatMap((order) => order.lines.map((line): AgreeRow => {
    const key = rowKey(order, line)
    return { key, group: held.get(key) ?? groupOf(line), order, line }
  }))
  const wanted = states.length === 0 ? all : all.filter((row) => states.includes(row.group === 'silent' ? 'open' : row.group))
  return GROUPS.flatMap((group) => wanted.filter((row) => row.group === group))
}

export const countsOf = (rows: readonly AgreeRow[]): Readonly<Record<Show, number>> => ({ all: rows.length, neq: 0, open: 0, eq: 0, silent: 0, ...Object.fromEntries(GROUPS.map((group) => [group, rows.filter((row) => row.group === group).length])) })
export const shownRows = (rows: readonly AgreeRow[], show: Show): readonly AgreeRow[] => (show === 'all' ? rows : rows.filter((row) => row.group === show))
/** The groups with something in them, each with its rows, up to `most` rows in all. */
export function partsOf(rows: readonly AgreeRow[], most: number): { readonly group: Group; readonly count: number; readonly rows: readonly AgreeRow[] }[] {
  const drawn = rows.slice(0, most)
  return GROUPS.map((group) => ({ group, count: rows.filter((row) => row.group === group).length, rows: drawn.filter((row) => row.group === group) })).filter((part) => part.rows.length > 0)
}
/** Everybody who named a price agrees, and every line has one of ours. */
export const allEqual = (counts: Readonly<Record<Show, number>>): boolean => counts.all > 0 && counts.neq === 0 && counts.open === 0

/** The address: `tab` as before, and `silent` beside its three. */
export const showOf = (tab: string | null | undefined): Show => (SHOWS as readonly string[]).includes(tab ?? '') ? (tab as Show) : 'all'
export const tabOf = (show: Show): PriceTab => (show === 'silent' ? 'all' : show)

/** Their price can become ours: they named one and it is not ours already. */
export const mayTake = (row: Pick<AgreeRow, 'line'>): boolean => row.line.own.price !== null && !sameAmount(row.line.own.price, row.line.factory.price)
/** What our price comes from, in one short fact. */
export const fromOf = (line: PriceLine): { readonly key: string; readonly price?: string } => {
  const { price, source, agreed } = line.factory
  if (price === null) return { key: line.material === null ? 'from.noMaterial' : 'from.nothing' }
  if (source === 'HAND' && agreed !== null && !sameAmount(agreed, price)) return { key: 'from.agreedIs', price: agreed }
  return { key: source === 'HAND' ? 'from.hand' : source === 'OFFER' ? 'from.offer' : source === 'AGREED' ? 'from.agreed' : 'from.list' }
}

// ---- our price, and the way back ------------------------------------------------------------------------------------------------

export interface Was {
  readonly orderId: string
  readonly lineId: string
  readonly back: { readonly kind: 'agreed' } | { readonly kind: 'price'; readonly price: string } | null
}
/**
 * How the price from before comes back: one that was typed is typed again; one the app had filled in is asked back from the app. An order
 * line that had none has no way back (a price is never taken off an order).
 */
export function wasOf(order: Pick<PriceOrder, 'kind' | 'id'>, line: Pick<PriceLine, 'lineId' | 'factory'>): Was {
  const { price, source, agreed } = line.factory
  const base = { orderId: order.id, lineId: line.lineId }
  if (order.kind !== 'ORDER') return { ...base, back: source === 'HAND' && price !== null ? { kind: 'price', price } : { kind: 'agreed' } }
  if (price === null) return { ...base, back: null }
  return { ...base, back: (source === 'AGREED' || source === 'OFFER') && agreed !== null && sameAmount(agreed, price) ? { kind: 'agreed' } : { kind: 'price', price } }
}

export interface Set {
  readonly was: Was
  readonly version: number
}
/** Our price on one line; what is needed to take it back. */
export async function setPrice(api: ApiClient, row: Pick<AgreeRow, 'order' | 'line'>, price: string): Promise<Set> {
  const { line } = await setOurPrice(api, row.line.lineId, { orderId: row.order.id, price, version: row.line.factory.version ?? 0 })
  return { was: wasOf(row.order, row.line), version: line.factory.version ?? 0 }
}
/** `wasFree`: why a price of 0 stands there again (0 always wants its words). */
export async function putBack(api: ApiClient, set: Set, wasFree: string): Promise<void> {
  const { was, version } = set
  if (!was.back) return
  if (was.back.kind === 'agreed') await backToAgreed(api, was.lineId, { orderId: was.orderId, version, undo: true })
  else await setOurPrice(api, was.lineId, { orderId: was.orderId, price: was.back.price, version, undo: true, ...(sameAmount(was.back.price, '0') ? { freeReason: wasFree } : {}) })
}

/** Each of `left` back; one that is refused never stops the others, and stays in the list for another press. Throws the first refusal. `far`: which of how many. */
export async function putAllBack(api: ApiClient, left: Set[], wasFree: string, far?: (at: number, all: number) => void): Promise<void> {
  let refused: unknown = null
  const all = [...left]
  for (const [index, set] of all.entries()) {
    if (all.length > 1) far?.(index + 1, all.length)
    try {
      await putBack(api, set, wasFree)
      left.splice(left.indexOf(set), 1)
    } catch (error) {
      refused ??= error
    }
  }
  if (refused !== null) throw refused
}

/** Why a price did not go: the server's own reason in the reader's language, or a key of this page (`key`) or of the prices sheet (`sheet`). */
export function noOf(error: unknown, locale: string): { readonly words?: string; readonly key?: 'no.moved' | 'no.failed' | 'no.order'; readonly sheet?: string } {
  const answer = refusedAnswerOf(error)
  if (answer.ok || answer.why === 'stale') return { key: 'no.moved' }
  // "Try again" only where another try can help.
  if (answer.why === 'failed') return { key: 'no.failed' }
  if (!answer.words) return { sheet: refusalToastOf(answer.why, 'office').key }
  if (answer.said) return { words: answer.words }
  const words = priceRefusalWords(answer.words, locale)
  return locale !== 'en' && words === answer.words ? { key: 'no.order' } : { words }
}

/** Why some lines of many did not go: the first two by name, how many more. */
export const whyOf = (why: readonly string[], more: (count: number) => string): string => [...why.slice(0, 2), ...(why.length > 2 ? [more(why.length - 2)] : [])].join(' ')
