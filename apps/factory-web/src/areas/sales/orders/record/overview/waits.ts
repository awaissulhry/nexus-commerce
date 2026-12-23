import { isOpenReturn } from '@nexus/factory-domain/sales/portal-returns/rules'
import type { ReturnStatus } from '@nexus/factory-domain/sales/returns/rules'
import type { OrderLife } from '@nexus/factory-domain/sales/order-life'
import { lifeOfOrder, type DesignState, type LegFacts } from '../band/model'
import type { WaitingDoor, WaitingRow, WaitingWords } from './model'
import type { Order } from '../../api'
import type { AskWaitLine } from '../../../../../lib/record-thread/files-view/asks/asks'
import { lineNameOf } from './lines-progress'

/**
 * owr-s2-f3 (finish audit F3a: OFFICE-ORDERS rows 8, 16, 34 + N3 / W11; P = prototype rec.js:498-532 waitingOf / waitingGroups) — P's
 * rows of "What waits" on an office order, pure: each row from ONE fact the page already reads, in P's order, in P's three groups
 * (Waiting on us · Waiting on {customer} · Still to do), with ONE door drawn only for who may and "your turn" when that door is this
 * reader's (P's `turn`). A fact the page did not read (null / absent) makes no row — never a guess.
 *
 * `orderWaitingOf` (./model.ts) stays THE one call: it hands these facts to `pWaitsOf`, merges the rows with today's blocker / yes
 * rows (`waitingOf`) and every reader — Changes › Waiting, Overview's "Asks & changes", the Changes tab count + dot, Open points and
 * the Overview notice — draws the same rows and counts ONE number.
 *
 *   #  group  P's words                                                   fact                                   door
 *   1  us     The customer asks: {what} / … to cancel the order           BRAND_REQUEST · REQUEST blocker         Answer…  (pOfBlocker)
 *   2  us     The order is on hold[: {why}]                                headline.held (ONE row)                 Open Production
 *   3  us     The designer helps with the graphics (gh-s1-walk E6)         design HELP (read)                      Send the design for approval
 *   4  us     The customer asks a change of the design                     design CHANGE                           Send the design for approval
 *   5  us     The floor asks the {to}: {what} ({basket})                   each open floor ask                     Done — tell the worker… (designer);
 *                                                                                                                  no designer on it: Give it to <designer>
 *   6  us     A file arrived: check it · {who} uploads a file · The        files `asks` ARRIVED / OPEN,            Open Files
 *             customer asks for a file                                     `fromCustomer` OPEN
 *   7  us     The customer says it paid: check the bank and record it      each open "I paid" notice               Open Money
 *   8  us     A complaint / A return is open: {text}                       links: complaint not CLOSED, open return Open Shipments
 *  11  them   The shipping label is not sent yet                           a leg at our warehouse, no label        —
 *  12  them   {n} line(s) still wait(s) for a mockup or the sizes          lines whose sizes come later            Open Files
 *  13  them   The customer sends a file · checks our file: {what}          PARTNER_TASK UPLOAD_DOCUMENT · fromCustomer ARRIVED  Open Files
 *  14  them   The deposit / The rest of the payment is open / part paid    chain.depositRequests (./model.ts)      Open Money
 *  15  todo   The pages and the basket cards are not printed yet          CONFIRMED, never printed                Print and start the work…
 *  16  todo   The floor lost a page of {basket}: print it again            a basket card's PAPER problem           Print again…
 *  17  todo   Choose how it ships                                          READY with pieces ready                 Ship… (else Open Shipments)
 *  18  todo   Shipment {number} is a draft / packed / on hold: {why}       each DRAFT / PACKED shipment            Open…
 *
 * F3b (the server half, later): rows 9 and 10 keep the API's words until production-read says P's; the mockup half of row 12 waits for
 * the order read's `lines[].hasMockup`. Row "A line has no factory price yet" has no fact (left out, named in the plan).
 */

/** P's row numbers (the plan's table) — the order inside each group. */
export type WaitRowNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18

/** A line as row 12 reads it (the order read's). */
export interface WaitLine {
  readonly id: string
  readonly kind: string
  readonly sizes: readonly { readonly size: string | null; readonly quantity?: number }[]
  /** owr-s2-f3c (ov2b "Sizes to follow"): the line's count — above its size rows, the rest of its sizes follow; absent: not read. */
  readonly quantity?: number
  readonly closedShort?: unknown
  /** owr-s2-f3c (F3b): the order read's yes / no (office readers); absent: an older read — no "no mockup" then. */
  readonly hasMockup?: boolean | undefined
  /** false: a product as it is, nobody draws anything for it. */
  readonly mustBeDrawn?: boolean | undefined
  /** owr-s2-waits2 (L-7; ov4c): the line waits for its factory price ("price to follow"); absent: not said. */
  readonly priceToFollow?: boolean | undefined
}

/** A shipment as row 18 reads it (the order read's chain). */
export interface WaitShipment {
  readonly id: string
  readonly number: string
  readonly status: string
  readonly holds?: readonly { readonly words: string | null; readonly placedAt?: string }[]
  readonly packedAt?: string | null
}

/** One of the customer's own asks for a file (the files read's `fromCustomer`, owr-s2-2 P10). */
export interface CustomerOwnAsk {
  readonly id: string
  readonly what: string
  readonly state: string
  readonly askedAt: string
}

/** The facts P's rows come from — each null / absent when the page did not read it (then: no row). */
export interface WaitFacts {
  /** The order's life (the band's rule: its status, its pieces, S3's legs). */
  readonly life?: OrderLife | null
  readonly status?: string | null
  /** The FIRST print (chain.printedAt): null never printed; absent: not read. */
  readonly printedAt?: string | null
  /** The first print: how many points stop it, and whether it is the next step now; absent: not read. */
  readonly print?: { readonly stops: number; readonly next: boolean } | null
  /** Pieces ready and on no shipment (progress.readyNow); absent: not read. */
  readonly readyNow?: number | null
  readonly lines?: readonly WaitLine[] | null
  readonly shipments?: readonly WaitShipment[] | null
  /** The production read's hold: held, why in the page's language (the typed note, else the hold's words), since. */
  readonly hold?: { readonly held: boolean; readonly why: string | null; readonly since: string | null } | null
  /** The design's state as THIS reader reads it (`reads`: the order's ARTWORK / PROOF requests are read for them). */
  readonly design?: { readonly state: DesignState | null; readonly reads: boolean } | null
  readonly floorAsks?: readonly { readonly callId: string; readonly typeCode: string; readonly to: string; readonly since: string; readonly basketCode: string | null; readonly noDesigner?: { readonly giveTo: readonly { readonly id: string; readonly name: string }[] } | null | undefined }[] | null
  readonly fileAsks?: readonly { readonly id: string; readonly status: 'OPEN' | 'ARRIVED'; readonly words: string | null; readonly who: { readonly label: string }; readonly askedAt: string; readonly forMe: boolean; readonly may: { readonly answer: boolean; readonly decide: boolean } }[] | null
  readonly fromCustomer?: readonly CustomerOwnAsk[] | null
  readonly notices?: readonly { readonly id: string; readonly state: string; readonly at: string }[] | null
  readonly complaints?: readonly { readonly id: string; readonly status: string; readonly receivedAt: string; readonly text?: string | null }[] | null
  readonly returns?: readonly { readonly id: string; readonly status: string; readonly requestedAt: string; readonly text?: string | null }[] | null
  /** S3's warehouse legs, each with whether its label came (absent: an older read — no row 11). */
  readonly legs?: readonly LegFacts[] | null
  /** The baskets the floor lost a page of (a board card's PAPER problem, not shipped): its id and its NAME ("B-0405"). */
  readonly lostPages?: readonly { readonly bundleId: string; readonly basket: string }[] | null
}

/** Who may use each door (the order's tabs and rights): a door is drawn only for who may (P waitingGroups `may`). */
export interface WaitMay {
  /** The order's tabs this reader has (recordTabs): Production, Money, Shipments; Files is everyone's. */
  readonly production: boolean
  readonly money: boolean
  readonly shipments: boolean
  /** Put work on hold / lift it (workorders.hold): the hold is their turn (P `turn` otto). */
  readonly holdWork: boolean
  /** Send the design for approval (maySendDesign). */
  readonly sendDesign: boolean
  /** Answer the floor's asks (production.calls.answer: the designer, the owner). */
  readonly answerFloor: boolean
  /** Record the customer's payment (payments.record): an "I paid" notice is their turn. */
  readonly recordPayment: boolean
  /** Sales and the owner (orders.manage): a complaint or a return is their turn. */
  readonly manage: boolean
  /** Print and start the work (production.print.start). */
  readonly print: boolean
  /** Print again (production.print.start on a printed order: printAgainShownOf). */
  readonly printAgain: boolean
  /** Ship… (shipping.manage or shipping.plan). */
  readonly ship: boolean
  /** owr-s2-waits2 (L-7): reads prices (money.price) — "A line has no factory price yet" is said only to them. */
  readonly prices?: boolean
  /** Hears that a price is missing or a payment open, without a sum (hearsMoneyWaits). */
  readonly hearsWaits?: boolean
  /** owr-s2-waits2 (L-7): sets a line's price (money.price + orders.manage: the Lines tab's amendment) — P's `turn` otto. */
  readonly setPrice?: boolean
}

/** No reader's facts given (a design case, an older caller): every tab drawn (recordTabs' own default), no act, nobody's turn. */
export const DEFAULT_WAIT_MAY: WaitMay = Object.freeze({ production: true, money: true, shipments: true, holdWork: false, sendDesign: false, answerFloor: false, recordPayment: false, manage: false, print: false, printAgain: false, ship: false })

const NONE: WaitingDoor = { kind: 'none' }
const go = (open: boolean, tab: 'production' | 'money' | 'files' | 'shipments' | 'lines', anchor: string | null): WaitingDoor => (open ? { kind: 'go', tab, anchor } : NONE)
const words = (key: string, params?: Readonly<Record<string, string | number>>, nested?: WaitingWordsNested): WaitingWords => ({ kind: 'phrase', phrase: params ? { key, params } : { key }, ...(nested ? { nested } : {}) })
type WaitingWordsNested = Extract<WaitingWords, { kind: 'phrase' }>['nested']

/**
 * owr-s2-waits2 (look L-6; P rec.js:498-526 `add(side, icon, …)`, v2.css:884 `.reqrow > .ic`): each P row's icon, by P's own name — the
 * view draws it (15 px, the row's quiet colour) before the words. A row P has no icon for (today's other rows): `hourglass`, P's waiting.
 */
export type WaitIcon = 'swap' | 'pause' | 'image' | 'pencil' | 'usercheck' | 'file' | 'bank' | 'alert' | 'undo' | 'hourglass' | 'printer' | 'truck' | 'package' | 'tag' | 'check'
const ICON_OF_KIND: Readonly<Record<string, WaitIcon>> = {
  HELD: 'pause', DESIGN_HELP: 'image', DESIGN_CHANGE: 'image', DESIGN_BEFORE: 'image', DESIGN_BACK: 'image', FILE_ARRIVED: 'file', FILE_ASKED: 'file', CUSTOMER_ASKS_FILE: 'file', PAID_NOTICE: 'bank',
  COMPLAINT: 'alert', RETURN: 'undo', LABEL: 'file', LINES_WAIT: 'hourglass', CUSTOMER_CHECKS_FILE: 'file', NOT_PRINTED: 'printer', PAGE_LOST: 'printer',
  CHOOSE_SHIP: 'truck', SHIPMENT: 'package', NO_PRICE: 'tag', YES: 'check',
}
/** A row's icon: its own (a P row's, set where it is made), else its kind's, else P's waiting hourglass. */
export const waitIconOf = (row: Pick<WaitingRow, 'kind' | 'sub' | 'icon'>): WaitIcon => row.icon ?? (row.kind === 'BRAND_REQUEST' && row.sub === 'PROBLEM' ? 'alert' : ICON_OF_KIND[row.kind] ?? 'hourglass')

interface RowIn {
  readonly p: WaitRowNumber
  readonly kind: string
  readonly id: string
  readonly on: 'US' | 'BRAND'
  readonly since: string | null
  readonly words: WaitingWords
  readonly door: WaitingDoor
  readonly mine: boolean
  readonly todo?: boolean
  /** owr-s2-waits2 (L-6): P's icon when the kind alone does not say it (a floor ask's who, a shipment on hold). */
  readonly icon?: WaitIcon
}
const rowOf = (row: RowIn): WaitingRow => ({
  key: `P${row.p}:${row.kind}:${row.id}`,
  kind: row.kind,
  sub: null,
  ref: null,
  on: row.on,
  since: row.since,
  words: row.words,
  // A door this reader may not use is not drawn (the kit's rule), and "your turn" only with a door.
  door: row.door,
  place: 'REQUEST',
  p: row.p,
  mine: row.mine && row.door.kind !== 'none',
  ...(row.todo ? { group: 'todo' as const } : {}),
  ...(row.icon ? { icon: row.icon } : {}),
})

/** The lives after the order left the factory (P: shipped, warehouse, delivered, gone): no line waits for a file then. */
const LEFT: ReadonlySet<OrderLife> = new Set<OrderLife>(['SHIPPED', 'AT_OUR_WAREHOUSE', 'DELIVERED', 'WITHDRAWN'])
/** owr-s2-waits2 (L-7; P `!['draft', 'gone', 'delivered'].includes(o.life)`): the lives where no line waits for its price on this page. Delivered is none: nothing is invoiced before it. */
const NO_PRICE_LIVES: ReadonlySet<OrderLife> = new Set<OrderLife>(['DRAFT', 'SENT', 'WITHDRAWN'])

/** owr-s2-f3c (F3b): the lines a mockup is made for — the garments (P files.js:25 reads its items: never a fee, freight or plant line). */
const GARMENT_KINDS: ReadonlySet<string> = new Set(['SIZE_GRID', 'MADE_TO_MEASURE'])
/** owr-s2-f3c (F3b; P files.js:25 "no mockup yet"): a garment line the order read says has no mockup (one closed short waits for nothing). */
export const noMockupOf = (line: WaitLine): boolean => line.hasMockup === false && GARMENT_KINDS.has(line.kind) && !line.closedShort
/** A line that WAITS for one: something of it must be drawn (the server's one rule, before and after the Confirm). A product as it is needs none. */
export const waitsForMockup = (line: WaitLine): boolean => noMockupOf(line) && line.mustBeDrawn !== false

/**
 * Row 12 (the sizes half): a size-grid line whose sizes come later — the read names no size on it (`sizes: [{ size: null }]`), or
 * (owr-s2-f3c, after ov2b "Sizes to follow" — S1's catch) it names SOME and its count is above them: the rest follow.
 */
export const sizesLaterOf = (line: WaitLine): boolean => {
  if (line.kind !== 'SIZE_GRID' || line.closedShort || line.sizes.length === 0) return false
  if (line.sizes.some((size) => size.size === null)) return true
  const sized = line.sizes.reduce((sum, size) => sum + (size.quantity ?? 0), 0)
  return line.quantity !== undefined && line.sizes.every((size) => size.quantity !== undefined) && line.quantity > sized
}

/**
 * The lines that wait for a file (P files.js:25 `waits`): F3a — the sizes come later; owr-s2-f3c (F3b) — + no mockup yet (the order read's
 * `lines[].hasMockup`, office readers only). Not once the order left the factory.
 */
export function waitingLinesOf(facts: Pick<WaitFacts, 'lines' | 'life'>): readonly WaitLine[] {
  if (!facts.lines || (facts.life && LEFT.has(facts.life))) return []
  // owr-s2-f3c (F3b): the mockup half — a line the order read says has no mockup (false; absent says nothing).
  return facts.lines.filter((line) => sizesLaterOf(line) || waitsForMockup(line))
}

/**
 * Row 34 (P files.js:25-31): the waiting lines as Files › Waiting for files draws them — the Overview's name of the line and its small
 * picture — and as the tab's answer line counts them (the same rule as row 12: ONE list).
 */
export function askWaitLinesOf(order: Pick<Order, 'lines' | 'status' | 'progress'>, legs: readonly LegFacts[] | null | undefined, labels?: ReadonlyMap<string, string>): AskWaitLine[] {
  const life = lifeOfOrder(order, legs ?? null).life
  return waitingLinesOf({ lines: order.lines, life }).map((line) => {
    const full = order.lines.find((entry) => entry.id === line.id)!
    // owr-s2-waits2 (look L-8; P files.js:30 `lineLabel(it, i)`): THE line name, "Race suit 3" (lib/order-lines useLineLabels); a line
    // whose kind is not known keeps the Overview's name.
    return { id: line.id, label: labels?.get(line.id) ?? lineNameOf(full), picture: full.picture?.small?.url ?? null, sizesLater: sizesLaterOf(line), noMockup: noMockupOf(line) /* owr-s2-f3c */ }
  })
}

/** P's rows from the page's facts (rows 2-8, 11-13, 15-18; rows 1, 13's task and 14 come from today's rows: pOfBlocker). */
export function pWaitsOf(facts: WaitFacts, may: WaitMay): WaitingRow[] {
  const out: WaitingRow[] = []
  const add = (row: RowIn) => out.push(rowOf(row))
  // 2 — ONE row for the order's hold (Where it is now keeps its strips): "The order is on hold: {why}".
  if (facts.hold?.held) add({ p: 2, kind: 'HELD', id: 'order', on: 'US', since: facts.hold.since, words: facts.hold.why ? words('waits.row.held', { why: facts.hold.why }) : words('waits.row.heldBare'), door: go(may.production, 'production', 'holds'), mine: may.holdWork })
  // 3, 4 — the design, only where THIS reader reads its requests (else "no request" is not known).
  const design = facts.design?.reads ? facts.design.state : null
  const send: WaitingDoor = may.sendDesign ? { kind: 'act', act: 'sendDesign' } : NONE
  if (design === 'HELP') add({ p: 3, kind: 'DESIGN_HELP', id: 'design', on: 'US', since: null, words: words('waits.row.designHelp'), door: send, mine: may.sendDesign })
  if (design === 'CHANGE') add({ p: 4, kind: 'DESIGN_CHANGE', id: 'design', on: 'US', since: null, words: words('waits.row.designChange'), door: send, mine: may.sendDesign })
  if (design === 'BEFORE') add({ p: 4, kind: 'DESIGN_BEFORE', id: 'design', on: 'US', since: null, words: words('waits.row.designBefore'), door: send, mine: may.sendDesign })
  if (design === 'BACK') add({ p: 4, kind: 'DESIGN_BACK', id: 'design', on: 'US', since: null, words: words('waits.row.designBack'), door: send, mine: may.sendDesign })
  // 5 — each open floor ask: the designer's has "Done — tell the worker…" (production.calls.answer); a team leader's none.
  for (const ask of facts.floorAsks ?? []) {
    const designer = ask.to === 'DESIGNER'
    // No designer is on the order, so none sees it: who may put one on it does that first, with one press.
    const give = ask.noDesigner?.giveTo[0]
    const nested: WaitingWordsNested = { to: { ns: 'flow', key: `owr.floorAsk.to.${ask.to}` }, what: { ns: 'flow', key: `owr.floorAsk.what.${ask.typeCode}` } }
    add({ p: 5, kind: 'FLOOR_ASK', id: ask.callId, on: 'US', since: ask.since, words: ask.basketCode ? words('waits.row.floor', { basket: ask.basketCode }, nested) : words('waits.row.floorBare', undefined, nested), door: give ? { kind: 'giveDesigner', person: give } : designer && may.answerFloor ? { kind: 'floorDone', callId: ask.callId } : NONE, mine: give !== undefined || (designer && may.answerFloor), icon: designer ? 'pencil' : 'usercheck' /* P core.js:390 ASK_TO */ })
  }
  // owr-s2-waits2 (look L-7; P rec.js:507): "A line has no factory price yet" · Open Lines — once, while a goods line of a confirmed order
  // waits for its price (the order read's `priceToFollow`, ov4c), never once withdrawn; said only to who reads prices, the
  // price setter's turn (P `turn` otto). P adds it right after the floor's asks: it shares their number (5) and, with no start, follows them.
  if ((may.prices || may.hearsWaits) && facts.life && !NO_PRICE_LIVES.has(facts.life) && (facts.lines ?? []).some((line) => line.priceToFollow === true && line.kind !== 'FEE' && !line.closedShort)) {
    add({ p: 5, kind: 'NO_PRICE', id: 'price', on: 'US', since: null, words: words(may.prices ? 'waits.row.noPrice' : 'waits.row.priceTold'), door: go(true, 'lines', null), mine: !!may.setPrice })
  }
  // 6 — the office's file asks (a priced one the reader has no words for is counted on Files, never a row) and the customer's own.
  for (const ask of facts.fileAsks ?? []) {
    if (ask.words === null) continue
    if (ask.status === 'ARRIVED') add({ p: 6, kind: 'FILE_ARRIVED', id: ask.id, on: 'US', since: ask.askedAt, words: words('waits.row.fileArrived', { what: ask.words }), door: go(true, 'files', 'asks'), mine: ask.may.decide })
    else add({ p: 6, kind: 'FILE_ASKED', id: ask.id, on: 'US', since: ask.askedAt, words: words('waits.row.fileUploads', { who: ask.who.label, what: ask.words }), door: go(true, 'files', 'asks'), mine: ask.forMe || ask.may.answer })
  }
  for (const ask of facts.fromCustomer ?? []) if (ask.state === 'OPEN') add({ p: 6, kind: 'CUSTOMER_ASKS_FILE', id: ask.id, on: 'US', since: ask.askedAt, words: words('waits.row.fileAsked', { what: ask.what }), door: go(true, 'files', 'asks'), mine: false })
  // 7 — each open "I paid" notice ("I paid" is a notice, never a payment): Open Money.
  for (const notice of facts.notices ?? []) if (notice.state === 'OPEN') add({ p: 7, kind: 'PAID_NOTICE', id: notice.id, on: 'US', since: notice.at, words: words('waits.row.paid'), door: go(may.money, 'money', 'payment-notices'), mine: may.recordPayment })
  // 8 — each open complaint and return (the portal's own rule of "open"): Open Shipments (never the designer: no Shipments tab).
  for (const complaint of facts.complaints ?? []) if (complaint.status !== 'CLOSED') add({ p: 8, kind: 'COMPLAINT', id: complaint.id, on: 'US', since: complaint.receivedAt, words: complaint.text ? words('waits.row.complaint', { text: complaint.text }) : words('waits.row.complaintBare'), door: go(may.shipments, 'shipments', 'after-sales'), mine: may.manage })
  for (const returned of facts.returns ?? []) if (isOpenReturn(returned.status as ReturnStatus)) add({ p: 8, kind: 'RETURN', id: returned.id, on: 'US', since: returned.requestedAt, words: returned.text ? words('waits.row.return', { text: returned.text }) : words('waits.row.returnBare'), door: go(may.shipments, 'shipments', 'after-sales'), mine: may.manage })
  // 11 — a leg at our warehouse whose label the customer has not sent (an older read without `label`: no row).
  for (const leg of facts.legs ?? []) if (leg.state === 'AT_OUR_WAREHOUSE' && leg.label === false) add({ p: 11, kind: 'LABEL', id: leg.shipmentId, on: 'BRAND', since: null, words: words('waits.row.label'), door: NONE, mine: false })
  // 12 — the lines that still wait for a file (ONE row, counted): Open Files.
  const waiting = waitingLinesOf(facts)
  if (waiting.length > 0) add({ p: 12, kind: 'LINES_WAIT', id: 'lines', on: 'BRAND', since: null, words: words('waits.row.linesWait', { count: waiting.length }), door: go(true, 'files', 'asks'), mine: false })
  // 13 — our file the customer checks (its own ask, answered by us).
  for (const ask of facts.fromCustomer ?? []) if (ask.state === 'ARRIVED') add({ p: 13, kind: 'CUSTOMER_CHECKS_FILE', id: ask.id, on: 'BRAND', since: ask.askedAt, words: words('waits.row.fileChecks', { what: ask.what }), door: go(true, 'files', 'asks'), mine: false })
  // 15 — confirmed and never printed (absent: not read — no row).
  const stops = facts.print?.stops ?? 0
  if (facts.status === 'CONFIRMED' && facts.printedAt === null) add({ p: 15, kind: 'NOT_PRINTED', id: 'print', on: 'US', since: null, words: stops > 0 ? words('waits.row.printStops', { count: stops }) : words('waits.row.notPrinted'), door: may.print ? { kind: 'act', act: 'printStart' } : NONE, mine: may.print && facts.print?.next !== false, todo: true })
  // 16 — each basket the floor lost a page of: Print again… (the order's window; its "Lost" reason comes from the card).
  for (const lost of facts.lostPages ?? []) add({ p: 16, kind: 'PAGE_LOST', id: lost.bundleId, on: 'US', since: null, words: words('waits.row.pageLost', { basket: lost.basket }), door: may.printAgain ? { kind: 'act', act: 'printAgain' } : NONE, mine: may.printAgain, todo: true })
  // 17 — ready, with pieces ready on no shipment: Ship… for who may ship, else Open Shipments.
  if (facts.status === 'READY' && (facts.readyNow ?? 0) > 0) add({ p: 17, kind: 'CHOOSE_SHIP', id: 'ship', on: 'US', since: null, words: words('waits.row.chooseShip'), door: may.ship ? { kind: 'act', act: 'ship' } : go(may.shipments, 'shipments', 'shipments'), mine: may.ship, todo: true })
  // 18 — each shipment of the order still a draft or packed: pack it · send it · on hold (its why). Open… its row on Shipments.
  for (const shipment of facts.shipments ?? []) {
    if (shipment.status !== 'DRAFT' && shipment.status !== 'PACKED') continue
    const hold = (shipment.holds ?? [])[0] ?? null
    const said = hold
      ? hold.words
        ? words('waits.row.shipHeld', { number: shipment.number, why: hold.words })
        : words('waits.row.shipHeldBare', { number: shipment.number })
      : words(shipment.status === 'PACKED' ? 'waits.row.shipPacked' : 'waits.row.shipDraft', { number: shipment.number })
    add({ p: 18, kind: 'SHIPMENT', id: shipment.id, on: 'US', since: hold?.placedAt ?? (shipment.status === 'PACKED' ? (shipment.packedAt ?? null) : null), words: said, door: may.shipments ? { kind: 'shipment', shipmentId: shipment.id } : NONE, mine: !hold && may.ship, todo: true, ...(hold ? { icon: 'pause' as const } : {}) })
  }
  return out
}

/**
 * Today's rows that ARE P's rows: the customer's ask (1: P's words, "… to cancel the order" for a cancel), the upload the portal asks of
 * the customer (13: "The customer sends a file", Open Files) and the payment steps (14: Open Money — Record a payment stays in Money).
 * Every other row stays as it was and is drawn after P's rows of its group (no function lost).
 */
export function pOfBlocker(row: WaitingRow, may: WaitMay, request: { readonly kind: string } | null, asked: string | null = null): WaitingRow {
  // The ask as the page read it says what it asks (its kind, each size old → new: changes/model askWordsOf); not read: the API's words.
  if (row.kind === 'BRAND_REQUEST' && row.sub === 'REQUEST' && row.door.kind === 'answer') return { ...row, p: 1, icon: 'swap', words: request ? { kind: 'phrase', phrase: { key: request.kind === 'CANCEL' ? 'waits.row.cancel' : 'waits.row.ask' }, requestKind: request.kind } : row.words }
  if (row.kind === 'PARTNER_TASK' && row.task?.kind === 'UPLOAD_DOCUMENT') return { ...row, p: 13, icon: 'file', words: words('waits.row.fileSends'), door: go(true, 'files', 'asks') }
  if (row.kind === 'DEPOSIT' || row.kind === 'REST') return { ...row, p: 14, icon: 'bank', door: go(may.money, 'money', 'payments') }
  // F3b: rows 9 and 10 — the APPROVAL blocker of an ARTWORK / PROOF ask ("The design waits for the customer’s approval") and of the
  // REVISED_ORDER ask ("The changed order waits for the customer to accept it"): production-read says P's words (blockerWordsOf, landed);
  // owr-s2-waits (look L-5): they take P's place here — first of Waiting on {customer} — with the API's words, no door (P: none for the
  // office). `asked`: the kind of the approval the blocker names (the page's read of what we asked, partners.approvals.view); not read:
  // the row stays where it was (after P's rows), with the API's words.
  if (row.kind === 'APPROVAL' && row.ref?.type === 'ApprovalRequest' && asked !== null) {
    if (asked === 'ARTWORK' || asked === 'PROOF') return { ...row, p: 9, icon: 'image' }
    if (asked === 'REVISED_ORDER') return { ...row, p: 10, icon: 'swap' }
  }
  return row
}

/** P's order inside a group: P's rows by their number (each number's rows as listed: oldest first), then every other row oldest first. */
export const byP = (a: Pick<WaitingRow, 'p'>, b: Pick<WaitingRow, 'p'>): number => (a.p ?? 99) - (b.p ?? 99)
