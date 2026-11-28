import { createElement, Fragment } from 'react' // owb-po-lm3: the tab's dot and tinted count
import { ArrowLeftRight, Plus } from 'lucide-react' // owb-po-lm5: the primary's icon · owb-po-lm2d: New order's plus
import type { MenuItemDef, TabItem } from '@nexus/ui/components'
import type { PortalBand, PortalBandAction, PortalBandChips, PortalBandPicture } from '../../shell/frame'
import type { ProductionHealth, ProductionOrder } from '../production/api'
import { healthInputOf } from '../production/model'
import type { OrderRecord } from './api'
import { customerStatusTone, lifeOfStatus } from '../../../lib/order-cells/model' // pp-w1 (L4); owb-po5.1: the nine life words
import { openDeposits, recordHref, shownLinesOf, type RecordTab } from './model'
// B-TH-275: the order named by the customer's own number (plan §0.5).
import { orderNameOf } from './model'
import type { OrderWords } from './words'

/**
 * The frame's band of each Orders & tracking page (design portal.customer.orders h, rec "Order"): one builder per page, used
 * by the live page and its design cases alike. At most two actions, the primary last; the ⋯ items (the frame ends them with
 * "Ask a question"). pp-w1 (w1.3, D6 a): the order's tabs sit in the body under the band, as the office's (`orderTabsOf`).
 */

// B-W2b-194: `newOrder` = the New order page's address for a person who may order (else null: no button).
// pg-w2 (Z8): ONE export — "Download (Excel)" of the group shown, written by the server; Export this view (CSV) and Print left.
export function listBandOf(input: { words: OrderWords; asOf: string | null; newOrder?: string | null; /* B-TH-246 */ onDownloadAll?: (() => void) | null; downloading?: boolean }): PortalBand {
  const { t } = input.words
  return {
    // owb-po-lm2 (look match, prototype `portalApp`): the band says "Orders" and its ONE "New order" — no "Updated" pill (the sheet's foot
    // says Live · last change).
    title: t('list.bandTitle'),
    // B-W2b-194: the band's primary "New order" (a buyer's).
    // owb-po-lm2d (prototype `portalApp`): "+ New order" — its plus icon; owb-po-lm6b: the design's big button (DS `lg`), in the band on a
    // phone too (the design's phone band, no floating bar).
    actions: input.newOrder ? [{ id: 'new-order', label: t('band.newOrder'), variant: 'primary', size: 'lg', phone: 'band', href: input.newOrder, icon: createElement(Plus, { size: 16, 'aria-hidden': true }) }] : [],
    more: [
      // B-TH-246 (SHEET-G10, Owner decision 13): the group's rows with the portal columns, written by the server in the customer's scope.
      ...(input.onDownloadAll ? [{ id: 'download-all', label: input.downloading ? t('band.downloading') : t('band.downloadAll'), description: t('band.downloadAllHint'), disabled: !!input.downloading, onSelect: () => input.onDownloadAll?.() }] : []),
    ],
    keys: [
      { keys: ['/'], words: t('keys.search') },
      { keys: ['↵'], words: t('keys.open') },
      { keys: ['j', 'k'], words: t('keys.rows') },
    ],
  }
}

export interface OrderBandFacts {
  /**
   * pp-w1 (w1.2; O1-B1, O1-B7): the ONE "Ask for a change…" — the Ask dialog (change, cancel and the production asks the customer's
   * limits open) — and why it cannot open (words: a preview, no right to ask, offline; null: it opens).
   */
  ask: { held: string | null }
  /** "Ask to cancel" cannot open: the reason in words. */
  cancelHeld: string | null
  /** A revised version waits for the person's re-confirmation (its number); null: none. */
  reconfirm: { revision: number; held: string | null } | null
  /** The order confirmation PDF can open in a new tab. */
  confirmation: boolean
  /** An open deposit may be paid here (null: no such deposit). */
  pay: { held: string | null } | null
  /** F-PR-24: "Report a problem" (the order in production, a person who writes to us): why it waits, or null; absent: not offered. */
  problem?: { held: string | null } | null
  /** pp-w1 (w1.2): the order's production read for the health and urgency chips (`bandProductionOf`); null / absent: no chip. */
  production?: BandProduction | null
}

/** pp-w1 (w1.2): the only part of the order's production read the band draws (its two chips). */
export type BandProduction = Pick<ProductionOrder, 'health' | 'urgency'>

/**
 * PW-O02 (part 1): the production read reaches the band only for a person who sees production (portal.production.view; Designer and
 * Finance do not) — and only its health and urgency; without the right the band holds no chip. The band never holds an amount.
 */
export function bandProductionOf(read: BandProduction | null | undefined, seesProduction: boolean): BandProduction | null {
  return seesProduction && read ? { health: read.health, urgency: read.urgency } : null
}

/** pp-w1 (w1.2): the health chip only when it matters, as the office band's — Late or At risk (a person's raise), never On track or No date. */
export function bandHealthOf(health: ProductionHealth | null): NonNullable<PortalBandChips['health']> | null {
  const input = healthInputOf(health)
  if (input.computed !== 'LATE' && input.computed !== 'AT_RISK' && !input.raised) return null
  return { computed: input.computed ?? null, raised: input.raised ? { reason: input.raised.reason } : null }
}

/**
 * pp-w1 (w1.2) + owb-po-lm3 (LOOK MATCH, design `orderBand('portal')`: the status chip + Late (+ Remake)) — the band's ONE extra chip:
 * Late. No "At risk", no "Urgent", no "Made from" (the prototype draws none of them; lead decision: the prototype decides). A
 * delivered or cancelled order is never late (pp-fx4, W-20).
 */
export function bandChipsOf(facts: Pick<OrderBandFacts, 'production'>, status: OrderRecord['order']['status'] | null = null): PortalBandChips | null {
  const done = status === 'DELIVERED' || status === 'CANCELLED'
  const health = done ? null : bandHealthOf(facts.production?.health ?? null)
  return health && health.computed === 'LATE' ? { health: { computed: 'LATE', raised: null } } : null
}

/**
 * pp-w1 (w1.3; D2 a, D6 a, P0-B15): the order's tab strip, drawn in the BODY under the band (the office's place; the return, repair,
 * supplier and job pages keep theirs in the band for now) — Overview ("to confirm" while a revised version waits) · Lines · Shipments
 * · Files, each with its count (0 too; null while unknown: no pill, never a made-up 0).
 */
export function orderTabsOf(input: {
  words: OrderWords
  record: OrderRecord
  prefix: string
  toConfirm: boolean
  files: number | null
  /** owb-po5.2: the price grain (Money's tab). */
  money?: boolean
  /** owb-po-lm3: the order is late (the Overview's red dot). */
  late?: boolean
}): TabItem[] {
  const { t } = input.words
  const href = (tab: RecordTab) => recordHref(input.prefix, input.record.order.id, tab)
  // owb-po-lm3 (LOOK MATCH, design `recTabs()` / `orderTabsOf('portal')`): the DS tab row as it is; a tab that needs you tints its count,
  // a tab with no count gets a small dot (Overview: the factory changed your order — yellow; late — red); a zero is no count.
  const due = input.money ? openDeposits(input.record.deposits).length : 0
  const overviewMark = input.toConfirm ? dot('yellow', t('tabs.toConfirmTip')) : input.record.order.design === 'WAITING_YOU' ? dot('pink', t('tabs.designTip')) : input.late ? dot('red', t('tabs.lateTip')) : null
  return [
    { id: 'overview', label: overviewMark ? createElement(Fragment, null, t('tabs.overview'), overviewMark) : t('tabs.overview'), href: href('overview') },
    { id: 'lines', label: t('tabs.lines'), count: shownLinesOf(input.record.lines).length || null, href: href('lines') }, // w1.4: a charge line is not counted
    // owb-po5.2: Money for a person who sees prices only (the customer's Designer has no tab); an open payment tints its count.
    ...(input.money ? [{ id: 'money', label: due > 0 ? createElement(Fragment, null, t('tabs.money'), tinted(due, 'yellow', t('tabs.payOpenTip'))) : t('tabs.money'), href: href('money') }] : []),
    { id: 'shipments', label: t('tabs.shipments'), count: input.record.shipments.shown || null, href: href('shipments') },
    { id: 'files', label: t('tabs.files'), count: input.files || null, href: href('files') },
  ]
}

/** A tab's small dot ("it needs you"), its words for a screen reader and the pointer. */
const dot = (tone: 'yellow' | 'red' | 'pink', words: string) => createElement('i', { className: `fw-ptab-dot t-${tone}`, role: 'img', 'aria-label': words, title: words })
/** A tab's count tinted because it needs you. */
const tinted = (count: number, tone: 'yellow', words: string) => createElement('span', { className: `fw-ptab-n t-${tone}`, title: words }, count)

export function orderBandOf(input: {
  words: OrderWords
  record: OrderRecord
  prefix: string
  facts: OrderBandFacts
  /** pp-w1 (w1.2): "Ask for a change…" opens the Ask dialog at its first step. */
  onAsk?: () => void
  onCancel?: () => void
  onReconfirm?: () => void
  onConfirmation?: () => void
  onPay?: () => void
  onProblem?: () => void // F-PR-24
  /** owb-po5.1: the picture button (null: none); its `onOpen` null = a plain picture. */
  picture?: Omit<PortalBandPicture, 'recordId' | 'number'> | null
}): PortalBand {
  const { t, locale } = input.words
  const { record, facts } = input
  const order = record.order
  // pp-w1 (w1.2; O1-B1, O1-B2): ONE "Ask for a change…" — the Ask dialog at its first step (the line ⋯ opens the same dialog at its
  // line). owb-po5.1 (settle 2: Confirmed…Ready "Ask for a change…"): only while pieces are still at the factory — none once it all
  // left (shipped, delivered) or when cancelled. The ⋯ keeps the real acts; the promise's history is the tracker's own popover.
  const open = order.status !== 'CANCELLED' && order.status !== 'DELIVERED' && order.status !== 'SHIPPED'
  // owb-po-lm5 (design `orderBand('portal')`): the swap icon before "Ask for a change…"; owb-po-lm6b: big (DS `lg`) and in the band on a
  // phone (the design's phone band).
  const actions: PortalBandAction[] = open ? [{ id: 'ask', label: t('band.change'), variant: 'primary', size: 'lg', phone: 'band', icon: createElement(ArrowLeftRight, { size: 16, 'aria-hidden': true }), heldReason: facts.ask.held, onClick: () => input.onAsk?.() }] : []
  const more: MenuItemDef[] = [
    ...(facts.reconfirm ? [{ id: 'reconfirm', label: t('band.reconfirm', { version: facts.reconfirm.revision }), disabled: facts.reconfirm.held !== null, description: facts.reconfirm.held ?? undefined, onSelect: () => input.onReconfirm?.() }] : []),
    ...(open ? [{ id: 'cancel', label: t('band.cancel'), disabled: facts.cancelHeld !== null, description: facts.cancelHeld ?? undefined, onSelect: () => input.onCancel?.() }] : []),
    ...(facts.pay ? [{ id: 'pay', label: t('band.pay'), disabled: facts.pay.held !== null, description: facts.pay.held ?? undefined, onSelect: () => input.onPay?.() }] : []),
    ...(facts.confirmation ? [{ id: 'confirmation', label: t('band.confirmation'), onSelect: () => input.onConfirmation?.() }] : []),
    // F-PR-24: one message in this order's thread; we answer there.
    ...(facts.problem ? [{ id: 'problem', label: t('reported.report'), disabled: facts.problem.held !== null, description: facts.problem.held ?? undefined, onSelect: () => input.onProblem?.() }] : []),
  ]
  const chips = bandChipsOf(facts, order.status)
  // ---- B-TH-275 (P-CUS-ORD.band; plan §0.5, B-TH-303): "Your order 12" — the customer's own number, never the office's SO- series;
  // their PO first in the band's references. The conversation docks beside the body (no Messages tab, no Ask modal).
  const name = orderNameOf(order, locale, t)
  // owb-po5.1 (settle 3): "Your order 12 · <subject>" — the customer's own number, never an office series; the subject when the read
  // names one (the request it was made from).
  const title = order.subject ? `${name} · ${order.subject}` : name
  const life = lifeOfStatus(order.status, { shipped: record.pieces.shipped, total: record.pieces.ordered })
  return {
    title,
    back: { href: `${input.prefix}/orders`, label: t('band.back') }, // owb-po-lm3: "‹ Orders" (the design's word)
    refs: order.customerRef ? { theirs: order.customerRef, ours: null } : null,
    // owb-po5.1: the shared StateChip with `{ life, note }` (the nine words: the orders sheet's and the office's chip).
    status: { label: order.words[locale], tone: customerStatusTone(order.status), life: life.life, note: life.note },
    ...(input.picture ? { picture: { recordId: order.id, number: name, onOpen: input.picture.onOpen, count: shownLinesOf(record.lines).length } } : {}), // owb-po-lm6: "+N" = its other lines' pictures
    actions,
    more,
    ask: { type: 'SalesOrder', id: order.id, label: name },
    // owb-po6.4: no docked conversation on the order page — the band's Chat opens the panel at this order's chat.
    chat: { type: 'SalesOrder', id: order.id, label: name },
    // ---- end B-TH-275
    ...(chips ? { chips } : {}),
    // pp-w1 (w1.2; O1-B9): + ⌘↵ (send the message, in the Chat panel), in the shell's ONE keys window. owb-f1d: no ⌘J — it showed or
    // hid the docked conversation, and the order page docks none (the band's Chat opens the panel).
    keys: [
      { keys: ['j', 'k'], words: t('keys.orders') },
      { keys: ['←', '→'], words: t('keys.tabs') },
      { keys: ['⌘', '↵'], words: t('keys.send') },
      { keys: ['Esc'], words: t('keys.close') },
    ],
  }
}
