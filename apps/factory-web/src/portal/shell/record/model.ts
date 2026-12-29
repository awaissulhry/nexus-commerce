import { opensInPortal } from '@nexus/factory-domain/portal/records'
import { formatDate } from '../../../lib/i18n/format'
import type { Locale } from '../../../lib/i18n/locales'
import { defaultWidthAt, DOCK_COLUMNS, DOCK_FROM, frameMode, isThreadKey, type FrameMode } from '../../../lib/record-frame/model' // pp-k1 k1.3: the frame's core
import { DOCK_WIDTHS, type DockWidth } from '../../../lib/record-thread/head/model' // pp-k1 k1.3: the dock's widths

/**
 * B-TH-273 — the portal record frame (threads plan PL3; design kit §2; tree E "Portal record pages"; feature PL3-F03): the pure
 * part, held by record-frame.vitest.test.ts. Every portal record page (a customer's order, return, complaint, repair; a supplier's
 * purchase order and delivery notice; a workshop's job; the accountant's room) docks the record's ONE conversation like the office:
 *
 * - From 1280 px the conversation is DOCKED on the right — pp-w1 (L8): first a third of the portal's main area below 1600 px, 40 %
 *   from 1600 (the office's rule), a width the person chose kept — sticky while the body scrolls, its own scroll, the box at its foot.
 * - Below 1280 px the body leads and the band's "Messages" button ("Messages (2 new)", pp-w1) opens the conversation full width; Back
 *   returns to the same tab and scroll. On a phone the same (PL4).
 * - No Messages tab and no Ask modal: the frame's ⋯ "Ask a question" focuses the docked box (it opens the full-width view first
 *   when the page is narrower); an old `?tab=messages` address opens the record's first tab with the conversation shown (R-8).
 * - ONE conversation per page; notices stay in the body column, never above the conversation.
 *
 * pp-k1 k1.3 (O2-B3): this file held a declared copy of the office frame's numbers (where it docks, the columns, ⌘J) and nothing
 * kept them equal. It reads the shared core now (lib/record-frame/model.ts, which also holds PHONE_BELOW, threadPixels and the
 * office's first-width rule defaultWidthAt). The portal names below stay, each the core's own value, so no host is renamed; the
 * portal keeps its three widths (no `full`: a portal record page keeps its body). record-frame-core.vitest.test.ts pins them equal.
 */

/** From this width the conversation docks beside the body (the core's DOCK_FROM). */
export const PORTAL_DOCK_FROM = DOCK_FROM

/** How the page shows the conversation at a width: docked beside the body, or behind the "Messages" button (full width). */
export type PortalFrameMode = FrameMode

/** The core's frameMode: docked from PORTAL_DOCK_FROM, else stacked. */
export const portalFrameMode: (viewport: number) => PortalFrameMode = frameMode

/** The body : conversation columns (the gap is the grid's): 3 : 2, so ~40 % at every width (the core's 40 %). */
export const PORTAL_DOCK_COLUMNS: string = DOCK_COLUMNS.forty

// ---- F-SA-264 (sales page plan N6, R6, P11, P20): the portal frame gets the office's widths (a third · 40 % · half) and Hide / Show
// (⌘J), remembered on this device per person (a private window keeps nothing). pp-w1 (w1.1, L3): they are the rows of the thread
// head's ⋯ (the frame hands the thread `width` + `choose`); the frame draws no row of its own.
/** pp-k1: the office dock's widths but `full`, in the office's order. */
export type PortalDockWidth = Exclude<DockWidth, 'full'>
export const PORTAL_DOCK_WIDTHS: readonly PortalDockWidth[] = DOCK_WIDTHS.filter((width): width is PortalDockWidth => width !== 'full')
/** The width before the window is known (a server render; a design case that names none). */
export const DEFAULT_PORTAL_DOCK_WIDTH: PortalDockWidth = 'forty'

/**
 * pp-w1 (w1.1, L8): the dock's FIRST width on every portal frame page is the office's rule (the core's defaultWidthAt 'grid'): a third
 * below 1600 px, 40 % from 1600 px — so the Overview keeps its pairs at 1440 (body 749 px, not 674). A width the person chose is kept.
 */
export function portalFirstWidth(viewport: number): PortalDockWidth {
  return defaultWidthAt('grid', viewport) === 'third' ? 'third' : 'forty'
}

/** The body : conversation columns of each width (the gap is the grid's): the office dock's own (the core's DOCK_COLUMNS). */
export const PORTAL_DOCK_COLUMNS_OF: Readonly<Record<PortalDockWidth, string>> = {
  third: DOCK_COLUMNS.third,
  forty: DOCK_COLUMNS.forty,
  half: DOCK_COLUMNS.half,
}

export const isPortalDockWidth = (value: unknown): value is PortalDockWidth => typeof value === 'string' && (PORTAL_DOCK_WIDTHS as readonly string[]).includes(value)

/** Where the width and "hidden" are kept on this device: per signed-in person (one portal person, every record page). */
export const portalWidthKey = (personId: string) => `fw-portal.thread.width.${personId}`
export const portalHiddenKey = (personId: string) => `fw-portal.thread.hidden.${personId}`

/**
 * What the person left on this device: the width they chose (null: none — the first width applies, portalFirstWidth) and whether the
 * conversation was hidden. Closed storage: nothing chosen.
 */
export function readPortalDock(storage: Pick<Storage, 'getItem'> | null, personId: string): { readonly width: PortalDockWidth | null; readonly hidden: boolean } {
  try {
    const width = storage?.getItem(portalWidthKey(personId))
    return { width: isPortalDockWidth(width) ? width : null, hidden: storage?.getItem(portalHiddenKey(personId)) === '1' }
  } catch {
    return { width: null, hidden: false }
  }
}

/**
 * Keeps a chosen width (pp-w1, L8: every choice, 40 % too — the first width depends on the window) or forgets it (null: back to the
 * first width), and hidden (false forgets it). A closed storage (a private window) forgets quietly.
 */
export function writePortalDock(storage: Pick<Storage, 'setItem' | 'removeItem'> | null, personId: string, change: { readonly width?: PortalDockWidth | null; readonly hidden?: boolean }): void {
  try {
    if (change.width !== undefined) {
      if (change.width === null) storage?.removeItem(portalWidthKey(personId))
      else storage?.setItem(portalWidthKey(personId), change.width)
    }
    if (change.hidden !== undefined) {
      if (change.hidden) storage?.setItem(portalHiddenKey(personId), '1')
      else storage?.removeItem(portalHiddenKey(personId))
    }
  } catch {
    // Only a convenience of this device.
  }
}

/** ⌘J (Ctrl J on other systems): hide or show the docked conversation, open or close the full-width one. Never with Alt or Shift. The core's isThreadKey. */
export const isPortalThreadKey: typeof isThreadKey = isThreadKey

// ---- end F-SA-264

/**
 * pp-w1 (w1.1; 10-design § 4, P0-B4): the band's thread button, the office's Thread twin — "Messages (2 new)" before the ⋯ when the
 * conversation is not on screen: docked but hidden (it shows it again), or narrower with the full-width view closed (it opens it). On
 * screen, none (the thread's own head holds Hide). No row of the body holds it any more.
 */
export function bandThreadOf(input: { readonly hasThread: boolean; readonly mode: PortalFrameMode; readonly hidden: boolean; readonly viewOpen: boolean; readonly count: number }): { readonly count: number } | null {
  if (!input.hasThread) return null
  const offScreen = input.mode === 'docked' ? input.hidden : !input.viewOpen
  return offScreen ? { count: Math.max(0, input.count) } : null
}

/** The portal's main area at a window width: the window less the rail (240) and the main's padding (2 × 30), as PL3 measures it. */
export function portalMainPixels(viewport: number): number {
  return Math.max(0, viewport - 240 - 60)
}

/** The address term that keeps the full-width conversation open below 1280 px (Back closes it: the browser's history holds it). */
export const PORTAL_THREAD_PARAM = 'thread'

/** owr-s3-asks (N14 item 3): the message a door names (`#message:<id>`, a floor question's: the API's taskAnchor), or null. */
export function portalMessageOf(hash: string): string | null {
  const match = /^#message(?::|%3A)([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(hash)
  return match ? match[1]! : null
}

/**
 * What an address asks of the frame on arrival (R-8: every old address keeps working): an old `?tab=messages` (a list's Messages
 * link, a mail, a notification), `?thread=new` (a list's new-messages mark) or the anchor `#messages` shows the conversation; the
 * page's own tab rule then opens its first tab for `messages` (`tabOrFirst`). `?thread=open` is the narrow page's own view: kept.
 */
export function portalArrivalOf(search: string | { get(name: string): string | null } | null | undefined, hash = ''): { readonly openThread: boolean; readonly focus: boolean } {
  const anchor = hash === '#messages' || portalMessageOf(hash) !== null // owr-s3-asks: a message's own door
  if (!search) return { openThread: anchor, focus: false }
  const params = typeof search === 'string' ? new URLSearchParams(search.startsWith('?') ? search : `?${search}`) : search
  const old = params.get('tab') === 'messages'
  const fresh = params.get(PORTAL_THREAD_PARAM) === 'new'
  return { openThread: old || fresh || anchor, focus: old }
}

/** The address without the arrival terms the frame took (`tab=messages`, `thread=new`); the narrow view's `thread=open` when asked. */
export function portalArrivalCleaned(search: string, openNarrow: boolean): string {
  const next = new URLSearchParams(search.startsWith('?') ? search : `?${search}`)
  if (next.get('tab') === 'messages') next.delete('tab')
  if (next.get(PORTAL_THREAD_PARAM) === 'new') next.delete(PORTAL_THREAD_PARAM)
  if (openNarrow) next.set(PORTAL_THREAD_PARAM, 'open')
  const query = next.toString()
  return query ? `?${query}` : ''
}

/**
 * A page's tab from the address: one of its tabs, else its first — an old `?tab=messages` (the Messages tab is gone: the frame
 * shows the conversation) or `?tab=documents` on a page that merged it lands on the first tab. `Object.hasOwn`-safe: a key of
 * Object.prototype is never a tab.
 */
export function tabOrFirst<T extends string>(tabs: readonly T[], asked: string | null | undefined, merged: Readonly<Record<string, T>> = {}): T {
  if (asked && (tabs as readonly string[]).includes(asked)) return asked as T
  if (asked && Object.prototype.hasOwnProperty.call(merged, asked)) return merged[asked]!
  return tabs[0]!
}

/**
 * The "Messages" button below 1280 px (PL3-F03): "Messages", or "Messages (2 new)" with the person's own new messages (99+ above
 * 99); the screen reader hears "Messages, 2 new". The count is the person's own reading (B-TH-027), never anyone else's.
 */
export function messagesButtonWords(count: number): { readonly key: 'record.frame.messages' | 'record.frame.messagesNew' | 'record.frame.messagesMany'; readonly count?: number; readonly label: { readonly key: 'record.frame.messagesNewLabel'; readonly count: number } | null } {
  if (count <= 0) return { key: 'record.frame.messages', label: null }
  const shown = Math.min(count, 99)
  return { key: count > 99 ? 'record.frame.messagesMany' : 'record.frame.messagesNew', count: shown, label: { key: 'record.frame.messagesNewLabel', count: shown } }
}

/**
 * B-TH-274 / B-TH-276 (P-ANY, PL5): a record's conversation as its own page — the portal's generic page `/open/<type>/<id>` with
 * `view=conversation`, which never sends on to the record's own page (an invoice's "Ask about this invoice": its conversation, not
 * the Documents library). `Party` with the person's own party id is the account conversation ("Ask us a question").
 */
export const CONVERSATION_VIEW = 'conversation'

export function conversationHref(prefix: string, record: { readonly type: string; readonly id: string }): string {
  return `${prefix}/open/${encodeURIComponent(record.type)}/${encodeURIComponent(record.id)}?view=${CONVERSATION_VIEW}`
}

/** The account conversation (a question with no record): the generic page of the person's own party. */
export function accountConversationHref(prefix: string, partyId: string): string {
  return `${prefix}/open/Party/${encodeURIComponent(partyId)}`
}

/** Where the answer to news of a record with no page in the portal is written: the account conversation, which says so (`?answer=here`). Its anchor
 * is no part of the page: at `#messages` the browser would scroll that word away, and with none it keeps the news' own. */
export const ANSWER_HERE = 'here'
export function answerHref(prefix: string, partyId: string): string {
  return `${accountConversationHref(prefix, partyId)}?answer=${ANSWER_HERE}#answer`
}

/** The route's rule: a record whose own page is built opens it, unless the address asks for its conversation page. */
export function opensOwnPage(page: string | null, view: string | string[] | null | undefined): boolean {
  return page !== null && view !== CONVERSATION_VIEW
}

/**
 * B-TH-274 (P-ANY.summary): the summary's state pill tone from the state code the partner view gives (only words of real states;
 * the tone is a reading aid): finished well → success, waiting on the person or held → warning, refused or ended → neutral,
 * anything else in progress → info.
 */
export type SummaryTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'
const DONE = new Set(['DELIVERED', 'SHIPPED', 'CLOSED', 'PAID', 'COMPLETED', 'COMPLETE', 'APPROVED', 'ACCEPTED', 'DONE', 'RECEIVED', 'RESOLVED', 'RETURNED', 'CONFIRMED', 'ORDERED', 'ACTIVE'])
const WAITING = new Set(['PENDING_APPROVAL', 'NEED_INFO', 'ON_HOLD', 'HELD', 'OVERDUE', 'AWAITING_CUSTOMER', 'WAITING', 'PARTIALLY_PAID'])
const ENDED = new Set(['CANCELLED', 'CANCELED', 'DECLINED', 'REJECTED', 'VOID', 'VOIDED', 'ARCHIVED', 'LOST', 'WITHDRAWN', 'EXPIRED', 'NOT_AN_ORDER', 'INACTIVE'])
export function summaryTone(code: string | null | undefined): SummaryTone {
  if (!code) return 'neutral'
  if (DONE.has(code)) return 'success'
  if (WAITING.has(code)) return 'warning'
  if (ENDED.has(code)) return 'neutral'
  return 'info'
}

/** Where `/open/<type>/<id>` sends on to: the record's own page, the account conversation for a kind with no page here at all; null: it stays. */
export function sentOnTo(asked: { readonly type: string; readonly page: string | null; readonly view: string | string[] | null | undefined; readonly prefix: string; readonly partyId: string }): string | null {
  if (asked.page !== null) return opensOwnPage(asked.page, asked.view) ? `${asked.prefix}${asked.page}` : null
  return opensInPortal(asked.type) ? null : answerHref(asked.prefix, asked.partyId)
}

/** The generic page's link to the record a summary belongs to: its `/open/` address (the route opens its own page when built). */
export function parentHref(prefix: string, parent: { readonly recordType: string; readonly recordId: string }): string {
  return `${prefix}/open/${encodeURIComponent(parent.recordType)}/${encodeURIComponent(parent.recordId)}`
}

/**
 * B-TH-273: the record types whose own portal page docks THEIR conversation in the record frame (an order, a return, a complaint, a
 * repair, a purchase order, a job). "Ask a question" about one of them from another page (Documents' "Ask us for it" about an order)
 * opens that page with the conversation shown and its box focused (`?tab=messages`: the frame's arrival rule) — not a second copy
 * of the conversation; any other record opens its conversation page (`conversationHref`).
 */
export const DOCKED_RECORD_TYPES: ReadonlySet<string> = new Set(['SalesOrder', 'ReturnAuthorisation', 'Complaint', 'RepairOrder', 'PurchaseOrder', 'SubcontractOrder'])

/** Where "Ask a question" about a record goes from a page that does not dock it: its own page's docked box, else its conversation page. */
export function askHref(prefix: string, record: { readonly type: string; readonly id: string }, ownPage: string | null): string {
  if (ownPage && DOCKED_RECORD_TYPES.has(record.type) && !ownPage.includes('?') && !ownPage.includes('#')) return `${prefix}${ownPage}?tab=messages`
  return conversationHref(prefix, record)
}

/** "It waits for a yes or no until 22/01/2027. The link is in the e-mail to Anna Example." — true for whoever of theirs reads it. */
export const quoteWaitsOf = (waits: { readonly until: string | null; readonly linkTo: string | null }, locale: Locale, t: (key: string, params?: Readonly<Record<string, string>>) => string): string =>
  [waits.until ? t('record.quoteWaits.until', { day: formatDate(waits.until, { locale }) }) : t('record.quoteWaits.open'), waits.linkTo ? t('record.quoteWaits.linkTo', { name: waits.linkTo }) : t('record.quoteWaits.link')].join(' ')
