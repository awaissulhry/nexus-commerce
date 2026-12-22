import { FLOOR_ASK_CODES } from '@nexus/factory-domain/production/baskets/signals'
import type { FloorAsk } from '../../sales/orders/record/production/floor-asks'
import type { DeskRead } from './api'

/**
 * owb-of7 step 1 (design plan § 5f, § 5zl "a counter tile is a button: it goes to its part of the page"; prototype office.js
 * designDesk) — the Design desk's rules, pure: its four sections in order, each tile's count, where a row opens, the scan codes in
 * words. No price anywhere (the read has none).
 */
export const DESK_SECTIONS = ['floor', 'asked', 'approvals', 'codes'] as const
export type DeskSection = (typeof DESK_SECTIONS)[number]

/** owb-of-lm1 (LOOK MATCH, prototype designDesk): a tile's key; "A change is asked" and "Ready for the print" go to a section too. */
export type DeskTileKey = DeskSection | 'change' | 'print'

/** The design's answers: a change is asked (refused, or approved with changes) · waits (open) · approved (not on the desk). */
export const changeAsked = (state: string): boolean => state === 'REFUSED' || state === 'APPROVED_WITH_CHANGES'
export const waitsForApproval = (state: string): boolean => state === 'OPEN'

/**
 * gh-s1-desk (glitch hunt 12-07, E6): the live changes that move the desk — a design request asked or answered, a floor ask raised or
 * answered, an order confirmed, printed or closed. The desk reads itself again on them (and on the tab's resync: the stream back, or
 * its fallback poll); before, it was read once and only after its own acts.
 */
export const DESK_EVENTS = ['approval_request.', 'help_call.', 'sales_order.'] as const
export const movesDesk = (type: string): boolean => DESK_EVENTS.some((prefix) => type.startsWith(prefix))

/**
 * The tiles, in the prototype's order (office.js designDesk): The floor asks you · Asked for graphics help · A change is asked ·
 * Waits for approval · Place the scan code (the orders not yet all placed; null before S3's placements) · Ready for the print (only
 * for one who prints: the confirmed orders before the print). Each goes to its section.
 */
export function deskTilesOf(read: DeskRead, prints = false): { readonly key: DeskTileKey; readonly to: DeskSection; readonly count: number | null }[] {
  return [
    { key: 'floor', to: 'floor', count: read.floor.length },
    { key: 'asked', to: 'asked', count: read.asked.length },
    { key: 'change', to: 'asked', count: read.approvals.filter((row) => changeAsked(row.state)).length },
    { key: 'approvals', to: 'approvals', count: read.approvals.filter((row) => waitsForApproval(row.state)).length },
    { key: 'codes', to: 'codes', count: read.codes ? read.codes.filter((row) => row.placed < row.pages).length : null },
    ...(prints ? [{ key: 'print' as const, to: 'codes' as const, count: read.codes ? read.codes.length : null }] : []),
  ]
}

/** Who prints and starts the work here (S3's window): production.print.start. */
export const mayPrintStart = (permissions: readonly string[]): boolean => permissions.includes('production.print.start')

/** The section's address on the page (a tile scrolls there). */
export const deskAnchorOf = (section: DeskSection): string => `desk-${section}`

/** Where a row opens: a confirmed order its page, a Draft or Sent order the office's draft page (L3). */
export const deskHrefOf = (prefix: string, row: { readonly kind: 'ORDER' | 'REQUEST'; readonly id: string }): string =>
  row.kind === 'ORDER' ? `${prefix}/sales/orders/${encodeURIComponent(row.id)}` : `${prefix}/sales/orders/new?draft=${encodeURIComponent(row.id)}`

/** "2 of 3 placed" and its tone: all placed → success; else warning. */
export const placedOf = (row: { readonly placed: number; readonly pages: number }): { readonly done: boolean; readonly placed: number; readonly pages: number } => ({ done: row.pages > 0 && row.placed >= row.pages, placed: Math.min(row.placed, row.pages), pages: row.pages })

/** Who may place a code here: production.print.start, or the designer (on his orders: the read lists only those). */
export const mayPlaceCode = (permissions: readonly string[]): boolean => permissions.includes('production.print.start') || permissions.includes('orders.view.own')

/** Who answers the floor's asks: production.calls.answer (the designer has it). */
export const mayAnswerFloor = (permissions: readonly string[]): boolean => permissions.includes('production.calls.answer')

/**
 * gh-b-45 (V02-P06#2): this session sees prices — it holds the price grain (money.price), the wall every page reads. The desk's note
 * ends "You see no price.": it is drawn only for a reader who truly sees none, never by a role's name.
 */
export const seesPrices = (permissions: readonly string[]): boolean => permissions.includes('money.price')

// ---- owr-s2-5 steps 2–3 (O6, O4; prototype office.js:73-91 designDesk) -----------------------------------------------------------------

/**
 * The floor's asks the desk words (prototype core.js ASKS_F: the words and icons; the codes S5's openDesignerAsks reads). An ask of
 * another code says "A question from the floor" (never the code on screen).
 */
export const DESK_ASK_CODES = ['ASK_LOGO', 'ASK_PATCH', 'ASK_TO_PATCH', 'ASK_UNCLEAR', 'ASK_OTHER'] as const
export type DeskAskCode = (typeof DESK_ASK_CODES)[number]
export const deskAskOf = (what: string): DeskAskCode | null => ((DESK_ASK_CODES as readonly string[]).includes(what) ? (what as DeskAskCode) : null)

/**
 * O4 (brief owr-s2-5 step 3; C-O4): the floor's "Design not clear" (ASK_UNCLEAR, answered by the designer) is drawn as the prototype's
 * "Design not clear" card — Chat · Mockup · "It is clear now" — after the other asks (prototype: the asks, then the unclear cards).
 */
export const UNCLEAR_ASK: DeskAskCode = 'ASK_UNCLEAR'
export const isUnclear = (row: Pick<DeskRead['floor'][number], 'what'>): boolean => row.what === UNCLEAR_ASK

/** The floor card's two lists, in the prototype's order: the asks (I take it · Done — tell the worker), then "Design not clear". */
export function floorListsOf(read: Pick<DeskRead, 'floor'>): { readonly asks: DeskRead['floor']; readonly unclear: DeskRead['floor'] } {
  return { asks: read.floor.filter((row) => !isUnclear(row)), unclear: read.floor.filter(isUnclear) }
}

/**
 * The line under a floor card's title: the basket ("B-0405") · what it is ("Race suit") · the department it stands at (owr-s5-f1, P office.js:86) · the order's
 * number · when it was asked (an unclear card: no time). Never the worker who asked (sales/design-desk/desk.ts: the lead's KEEP).
 */
export function floorSubOf(row: Pick<DeskRead['floor'][number], 'basketCode' | 'orderNumber'> & { readonly label?: string | null; readonly department?: string | null }, when: string | null): string {
  return [row.basketCode, row.label ?? null, row.department ?? null, row.orderNumber, when].filter((part): part is string => Boolean(part)).join(' · ')
}

/** owr-s5-f1: a department's words in the reader's language (its own translation, else its short name), as the floor's chips read it. */
export const departmentWordsOf = (department: DeskRead['floor'][number]['department'], locale: string): string | null =>
  department ? (department.nameI18n[locale] ?? department.shortName) : null

/**
 * owr-s5-f1 (FLOOR finish audit row 1; P fplus.js:176-180 askCustBtns + fansModal): a desk floor ask as the order page's ask
 * (sales/orders/record/production/floor-asks FloorAsk), so its ONE door (floorAskDoorOf) and its window (FloorAnswerWindow) are the
 * order page's own; null: not one of the floor's ask codes, or no order to pass it on.
 */
export function floorAskOfDeskRow(row: DeskRead['floor'][number]): FloorAsk | null {
  if (!row.orderId || !(FLOOR_ASK_CODES as readonly string[]).includes(row.what)) return null
  return { callId: row.callId, typeCode: row.what as FloorAsk['typeCode'], to: 'DESIGNER', since: row.since, state: row.state, basketCode: row.basketCode, about: row.label ?? null, customerAskedAt: null, may: row.may, picture: row.picture ? { fileId: row.picture.fileId, contentType: row.picture.contentType, small: { url: row.picture.src, expiresAt: row.picture.expiresAt } } : null }
}

/** O6: what the Mockup window shows — the order's picture big (lib/record-picture PictureViewer), and the order's page beside it. */
export interface DeskMockup {
  readonly source: 'order' | 'portalOrder' | 'basket'
  readonly id: string
  readonly number: string
  readonly href: string
  /** A basket's own picture (a question of the floor is about ONE basket): its address, held by the read. */
  readonly held?: { readonly url: string; readonly expiresAt: string }
}

/** The Mockup of the basket a worker asks about: the design of its own line. */
export const basketMockupOf = (prefix: string, row: DeskRead['floor'][number]): DeskMockup | null =>
  row.picture ? { source: 'basket', id: row.callId, number: [row.basketCode, row.label].filter(Boolean).join(' · '), href: row.orderId ? deskHrefOf(prefix, { kind: 'ORDER', id: row.orderId }) : prefix, held: { url: row.picture.src, expiresAt: row.picture.expiresAt } } : null

/** The Mockup of an order (an order's page) or of a Draft / Sent order (the office draft page). */
export const deskMockupOf = (prefix: string, row: { readonly kind: 'ORDER' | 'REQUEST'; readonly id: string }, number: string): DeskMockup => ({ source: row.kind === 'ORDER' ? 'order' : 'portalOrder', id: row.id, number, href: deskHrefOf(prefix, row) })

/** O5 (Chat): the record a card's Chat opens the office chat panel at (lib/record-frame chat-panel: the order frame's own record). */
export const deskChatOf = (row: { readonly kind: 'ORDER' | 'REQUEST'; readonly id: string }, label: string): { readonly type: 'SalesOrder' | 'PortalOrderRequest'; readonly id: string; readonly label: string } => ({ type: row.kind === 'ORDER' ? 'SalesOrder' : 'PortalOrderRequest', id: row.id, label })

// ---- owr-s1-f12a (OFFICE-ORDERS 45; prototype office.js:81 `custOf(o).name · plural(piecesOf(o), 'piece') · LIFE_WORD[o.life]`) ----------------
/** A design card's sub-line: "customer · N pieces · state"; null when the read does not say them (an older answer: the card's former line). */
export function deskJobSubOf(row: { readonly party?: { readonly name: string } | null; readonly pieces?: number | undefined; readonly life?: string | undefined }, words: { readonly pieces: (count: number) => string; readonly life: (life: string) => string }): string | null {
  if (!row.party || row.pieces === undefined || row.life === undefined) return null
  return `${row.party.name} · ${words.pieces(row.pieces)} · ${words.life(row.life)}`
}
// ---- end owr-s1-f12a
