import type { OrderWaitKind, WaitDoorTo } from '@nexus/factory-domain/sales/orders/waits'
import { INTL_LOCALE, type Locale } from '../i18n/locales'
import type { SectionTone } from '../record-sections/Kit'
import type { OrderWait, OrderWaitCounts, OrderWaits } from './schema'
import { pageTimeZone } from '../i18n/clock'

/**
 * N14 — the pure part of "Things that wait" (pictures 01, 04, 07–09): each kind's icon, the doors a page gives, the numbers. No React, no
 * API.
 */

/** Who reads: the office or the customer (the portal). */
export type WaitsSide = 'office' | 'portal'

export type WaitIcon = 'image' | 'swap' | 'calendar' | 'file' | 'truck' | 'money' | 'task' | 'message' | 'check' | 'alert' | 'hourglass'
export interface WaitFace {
  readonly icon: WaitIcon
  readonly tone: SectionTone
}
const FACE: Readonly<Record<OrderWaitKind, WaitFace>> = Object.freeze({
  OFFER: { icon: 'check', tone: 'blue' },
  FIRST_PIECE: { icon: 'check', tone: 'blue' },
  DESIGN: { icon: 'image', tone: 'purple' },
  SAMPLE: { icon: 'image', tone: 'purple' },
  ACCEPT: { icon: 'check', tone: 'blue' },
  REPROMISE: { icon: 'calendar', tone: 'blue' },
  COUNTER: { icon: 'swap', tone: 'yellow' },
  FILE: { icon: 'file', tone: 'blue' },
  TASK: { icon: 'task', tone: 'blue' },
  QUESTION: { icon: 'message', tone: 'blue' },
  FILE_CHECK: { icon: 'file', tone: 'blue' },
  LABEL: { icon: 'truck', tone: 'blue' },
  PRICE: { icon: 'money', tone: 'blue' },
  DEPOSIT: { icon: 'money', tone: 'emerald' },
  REST: { icon: 'money', tone: 'emerald' },
  CHANGE_REQUEST: { icon: 'swap', tone: 'yellow' },
  NEW_LINES: { icon: 'task', tone: 'yellow' },
  COUNTER_AGREED: { icon: 'swap', tone: 'yellow' },
  CUSTOMER_FILE: { icon: 'file', tone: 'blue' },
  PAYMENT_NOTICE: { icon: 'money', tone: 'emerald' },
  PROBLEM: { icon: 'alert', tone: 'red' },
  PRICE_MISSING: { icon: 'money', tone: 'yellow' },
  PRICE_TOO_HIGH: { icon: 'money', tone: 'red' },
  REVISION_REFUSED: { icon: 'alert', tone: 'red' },
  REPROMISE_REFUSED: { icon: 'calendar', tone: 'red' },
  FLOOR_ASK: { icon: 'message', tone: 'yellow' },
})
const known = (kind: string): kind is OrderWaitKind => Object.prototype.hasOwnProperty.call(FACE, kind)
/** A kind's icon and tone; one this page does not know yet: the plain hourglass (its words come with it). */
export const waitFaceOf = (kind: string): WaitFace => (known(kind) ? FACE[kind] : { icon: 'hourglass', tone: 'slate' })
/** The button's words (a key of order-waits): the kind's own on this door, else "Open". */
export const waitDoorKeyOf = (side: WaitsSide, kind: string): string => (known(kind) ? `door.${side}.${kind}` : 'door.other')

/** What a row opens: an act of the page (a window, a tab) or an address. `null`: this reader has no door to it here (words only). */
/** `reads`: the act may first read what it opens; the window it is pressed in stays until then (the page closes it), and its button says "Reading…". */
export type WaitAct = { readonly run: () => void; readonly reads?: boolean } | { readonly href: string } | null
/** A page's doors: ONE per thing a row can point at (contract § 9.1), so a new one cannot be forgotten. */
export type WaitDoors = Readonly<Record<WaitDoorTo, (row: OrderWait) => WaitAct>>
export function waitActOf(doors: WaitDoors, row: OrderWait): WaitAct {
  const door = (doors as Partial<Record<string, (row: OrderWait) => WaitAct>>)[row.door.to]
  return door ? door(row) : null
}

/** The ONE count: the rows themselves (the button, the window, the tab's badge; the list's chip carries the server's count of them). */
export const waitCountsOf = (waits: OrderWaits | null | undefined): OrderWaitCounts => ({ forYou: waits?.forYou.length ?? 0, onOther: waits?.onOther.length ?? 0 })

/**
 * Next round 2026-12-18 (B1, Owner Q3 = A): an order's ONE number, on both doors — what waits for this reader, else what waits on the other
 * side. Always one of the two numbers the header shows (the amber "N for you", else the quiet "N wait on …"), never their sum: the office's
 * Changes badge, Asks & changes and "Open", the portal's "Open" and Asks & changes, and the list's chip all say it.
 */
export const oneNumberOf = (counts: OrderWaitCounts): number => counts.forYou || counts.onOther

/** The address part that opens an order with this window open (a list's "N for you", portal Home, /waiting). */
export const WAITS_PARAM = 'waits'
export const withWaitsOpen = (href: string): string => {
  const [path, hash] = href.split('#') as [string, string?]
  return `${path}${path.includes('?') ? '&' : '?'}${WAITS_PARAM}=1${hash ? `#${hash}` : ''}`
}
export const opensWaits = (search: { get(name: string): string | null } | null | undefined): boolean => search?.get(WAITS_PARAM) === '1'

/** "2 Dec" — the day it waits since (with its year when it is not this one). */
export function sinceDay(at: string, locale: Locale, now: Date = new Date()): string {
  const day = new Date(at)
  const year = (date: Date) => new Intl.DateTimeFormat('en', { timeZone: pageTimeZone(), year: 'numeric' }).format(date)
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone: pageTimeZone(), day: 'numeric', month: 'short', ...(year(day) === year(now) ? {} : { year: 'numeric' }) }).format(day)
}

/**
 * ONE number: a card that has its own, richer rows ("Asks & changes") counts the waits, never its rows. Each wait takes the row that stands for
 * it — by its record first, then (`loosely`) a row that names no record — or is drawn itself (`row: null`). The rows no wait took are
 * `rest`: true and worth a line, but not counted, because the header does not count them.
 */
export function countedRows<R>(waits: readonly OrderWait[], rows: readonly R[], stands: (row: R, wait: OrderWait) => boolean, loosely: (row: R, wait: OrderWait) => boolean = () => false): { readonly counted: readonly { readonly wait: OrderWait; readonly row: R | null }[]; readonly rest: readonly R[] } {
  const rest = [...rows]
  const taken = new Map<OrderWait, R>()
  for (const rule of [stands, loosely]) {
    for (const wait of waits) {
      if (taken.has(wait)) continue
      const at = rest.findIndex((row) => rule(row, wait))
      if (at >= 0) taken.set(wait, rest.splice(at, 1)[0]!)
    }
  }
  return { counted: waits.map((wait) => ({ wait, row: taken.get(wait) ?? null })), rest }
}
