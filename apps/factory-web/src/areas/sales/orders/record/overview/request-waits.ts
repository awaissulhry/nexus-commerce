/**
 * owr-s1-f4d (F4 row 8; P = prototype rec.js:499-525 waitingOf for a draft / sent order) — P's rows of "Asks & changes" on a Draft / Sent
 * order, pure, beside the confirmed order's rows (./waits.ts): in P's order and groups, in S2's row words (`orders` waits.row.*), each with
 * ONE door drawn only when the page has it, and "your turn" only with a door this reader may use. A fact the page did not read makes no
 * row. Left out (named): the customer's change asks (a request has none).
 * owr-s1-r5-3 (no-stops row 5; P rec.js:505-506, :510): the design rows — a Draft / Sent order has its design state now (its own ARTWORK
 * requests, r5-1; HELP while its customer's Factory designer is on it): help · a change asked → "Send the design for approval" (who may
 * send it: maySendDesign); waits for the customer → their row, with "Decide for <customer>…" for who may record their yes (as the
 * confirmed order's row 9: the shared CustomerOverride part).
 *
 *   #  group  P's words                                                        fact                                   door
 *   1  us     The order waits for your confirmation  (SENT only, as P)        the band's Confirm (today's)            Confirm the order…
 *   2  us     The customer is on hold: look at the hold before you confirm    the band's customerOnHold               Open the hold (Terms)
 *   3  us     A line has no product yet: read the text and pick it            textOrderOf (F4c)                       Open the sheet (F4b)
 *   6  us     The designer helps with the graphics  (owr-s1-r5-3)             design HELP (read)                      Send the design for approval
 *   7  us     The customer asks a change of the design  (owr-s1-r5-3)         design CHANGE                           Send the design for approval
 *   4  us     A line has no factory price yet  (SENT only)                    draftPriceToSetOf (a price reader)      Open Lines
 *   8  them   The design waits for the customer’s approval  (owr-s1-r5-3)     design WAITS (its open request)         Decide for {customer}…
 *   5  them   {n} line(s) still wait(s) for a mockup or the sizes             draftLineWaitsOf                        Open Files
 */

import type { DesignState } from '../band/model'

export type RequestWaitDoor = 'confirm' | 'hold' | 'sheet' | 'lines' | 'files' | 'sendDesign' | 'decide'

export interface RequestWaitRow {
  readonly p: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8
  readonly kind: 'CONFIRM' | 'CUSTOMER_HOLD' | 'NO_PRODUCT' | 'NO_PRICE' | 'LINES_WAIT' | 'DESIGN_HELP' | 'DESIGN_CHANGE' | 'DESIGN_BEFORE' | 'DESIGN_WAITS'
  readonly on: 'US' | 'BRAND'
  /** The row's words: the draft page's own (`flow`) for row 1, S2's `orders` waits.row.* for the rest. */
  readonly words: { readonly ns: 'flow' | 'orders'; readonly key: string; readonly params?: Readonly<Record<string, number>> }
  readonly door: RequestWaitDoor | null
  /** This reader's turn (P `turn`): only with a door. */
  readonly mine: boolean
}

export interface RequestWaitFacts {
  /** The request's status (DRAFT, SENT …): rows only on a Draft or a Sent order. */
  readonly status: string
  /** The band offers Confirm the order… (today's row). */
  readonly confirm: boolean
  readonly customerOnHold: boolean
  /** A text order with a line still without a product (textOrderOf). */
  readonly textOrder: boolean
  /** A line that names a product has no price yet (draftPriceToSetOf: a price reader only). */
  readonly priceToSet: boolean
  /** How many lines still wait for a mockup or the sizes (draftLineWaitsOf). */
  readonly waitingLines: number
  /**
   * owr-s1-r5-3: the design's state as THIS reader reads it (`reads`: the request's ARTWORK requests are read for them; else not known: no
   * row), and the open request a design WAITS on (the "Decide for <customer>…" door's); absent: not read.
   */
  readonly design?: { readonly state: DesignState | null; readonly reads: boolean; readonly waitingId: string | null } | null
}

export interface RequestWaitMay {
  /** The reader may write the order (orders.manage: Sam, Otto). */
  readonly write: boolean
  /** The doors the page has: the customer's Terms, the sheet's address, the Files tab (the Lines tab is everyone's). */
  readonly doors: { readonly hold: boolean; readonly sheet: boolean; readonly files: boolean }
  /** owr-s1-r5-3: Send the design for approval (maySendDesign, with a page that sends it); absent: no. */
  readonly sendDesign?: boolean
  /** owr-s1-r5-3: Decide for <customer>… (production.brand.override, the confirmed order's decideForCustomer); absent: no. */
  readonly decide?: boolean
}

/** P's rows of a Draft / Sent order, in P's order (on us first, then on the customer). */
export function requestWaitsOf(facts: RequestWaitFacts, may: RequestWaitMay): RequestWaitRow[] {
  if (facts.status !== 'DRAFT' && facts.status !== 'SENT') return []
  const out: RequestWaitRow[] = []
  // owr-s1-fx18 (S1's last walk; P rec.js:501 `if (o.life === 'sent')`): a draft is not waiting for us — the band's Confirm stays.
  if (facts.confirm && facts.status === 'SENT') out.push({ p: 1, kind: 'CONFIRM', on: 'US', words: { ns: 'flow', key: 'lm.draft.waitsConfirm' }, door: 'confirm', mine: true })
  if (facts.customerOnHold) out.push({ p: 2, kind: 'CUSTOMER_HOLD', on: 'US', words: { ns: 'orders', key: 'waits.row.customerHold' }, door: may.doors.hold ? 'hold' : null, mine: false })
  if (facts.textOrder) out.push({ p: 3, kind: 'NO_PRODUCT', on: 'US', words: { ns: 'orders', key: 'waits.row.noProduct' }, door: may.doors.sheet ? 'sheet' : null, mine: may.write && may.doors.sheet })
  // owr-s1-r5-3 (P rec.js:505-506): the design with the designer, or a change asked — "Send the design for approval" for who may send it.
  const design = facts.design?.reads ? facts.design.state : null
  const send = may.sendDesign === true
  if (design === 'HELP') out.push({ p: 6, kind: 'DESIGN_HELP', on: 'US', words: { ns: 'orders', key: 'waits.row.designHelp' }, door: send ? 'sendDesign' : null, mine: send })
  if (design === 'CHANGE') out.push({ p: 7, kind: 'DESIGN_CHANGE', on: 'US', words: { ns: 'orders', key: 'waits.row.designChange' }, door: send ? 'sendDesign' : null, mine: send })
  if (design === 'BEFORE') out.push({ p: 7, kind: 'DESIGN_BEFORE', on: 'US', words: { ns: 'orders', key: 'waits.row.designBefore' }, door: send ? 'sendDesign' : null, mine: send })
  if (facts.status === 'SENT' && facts.priceToSet) out.push({ p: 4, kind: 'NO_PRICE', on: 'US', words: { ns: 'orders', key: 'waits.row.noPrice' }, door: 'lines', mine: may.write })
  // owr-s1-r5-3 (P rec.js:510): the design waits for the customer — theirs; who may record their yes gets "Decide for <customer>…".
  if (design === 'WAITS') out.push({ p: 8, kind: 'DESIGN_WAITS', on: 'BRAND', words: { ns: 'orders', key: 'waits.row.designWaits' }, door: may.decide === true && facts.design?.waitingId ? 'decide' : null, mine: false })
  if (facts.waitingLines > 0) out.push({ p: 5, kind: 'LINES_WAIT', on: 'BRAND', words: { ns: 'orders', key: 'waits.row.linesWait', params: { count: facts.waitingLines } }, door: may.doors.files ? 'files' : null, mine: false })
  return out
}

/** ONE number: the card's count = the hero's Open points = the Changes tab's count — P's rows and the details still open. */
export const draftAsksCountOf = (rows: readonly RequestWaitRow[], stillOpen: number): number => rows.length + stillOpen

/** The rows that are this reader's turn (the card's "n wait for you"). */
export const draftAsksYoursOf = (rows: readonly RequestWaitRow[]): number => rows.filter((row) => row.mine && row.door !== null).length
