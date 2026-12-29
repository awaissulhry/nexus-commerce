import { createElement, Fragment, type ReactNode } from 'react' // owb-po-lm3: the tab's dot and tinted count
import { ArrowLeftRight, Plus, RefreshCw, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { MenuItemDef, TabItem } from '@nexus/ui/components'
import type { PortalBand, PortalBandAction, PortalBandChips, PortalBandPicture } from '../../shell/frame'
import type { ProductionHealth, ProductionOrder } from '../production/api'
import { healthInputOf } from '../production/model'
import { shares, type ProductionShareLevel } from '@nexus/factory-domain/production-brand/levels'
import { isLate } from '@nexus/factory-domain/sales/portal-orders/sheet-rows'
import type { OrderRecord } from './api'
import { customerStatusTone, lifeOfStatus } from '../../../lib/order-cells/model' // pp-w1 (L4); owb-po5.1: the nine life words
import { countedLinesOf, depositsDueNow, recordHref, shownLinesOf, type RecordTab } from './model'
// B-TH-275: the order named by the customer's own number (plan §0.5).
import { orderNameOf, orderTitleOf } from './model'
import type { OrderWords } from './words'

/**
 * The frame's band of each Orders & tracking page (design portal.customer.orders h, rec "Order"): one builder per page, used
 * by the live page and its design cases alike. At most two actions, the primary last; the ⋯ items (the frame ends them with
 * "Ask a question"). pp-w1 (w1.3, D6 a): the order's tabs sit in the body under the band, as the office's (`orderTabsOf`).
 */

// B-W2b-194: `newOrder` = the New order page's address for a person who may order (else null: no button).
// owr-s2-15 (look round 2, S2-3; prototype portalApp: "Orders" + "+ New order" and nothing else): no ⋯ — the file of the orders is the
// sheet toolbar's Export and the bulk band's Export (both views), never a second door in the band.
export function listBandOf(input: { words: OrderWords; asOf: string | null; newOrder?: string | null }): PortalBand {
  const { t } = input.words
  return {
    // owb-po-lm2 (look match, prototype `portalApp`): the band says "Orders" and its ONE "New order" — no "Updated" pill (the sheet's foot
    // says Live · last change).
    title: t('list.bandTitle'),
    // B-W2b-194: the band's primary "New order" (a buyer's).
    // owb-po-lm2d (prototype `portalApp`): "+ New order" — its plus icon; owb-po-lm6b: the design's big button (DS `lg`), in the band on a
    // phone too (the design's phone band, no floating bar).
    actions: input.newOrder ? [{ id: 'new-order', label: t('band.newOrder'), variant: 'primary', size: 'lg', phone: 'band', href: input.newOrder, icon: createElement(Plus, { size: 16, 'aria-hidden': true }) }] : [],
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
  /** pp-w1 (w1.2): the order's production read for the health and urgency chips (`bandProductionOf`); null / absent: no chip. */
  production?: BandProduction | null
  /** The day the promise is held against (YYYY-MM-DD); absent: only the production's own word says late. */
  today?: string
}

/** pp-w1 (w1.2): the only part of the order's production read the band draws: its two chips, and the board's word for its stage. */
export type BandProduction = Pick<ProductionOrder, 'health' | 'urgency'> & { readonly stage?: Readonly<Record<'it' | 'en', string>> | null }
type BandProductionRead = Pick<ProductionOrder, 'health' | 'urgency'> & { readonly level?: ProductionShareLevel; readonly stage?: { readonly words: Readonly<Record<'it' | 'en', string>> } | null }

/**
 * PW-O02 (part 1): the production read reaches the band only for a person who sees production (portal.production.view; Designer and
 * Finance do not) — and only its health and urgency; without the right the band holds no chip. The band never holds an amount.
 */
export function bandProductionOf(read: BandProductionRead | null | undefined, seesProduction: boolean): BandProduction | null {
  if (!seesProduction || !read) return null
  // As the list does: where the departments are shown they say it, else the board's word.
  const stage = read.stage && read.level && !shares(read.level, 'progress') ? read.stage.words : null
  return { health: read.health, urgency: read.urgency, ...(stage ? { stage } : {}) }
}

/** The board's word for an order in the work, as its row on the list says it; null: its own state says it. */
export const bandStageOf = (production: BandProduction | null | undefined, status: OrderRecord['order']['status'], locale: 'it' | 'en'): string | null =>
  status === 'CONFIRMED' || status === 'IN_PRODUCTION' ? (production?.stage?.[locale] ?? null) : null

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
export function bandChipsOf(facts: Pick<OrderBandFacts, 'production' | 'today'>, status: OrderRecord['order']['status'] | null = null, promiseDate: string | null = null): PortalBandChips | null {
  return orderLate({ status, promiseDate }, facts.production?.health ?? null, facts.today) ? { health: { computed: 'LATE', raised: null } } : null
}

/**
 * Whether the order is late for its customer: as the production says it, where they may read that, and as the list and Home say it to everybody:
 * its promise passed and pieces are still to ship. A delivered or cancelled order never is.
 */
export function orderLate(order: { readonly status: OrderRecord['order']['status'] | null; readonly promiseDate: string | null }, health: ProductionHealth | null, today: string | undefined): boolean {
  if (order.status === 'DELIVERED' || order.status === 'CANCELLED') return false
  return bandHealthOf(health)?.computed === 'LATE' || (today !== undefined && isLate(order.status, order.promiseDate, today))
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
  // End check (walk T4): only a payment asked now tints the count (a deposit whose day is ahead is later).
  const due = input.money ? depositsDueNow(input.record.deposits, input.record.asOf).length : 0
  const overviewMark = input.toConfirm ? dot('yellow', t('tabs.toConfirmTip')) : input.record.order.design === 'WAITING_YOU' ? dot('pink', t('tabs.designTip')) : input.late ? dot('red', t('tabs.lateTip')) : null
  return [
    { id: 'overview', label: overviewMark ? createElement(Fragment, null, t('tabs.overview'), overviewMark) : t('tabs.overview'), href: href('overview') },
    { id: 'lines', label: t('tabs.lines'), count: countedLinesOf(input.record.lines).length || null, href: href('lines') }, // w1.4: a charge line is not counted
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

/**
 * owr-s2-36 step 4 (look round 6 C-P3; P/rec.js:79 `['confirmed', 'production', 'ready'].includes(o.life)`, :603 the All changes foot):
 * "Ask for a change…" only once the factory CONFIRMED the order — confirmed, in production, ready to ship — and, as owb-po5.1 settled,
 * while a partly shipped order still has pieces at the factory (the design has no partly shipped order). Never on a Sent order (the
 * customer's REQUESTED: the office's yes still waits — its window would say "The factory confirmed this order…", which is not so); none
 * once it all left, delivered or cancelled. What the design draws instead for a Sent order — "Take it back" — exists only for the
 * customer's own request (its own page, RequestOrderPage); an order the office typed has no take-back: the band holds no primary.
 */
const ASKS_CHANGE: ReadonlySet<OrderRecord['order']['status']> = new Set(['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'])
/** It left the factory: nothing is asked any more; what is wrong is told, and the same can be ordered again. */
const LEFT_STATUSES: ReadonlySet<OrderRecord['order']['status']> = new Set(['SHIPPED', 'DELIVERED'])
export const mayAskChangeOf = (status: OrderRecord['order']['status']): boolean => ASKS_CHANGE.has(status)

export function orderBandOf(input: {
  words: OrderWords
  record: OrderRecord
  prefix: string
  facts: OrderBandFacts
  /** "Ask…" opens the window with every ask; absent: this person may ask nothing (the chat is in the band). */
  onAsk?: () => void
  /** Once it left: what is wrong with it, and the same order again; each only for a person who may (absent: not drawn). */
  onWrong?: () => void
  onAgain?: () => void
  /** owb-po5.1: the picture button (null: none); its `onOpen` null = a plain picture. */
  picture?: Omit<PortalBandPicture, 'recordId' | 'number'> | null
  /** N14 (owner round 2026-12-17, Session 3; pictures 04–06): "⏳ N things wait for you" and "N wait on the factory", before Chat. */
  lead?: ReactNode
  /** N15: "Mark as not read" of an order with no message card (the card holds it otherwise: the design's band has no ⋯). */
  more?: readonly MenuItemDef[]
}): PortalBand {
  const { t, locale } = input.words
  const { record, facts } = input
  const order = record.order
  // The ONE button an order needs now, by its state: in work "Ask…" (every ask in one window), delivered "Order again", and "Something is
  // wrong" once it left. A Sent order the office typed has none: nothing is asked before the factory's yes (mayAskChangeOf). Everything
  // else an order can do is in ⋯, the same list as on its card and its row.
  const open = mayAskChangeOf(order.status)
  const left = LEFT_STATUSES.has(order.status)
  const icon = (Icon: LucideIcon) => createElement(Icon, { size: 16, 'aria-hidden': true })
  const actions: PortalBandAction[] = [
    ...(open && input.onAsk ? [{ id: 'ask', label: t('band.ask'), variant: 'primary' as const, size: 'lg' as const, phone: 'band' as const, icon: icon(ArrowLeftRight), heldReason: facts.ask.held, onClick: () => input.onAsk?.() }] : []),
    ...(left && input.onWrong ? [{ id: 'wrong', label: t('band.wrong'), size: 'lg' as const, phone: order.status === 'DELIVERED' && input.onAgain ? ('none' as const) : ('band' as const), icon: icon(TriangleAlert), heldReason: facts.ask.held, onClick: input.onWrong }] : []),
    ...(order.status === 'DELIVERED' && input.onAgain ? [{ id: 'again', label: t('band.again'), variant: 'primary' as const, size: 'lg' as const, phone: 'band' as const, icon: icon(RefreshCw), heldReason: facts.ask.held, onClick: input.onAgain }] : []),
  ]
  const chips = bandChipsOf(facts, order.status, order.promiseDate)
  // ---- B-TH-275 (P-CUS-ORD.band; plan §0.5, B-TH-303): "Your order 12" — the customer's own number, never the office's SO- series;
  // their PO first in the band's references. The conversation docks beside the body (no Messages tab, no Ask modal).
  const name = orderNameOf(order, locale, t)
  // owb-po5.1 (settle 3): "Your order 12 · <subject>" — the customer's own number, never an office series. owr-s2-36 step 2 (look
  // round 6 "No-subject"; P/rec.js:80 `portalNo(o) · (o.subject || 'New order')`): no subject → "Your order 12 · New order".
  const title = orderTitleOf(order, locale, t)
  const life = lifeOfStatus(order.status, { shipped: record.pieces.shipped, total: record.pieces.ordered })
  return {
    title,
    back: { href: `${input.prefix}/orders`, label: t('band.back') }, // owb-po-lm3: "‹ Orders" (the design's word)
    // owr-s2-28 step 8 (lead 04, shared-asks 20:04; P/rec.js orderBand('portal') `ref:` none on the design's band, P/ui.js:167): the band
    // says "Your order n · <subject> · <state>" and NO "Your ref. X" — their PO stays in Order facts › YOUR REFERENCE.
    refs: null,
    // owb-po5.1: the shared StateChip with `{ life, note }` (the nine words: the orders sheet's and the office's chip).
    status: { label: order.words[locale], tone: customerStatusTone(order.status), life: life.life, note: life.note, stage: bandStageOf(facts.production, order.status, locale) },
    ...(input.picture ? { picture: { recordId: order.id, number: name, onOpen: input.picture.onOpen, count: shownLinesOf(record.lines).length } } : {}), // owb-po-lm6: "+N" = its other lines' pictures
    actions,
    // One hand's width: the one button that is needed now, the chat and ⋯; the rest is in ⋯.
    onePhone: true,
    more: input.more ?? [],
    ...(input.lead ? { face: { lead: input.lead } } : {}),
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
