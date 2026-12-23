import type { ReactNode } from 'react'
import { countedRows, oneNumberOf, waitCountsOf, type WaitDoors } from '../../../lib/order-waits/model' // next round B1: oneNumberOf
import type { OrderWait, OrderWaits } from '../../../lib/order-waits/schema'
import type { RequestRowModel } from './overview/model'
import type { PortalOrderPageModel, YesTogether } from './use-order-page'
import type { WaitRow } from './view/overview/LookCards'

/**
 * N14 (owner round 2026-12-17, Session 3 PR 2; "One number everywhere") — "Asks & changes" (the Overview's card and its window) counts what the
 * page's header counts: the server's waits. Its own rows keep their words and doors where they stand for a wait; what the header does
 * not count ("2 lines still wait for a mockup", "The factory reads your order", a hold, a return) is said under "Also open".
 */
export interface AsksWaits {
  readonly rows: OrderWaits
  readonly doors: WaitDoors
  /** The approvals of this person that open in one window: one row for all of them. */
  readonly together?: YesTogether | null
  readonly colleagues?: ReactNode
  /** What closes before a door opens (the window). */
  readonly onGo?: () => void
}
/** What the page's header counts; null: an older read without it (the card counts its own rows). */
export const waitsOf = (page: Partial<Pick<PortalOrderPageModel, 'waits'>> | null | undefined): AsksWaits | null => (page?.waits?.rows ? { rows: page.waits.rows, doors: page.waits.doors, together: page.waits.together ?? null, colleagues: page.waits.colleagues ?? null } : null)
/**
 * "Open" of Where it is now. Next round 2026-12-18 (B1, Owner Q3 = A): the order's ONE number, as the office's — what waits for you, else
 * what waits on the factory (oneNumberOf), never both sides added: always one of the two numbers the header shows.
 */
export const openWaitsOf = (waits: AsksWaits | null): number | null => (waits ? oneNumberOf(waitCountsOf(waits.rows)) : null)

export type AskRow = { readonly is: 'wait'; readonly row: WaitRow } | { readonly is: 'request'; readonly row: RequestRowModel }
export interface CountedAsk {
  readonly wait: OrderWait
  readonly ask: AskRow | null
}
export interface AsksCount {
  readonly you: readonly CountedAsk[]
  readonly factory: readonly CountedAsk[]
  readonly also: readonly AskRow[]
}

/** The ONE row of its kind on an order (it names no record). */
const ONLY: Readonly<Record<string, string>> = { OFFER: 'offer', DESIGN: 'design', ACCEPT: 'reconfirm', LABEL: 'label', REST: 'rest', PAYMENT_NOTICE: 'told', PROBLEM: 'problem' }
const namesIt = ({ is, row }: AskRow, { door }: OrderWait): boolean => (is === 'request' ? row.id === door.id : row.id.endsWith(door.id) || (row.door?.kind === 'link' && row.door.href.includes(door.id)))
const ofItsKind = ({ is, row }: AskRow, { kind }: OrderWait): boolean => is === 'wait' && (row.id === ONLY[kind] || (kind === 'SAMPLE' && row.id.startsWith('approval-')))

export function asksCountOf(waits: OrderWaits, rows: { readonly you: readonly WaitRow[]; readonly factory: readonly WaitRow[]; readonly requests: readonly RequestRowModel[] }): AsksCount {
  const asks: AskRow[] = [...[...rows.you, ...rows.factory].map((row): AskRow => ({ is: 'wait', row })), ...rows.requests.map((row): AskRow => ({ is: 'request', row }))]
  const { counted, rest } = countedRows([...waits.forYou, ...waits.onOther], asks, namesIt, ofItsKind)
  const split = counted.map(({ wait, row }): CountedAsk => ({ wait, ask: row }))
  // "I paid": the factory checks it, so the same payment is not also said to be open.
  const told = waits.onOther.some((wait) => wait.kind === 'PAYMENT_NOTICE')
  return { you: split.slice(0, waits.forYou.length), factory: split.slice(waits.forYou.length), also: rest.filter(({ is, row }) => !(told && is === 'wait' && row.mark === 'deposit')) }
}
