/**
 * Outbound › FBA (`/fulfillment/outbound/fba`, plan U9; the visual pass moved the address and the board to `fbaHome.ts` and
 * `fbaBoardModel.ts`) — the pure part of the plan's window: its tabs, Overview, SKUs, Shipments, the footer's buttons and their
 * held reasons in words, the confirms' words, the notices and the New draft picker. Framework-free: the tests import it
 * in Node.
 *
 * Honest by construction: a fulfilment centre, a shipment id, a time or a box count is shown only when the server sent
 * it; "—" otherwise. The plan's steps and words are the shared ones (`@nexus/shared/fba-send`, `matrix/fba/plansDrawer`).
 */
import { FBA_SEND_COPY, type FbaPlanView, type FbaSendDraft, type FbaSendLine, type FbaSendSku, type FbaShipmentView } from '@nexus/shared/fba-send'
import type { MediaChoice } from '@/design-system/lib/media-choice'
import type { Tone } from '@/design-system/primitives'
import { keepsKey } from '@/lib/command-key'

import {
  amazonWord, canPrintLabels, canShip, packedText, planName, shipmentTransportText, statusText, timelineItems, type TimelineItem,
} from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { crossLinkHref } from '../_lib/outboundLinks'
import { dayWords, whenWords, type WhenOptions } from '../../_lib/whenWords'
import { needsPermission } from '../../_lib/heldWords'
import { statusTone } from '../../_ui/statusTone'
import { outboundHref } from '../_lib/outboundRoutes'

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

/* ── the address ──────────────────────────────────────────────────────────────────────────────── */

/** The window's sections (board F09, lead R-V9: ONE scroll, no tab row). The ids stay the old `?tab=` values, so a saved
 *  address still lands: it scrolls to its section and opens it. */
export const PLAN_TABS = [
  { id: 'overview', label: 'Now' },
  { id: 'skus', label: 'Lines' },
  { id: 'shipments', label: 'Boxes' },
  { id: 'timeline', label: 'Activity' },
] as const
export type PlanTab = (typeof PLAN_TABS)[number]['id']
/** A section's element id in the window (the scroll target of `?tab=`). */
export const sectionId = (tab: PlanTab): string => `fba-plan-${tab}`

/* ── the page's words ─────────────────────────────────────────────────────────────────────────── */

export const PAGE_COPY = {
  title: FBA_SEND_COPY.pageTitle,
  subtitle: 'Drafts and shipments to Amazon FBA, for every product.',
  notHere: 'This shipment is not there any more.',
} as const

/** R-4: Amazon FBA lives in three places (board O25, the info banner above the tabs). */
export const R4 = {
  title: 'Amazon FBA lives in three places',
  text: 'Here you send stock to Amazon. Stock shows what is at Amazon; Replenishment says what to send next.',
  stock: { label: 'FBA stock', href: crossLinkHref('stockFba') },
  restock: { label: 'FBA restock', href: crossLinkHref('replenishFba') },
} as const

/** "FNSKU labels": the labels page, with the plan's SKUs when it is opened from a plan. */
export function fnskuHref(planId?: string | null): string {
  return outboundHref('fnskuLabels', { plan: planId ?? undefined })
}

/** The page's permission (`/api/fba/inbound` → `inbound.manage`): the reason a change button is held without it. */
export const NO_PERMISSION = needsPermission('Manage FBA inbound', 'change FBA shipments')

/* ── the list ─────────────────────────────────────────────────────────────────────────────────── */

/** The status word: the shared one, except HELD — the writes switch is off, or Amazon asked to wait — says "On hold"
 *  (R-V3), and the steps the board's lanes and rail name: Your pick, Receiving (one thing, one name). */
export const statusWord = (status: FbaPlanView['status']): string =>
  status === 'HELD' ? 'On hold' : status === 'WAITING_FOR_CHOICE' ? 'Your pick' : status === 'AT_AMAZON' ? 'Receiving' : statusText(status)

/** The board's pill tones for the FBA step names (board F09 / O25: Your pick amber, Receiving blue, Closed short amber). */
const PILL_TONE: Readonly<Record<string, Tone>> = { 'Your pick': 'warning', Receiving: 'info', 'Closed short': 'warning' }

/** The plan's status pill: CLOSED with units short reads "Closed short", as its board card does. */
export function statusPill(plan: Pick<FbaPlanView, 'status' | 'receiving'>): string {
  if (plan.status === 'CLOSED' && plan.receiving?.closedShort) return 'Closed short'
  return statusWord(plan.status)
}

/* ── the plan's DetailModal ───────────────────────────────────────────────────────────────────── */

/** The sections under Now (board F09: "› Lines · 4 SKUs, 214 units"): Lines, Boxes (once Amazon named shipments),
 *  Activity. A count counts what its name says: Boxes counts boxes, not shipments. */
export function planSections(plan: FbaPlanView): Array<{ id: Exclude<PlanTab, 'overview'>; summary: string }> {
  const skus = Math.max(plan.lines.length, plan.skus)
  const boxes = plan.shipments.reduce((n, s) => n + s.boxes.length, 0)
  const out: Array<{ id: Exclude<PlanTab, 'overview'>; summary: string }> = [
    { id: 'skus', summary: `Lines · ${plural(skus, 'SKU')}, ${plural(plan.units, 'unit')}` },
  ]
  if (plan.shipments.length > 0) {
    out.push({
      id: 'shipments',
      summary: `Boxes · ${boxes > 0 ? plural(boxes, 'box', 'boxes') : 'none yet'} in ${plural(plan.shipments.length, 'shipment')}`,
    })
  }
  out.push({ id: 'timeline', summary: 'Activity' })
  return out
}

/** The section `?tab=` names on this plan: one it does not have (Boxes on a draft) falls back to Now. */
export function sectionFor(plan: FbaPlanView, tab: PlanTab): PlanTab {
  if (tab === 'overview') return tab
  return planSections(plan).some((x) => x.id === tab) ? tab : 'overview'
}

/* ── a board card's action, asked in the window (`?do=`) ──────────────────────────────────────── */

export type CardAsk = 'send' | 'delete' | 'ship'
export type CardAskStep =
  | { ask: { kind: 'send' } | { kind: 'delete' } | { kind: 'ship'; shipmentId: string } | null; section: PlanTab | null; why: string | null }

/**
 * What a board card's action does once its plan is read: the ask to stack, the section to show, and — when it cannot
 * ask — why, in words (never a silent drop: audit V MUST "Send to Amazon does nothing, twice").
 * `sendHeld` = why the draft cannot be sent now (the draft editor's reason), null = it may.
 */
export function cardAskStep(cardAsk: CardAsk, plan: FbaPlanView, opts: { heldReason: string | null; sendHeld: string | null }): CardAskStep {
  const acts = planActions(plan)
  if (opts.heldReason) return { ask: null, section: null, why: opts.heldReason }
  if (cardAsk === 'send') {
    if (!acts.draft) return { ask: null, section: null, why: null }
    if (opts.sendHeld) return { ask: null, section: 'skus', why: opts.sendHeld }
    return { ask: { kind: 'send' }, section: null, why: null }
  }
  if (cardAsk === 'delete') return { ask: acts.draft ? { kind: 'delete' } : null, section: null, why: null }
  const id = plan.amazonAhead?.shipmentId ?? acts.ship?.id ?? null
  const ok = !!id && plan.shipments.some((x) => x.id === id && canShip(plan, x))
  return { ask: ok ? { kind: 'ship', shipmentId: id! } : null, section: null, why: null }
}

/**
 * The once-guard of a card's ask (audit V MUST: `?do=ship` / `?do=delete` crashed the page with "Maximum update depth
 * exceeded": the effect asked again on every render until the address dropped `do`, and each ask was a new object).
 * Returns the key to remember, and whether to act now: a (plan, ask) pair acts once, however often the window renders;
 * the guard clears when `do` leaves the address, so pressing the card again asks again.
 */
export function cardAskOnce(taken: string | null, planId: string | null, cardAsk: CardAsk | null | undefined): { act: boolean; taken: string | null } {
  if (!cardAsk) return { act: false, taken: null }
  if (!planId) return { act: false, taken }
  const key = `${planId}:${cardAsk}`
  return key === taken ? { act: false, taken } : { act: true, taken: key }
}

export interface PlanHead {
  title: string
  /** "Amazon DE · LEJ1 · from IT-MAIN". */
  subtitle: string
  status: string
  tone: Tone
  dot: boolean
}

export function planHead(plan: FbaPlanView): PlanHead {
  const to = plan.market ? `Amazon ${plan.market}` : '—'
  const fc = [...new Set(plan.shipments.map((s) => s.destinationFc).filter(Boolean))].join(', ')
  const status = statusPill(plan)
  return {
    title: planName(plan),
    subtitle: [to, fc || null, `from ${plan.from?.code || plan.from?.name || '—'}`].filter(Boolean).join(' · '),
    status,
    tone: PILL_TONE[status] ?? statusTone(status),
    dot: true,
  }
}

/**
 * Who did it, as a person may see it. The plan read carries the actor's e-mail (`createdBy`, `shippedBy`) or user id
 * (`confirmedBy`): never shown (lead ruling — an e-mail or an id is not a name). Until the read carries a display name,
 * a known actor is "A teammate".
 */
export const TEAMMATE = 'A teammate'
const whoWord = (who: string | null | undefined): string | null => (who && who.trim() ? TEAMMATE : null)

const timeOr = (iso: string | null | undefined, opts: WhenOptions, who?: string | null): string =>
  iso ? [whenWords(iso, opts), whoWord(who)].filter(Boolean).join(' · ') : '—'

/** The Overview's "Plan" card (board O25: three columns). */
export function overviewItems(plan: FbaPlanView, opts: WhenOptions = {}): Array<{ label: string; value: string }> {
  const to = plan.market ? `Amazon ${plan.market}` : '—'
  const fc = [...new Set(plan.shipments.map((s) => s.destinationFc).filter(Boolean))].join(', ')
  const boxes = plan.shipments.reduce((n, s) => n + s.boxes.length, 0)
  const confs = plan.shipments.map((s) => s.shipmentConfirmationId).filter(Boolean)
  return [
    { label: 'To', value: fc ? `${to} · ${fc}` : to },
    { label: 'From', value: plan.from?.code || plan.from?.name || '—' },
    // The day asked for at Send, not a day it was ready: a plan that never got there (cancelled, failed, held) says so.
    { label: 'Ready to ship asked for', value: plan.readyToShipOn ? dayWords(`${plan.readyToShipOn}T12:00:00Z`, { timeZone: 'UTC' }) : '—' },
    { label: 'SKUs', value: String(plan.skus) },
    { label: 'Units', value: plan.units.toLocaleString('en-GB') },
    { label: 'Boxes', value: boxes > 0 ? boxes.toLocaleString('en-GB') : '—' },
    { label: 'Created', value: timeOr(plan.createdAt, opts, plan.createdBy) },
    { label: 'Confirmed with Amazon', value: timeOr(plan.confirmedAt, opts, plan.confirmedBy) },
    { label: 'Shipment', value: confs.length ? confs.join(', ') : plan.status === 'DRAFT' ? 'Not sent yet' : '—' },
  ]
}


/** The Overview's sentence on a plan ready to ship (board O25). */
export const READY_NOTE = 'Final at Amazon: the shipments and fulfilment centres cannot change. Cancel stays free until the parcels leave; Amazon may charge for a partnered-carrier cancel outside the void window.'

/** The SKUs tab of a plan sent to Amazon: one row per line. */
/** The SKUs tab's columns (board O25: Product · FNSKU · Cases · Prep by · Labels by · Units). The plan has no FNSKU yet
 *  (a listed NEED), so the Amazon SKU stands in its place under its own name. */
export const SKU_COLUMNS = ['Product', 'Amazon SKU', 'Cases', 'Prep by', 'Labels by', 'Units'] as const
const ownerWord = (owner: string | null): string => (owner ? owner[0] + owner.slice(1).toLowerCase() : '—')
export interface SkuRow {
  id: string
  /** The Product cell: the title Nexus read for it (null = not known), the SKU under it. */
  product: { title: string | null; sku: string }
  cells: [string, string, string, string, string]
}
/** The plan's lines as rows; `titles` = productId → title, as read from Nexus (missing = not known). */
export function skuRows(plan: Pick<FbaPlanView, 'lines'>, titles: Readonly<Record<string, string>> = {}): SkuRow[] {
  return plan.lines.map((l) => ({
    id: l.productId,
    product: { title: titles[l.productId]?.trim() || null, sku: l.sku },
    cells: [l.msku ?? '—', packedText(l), ownerWord(l.prepOwner), ownerWord(l.labelOwner), l.quantity.toLocaleString('en-GB')],
  }))
}

/** One shipment's card on the Shipments tab. */
export interface ShipmentCardView {
  id: string
  title: string
  amazon: string
  items: Array<{ label: string; value: string }>
  canShip: boolean
  canLabels: boolean
}

export function shipmentCards(plan: FbaPlanView, opts: WhenOptions = {}): ShipmentCardView[] {
  return plan.shipments.map((s) => ({
    id: s.id,
    title: s.shipmentConfirmationId || '—',
    amazon: `Amazon: ${s.status ? amazonWord(s.status) : '—'}`,
    items: [
      { label: 'Fulfillment center', value: s.destinationFc || '—' },
      { label: 'Units', value: s.units.toLocaleString('en-GB') },
      { label: 'Boxes', value: String(s.boxes.length) },
      { label: 'Transport', value: shipmentTransportText(s, opts.timeZone) ?? '—' },
      { label: 'Tracking', value: trackingText(plan, s) },
      { label: 'Shipped', value: timeOr(s.shippedAt, opts, s.shippedBy) },
    ],
    canShip: canShip(plan, s),
    canLabels: canPrintLabels(plan, s),
  }))
}

function trackingText(plan: Pick<FbaPlanView, 'status'>, s: FbaShipmentView): string {
  const ids = (s.tracking?.boxes ?? []).map((b) => b.trackingId).filter(Boolean)
  if (ids.length) return ids.join(', ')
  if (plan.status === 'DRAFT') return 'Not sent to Amazon yet'
  // Honest past: a shipment Amazon cancelled, or one already shipped, is never told it will be typed later.
  if (isAmazonCancelled(s)) return 'None: Amazon cancelled this shipment'
  if (s.shippedAt) return 'None was typed'
  return 'Typed when you mark it shipped'
}

/** Amazon cancelled or deleted this shipment (its own word, or ours mapped from it). */
export const isAmazonCancelled = (s: Pick<FbaShipmentView, 'amazonStatus' | 'status'>): boolean =>
  /^(CANCELLED|DELETED)$/i.test(s.amazonStatus ?? '') || /^(CANCELLED|DELETED)$/i.test(s.status ?? '')

/* ── the footer: what a person may press, and why not ────────────────────────────────────────── */

export interface PlanActions {
  /** DRAFT: Delete draft, Send to Amazon. */
  draft: boolean
  /** Cancel plan (the server's `can.cancel`). */
  cancel: boolean
  /** The shipment "Mark shipped" in the footer marks: the first one that can ship. */
  ship: FbaShipmentView | null
  /** The shipment "Box labels (PDF)" in the header prints: the first one with labels. */
  boxLabels: FbaShipmentView | null
  /** "Print FNSKU labels" in the header (Ready to ship). */
  fnsku: boolean
  /** FAILED: Try again. */
  retry: boolean
}

export function planActions(plan: FbaPlanView): PlanActions {
  return {
    draft: plan.status === 'DRAFT',
    cancel: plan.can.cancel,
    ship: plan.shipments.find((s) => canShip(plan, s)) ?? null,
    boxLabels: plan.shipments.find((s) => canPrintLabels(plan, s)) ?? null,
    fnsku: plan.status === 'READY_TO_SHIP',
    retry: plan.can.retry,
  }
}

/**
 * Why a plan is on hold, in plain words (R-V4: never a switch's code name; R-V3: "On hold", and no doubled "Held:").
 * The runner's reasons are known sentences; an older plan's message may still carry an env-var name in brackets or a
 * "Held:" lead — both are taken out. Writes off reads as the board says it.
 */
export const WRITES_OFF_WORDS = 'Amazon writes are off for this account. It goes on when they are back on.'
export function heldWords(message: string | null | undefined): string | null {
  const raw = (message ?? '').trim()
  if (!raw) return null
  if (/writes?\b.*\boff\b/i.test(raw)) return WRITES_OFF_WORDS
  return withoutCodeNames(raw.replace(/^(held|on hold)\s*:\s*/i, ''))
}

/** R-V4: a sentence without a switch's or env var's code name ("… (NEXUS_AMAZON_WRITES)" → "…"); null when nothing is left. */
export function withoutCodeNames(text: string | null | undefined): string | null {
  const clean = (text ?? '')
    .replace(/\s*\([A-Z][A-Z0-9_]{3,}[^)]*\)/g, '')
    .replace(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/g, '')
    .replace(/\s+([.,;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return clean || null
}

/** HELD: the writes switch is off or Amazon asked to wait. The banner says so; the plan resumes by itself. */
export function heldBanner(plan: Pick<FbaPlanView, 'status' | 'message'>): { title: string; text: string } | null {
  if (plan.status !== 'HELD') return null
  return {
    title: 'On hold: nothing is sent to Amazon now',
    text: heldWords(plan.message) ?? 'Sending to Amazon is switched off for this account, or Amazon asked Nexus to wait. The plan goes on by itself when it may.',
  }
}

/** FAILED: what Amazon said (each code once), and what did not happen (board F08: "Nothing was confirmed; no money was
 *  spent." — true only before the plan was confirmed). */
export function failedWords(plan: Pick<FbaPlanView, 'status' | 'message' | 'problems' | 'confirmedAt'>): string | null {
  if (plan.status !== 'FAILED') return null
  const message = (plan.message ?? '').trim()
  const said: string[] = message ? [message] : []
  for (const p of plan.problems) {
    if (!p.message) continue
    if (p.code && message.includes(p.code)) continue // the same code once
    const text = p.code ? `${p.code}: ${p.message}` : p.message
    if (!said.some((x) => x.includes(p.message))) said.push(text)
  }
  if (!plan.confirmedAt) said.push('Nothing was confirmed; no money was spent.')
  if (!said.some((x) => /try again/i.test(x))) said.push(plan.confirmedAt ? 'Try again runs the step once more.' : 'Try again, or cancel the plan.')
  return said.join(' ')
}

/* ── the confirms ─────────────────────────────────────────────────────────────────────────────── */

export function shipAsk(plan: FbaPlanView, s: FbaShipmentView): { title: string; subtitle: string; lines: string[]; aside: string } {
  const from = plan.from?.code || plan.from?.name || 'the warehouse'
  const skus = new Map<string, number>()
  for (const box of s.boxes) for (const item of box.items) skus.set(item.msku, (skus.get(item.msku) ?? 0) + item.quantity)
  return {
    title: `Mark ${s.shipmentConfirmationId || 'this shipment'} shipped?`,
    subtitle: `${plural(s.units, 'unit')} leave ${from}. Amazon needs one tracking number per box.`,
    lines: [...skus].map(([sku, qty]) => `${sku} · ${plural(qty, 'unit')}`),
    aside: `On hand at ${from} goes down by these units; available does not move (they were held for this plan). The tracking goes to Amazon.`,
  }
}

export function cancelAsk(plan: FbaPlanView): { title: string; subtitle: string; aside: string } {
  const confs = plan.shipments.map((s) => s.shipmentConfirmationId).filter(Boolean)
  return {
    title: `Cancel the plan ${planName(plan)}?`,
    subtitle: confs.length
      ? `Amazon cancels the ${confs.length === 1 ? 'shipment' : 'shipments'} ${confs.join(', ')}. The stock holds are released.`
      : 'Amazon cancels the plan. The stock holds are released.',
    aside: plan.confirmedAt ? FBA_SEND_COPY.cancelConfirmed : FBA_SEND_COPY.undoHint,
  }
}

export function sendAsk(units: number, skus: number, from: string | null, market: string | null): { title: string; subtitle: string; aside: string } {
  return {
    title: 'Send this draft to Amazon?',
    subtitle: `${plural(skus, 'SKU')} · ${plural(units, 'unit')} from ${from ?? 'the warehouse'} to Amazon ${market ?? ''}`.trim(),
    aside: 'Nexus holds these units at the warehouse and starts Amazon\'s steps. You confirm the fulfilment centres and fees with Amazon later; until then a cancel is free.',
  }
}

export const DELETE_ASK = {
  title: 'Delete this draft?',
  subtitle: 'Nothing is at Amazon and no unit is held. The SKUs leave the draft.',
} as const

/* ── the notices (the banner above the tabs) ──────────────────────────────────────────────────── */

export interface Notice { tone: 'success' | 'info' | 'warning' | 'danger'; title: string; description: string }

export const NOTICES = {
  created: (skus: number): Notice => ({ tone: 'success', title: `Draft started with ${plural(skus, 'SKU')}`, description: 'Set the quantities, then Send to Amazon. Nothing goes to Amazon before that.' }),
  deleted: (): Notice => ({ tone: 'success', title: 'Draft deleted', description: 'Nothing was at Amazon and no stock was held.' }),
  sent: (): Notice => ({ tone: 'success', title: 'Sent to Amazon', description: 'The units are held at the warehouse. The plan moves to In progress while Amazon\'s steps run.' }),
  cancelled: (plan: FbaPlanView): Notice => ({ tone: 'success', title: 'Plan cancelled at Amazon', description: `${planName(plan)} moved to Done. Its stock holds were released.` }),
  shipped: (s: FbaShipmentView): Notice => ({ tone: 'success', title: `${s.shipmentConfirmationId} marked shipped`, description: `${plural(s.units, 'unit')} left the warehouse: on hand went down, available did not move (they were held for this plan). The tracking goes to Amazon with the next run.` }),
  unknown: (verb: string): Notice => ({ tone: 'warning', title: 'Outcome unknown', description: `No clear answer from Nexus. Press ${verb} again: it cannot run twice.` }),
} as const

/* ── a write's answer ─────────────────────────────────────────────────────────────────────────── */

/**
 * What a write's answer means. `unknown`: no answer at all (`status` null), a gateway 502 / 503 / 504, a proxy's bare
 * 500, or "the same request is still running" — the write may have run; the key is kept, so pressing again cannot run it
 * twice. The page then says NOTICES.unknown, never "not sent" / "did not work". `refused`: the server answered no.
 */
export type WriteOutcome = 'ok' | 'refused' | 'unknown'
export function writeOutcome(status: number | null, body: unknown): WriteOutcome {
  if (status === null || keepsKey(status, body)) return 'unknown'
  return status >= 200 && status < 300 ? 'ok' : 'refused'
}

/* ── New draft: the To market ─────────────────────────────────────────────────────────────────── */

/** The To market to use: the one chosen when an Amazon account sells there, else the server's default when one does,
 *  else the first market with an account; '' when no account sells anywhere. */
export function draftMarket(facts: Pick<FbaSendDraft, 'market' | 'markets'>, chosen: string): string {
  const sells = (code: string) => facts.markets.some((m) => m.code === code)
  if (chosen && sells(chosen)) return chosen
  if (sells(facts.market)) return facts.market
  return facts.markets[0]?.code ?? ''
}

/** Why Add waits on the To market: none chosen, or no Amazon account sells there (the server's 400, said first). */
export function marketHeld(facts: Pick<FbaSendDraft, 'market' | 'markets'>, market: string): string | null {
  if (facts.markets.some((m) => m.code === market)) return null
  return FBA_SEND_COPY.problem.noAccount(market || facts.market)
}

/* ── New draft: the catalogue search (`GET /api/products?search=`) ────────────────────────────── */

export const NEW_DRAFT = {
  title: 'New draft',
  subtitle: 'From, To and the SKUs. The draft stays in Nexus until you send it to Amazon.',
  search: 'Search a SKU or a name',
  from: 'From',
  to: 'To',
  pickFirst: 'Choose a SKU first: the warehouses and Amazon markets come with it.',
  noMatch: 'No SKU matches.',
  typeMore: 'Type two letters or more of a SKU or a name.',
  add: (n: number) => (n > 0 ? `Add ${plural(n, 'SKU')}` : 'Add SKUs'),
  noPick: 'Choose at least one SKU',
  reading: (from: string | null) => (from ? `Reading the stock of ${from}…` : 'Reading the warehouse…'),
  none: (from: string) => `No free units of these SKUs at ${from}`,
} as const

export const productSearchUrl = (query: string, limit = 20): string =>
  `/api/products?search=${encodeURIComponent(query.trim())}&limit=${limit}`

/** The search answer as picker rows: the SKU, its name under it, its photo; malformed rows dropped, each id once. */
export function productChoices(body: unknown): MediaChoice[] {
  const list = body && typeof body === 'object' ? (body as Record<string, unknown>).products : null
  if (!Array.isArray(list)) return []
  const seen = new Set<string>()
  return list.flatMap((raw): MediaChoice[] => {
    const p = raw as Record<string, unknown> | null
    if (!p || typeof p.id !== 'string' || seen.has(p.id)) return []
    seen.add(p.id)
    const sku = typeof p.sku === 'string' && p.sku.trim() ? p.sku : p.id
    const name = typeof p.name === 'string' ? p.name : ''
    const image = typeof p.imageUrl === 'string' && p.imageUrl ? p.imageUrl : null
    return [{ value: p.id, label: sku, detail: name || undefined, image }]
  })
}

/**
 * The SKUs a pick adds to a draft: one picked by itself as it is; a parent's variations only when they have free units
 * at From (the others cannot be sent). The draft's own SKUs are left out.
 */
export function addedSkus(found: readonly FbaSendSku[], picked: readonly string[], have: ReadonlySet<string>): FbaSendSku[] {
  return found.filter((s) => !have.has(s.productId) && (picked.includes(s.productId) || s.free > 0))
}

/** The draft's lines after a pick: what it had, then each added SKU at 0 (its numbers to come). */
export function linesWithAdded(current: readonly FbaSendLine[], added: readonly Pick<FbaSendSku, 'productId'>[]): FbaSendLine[] {
  const have = new Set(current.map((l) => l.productId))
  return [...current, ...added.filter((s) => !have.has(s.productId)).map((s) => ({ productId: s.productId, cases: [], looseUnits: 0 }))]
}

/** A plan's lines as the PATCH sends them back (cases and loose units as stored). */
export const linesOfPlan = (plan: Pick<FbaPlanView, 'lines'>): FbaSendLine[] =>
  plan.lines.map((l) => ({ productId: l.productId, cases: l.cases ?? [], looseUnits: l.looseUnits }))

/* ── Activity (the window's last section) ─────────────────────────────────────────────────────── */

/**
 * The plan's activity with real times (audit V: every event read "4 weeks ago", Shipped / At Amazon had none, Closed and
 * Amazon's cancels were missing). The shared steps, then: Shipped at the first shipment's shippedAt, At Amazon at the
 * first receipt, one line per shipment Amazon cancelled, and Closed. Each dated step carries its day and time in words.
 */
export function activityItems(plan: FbaPlanView, opts: WhenOptions = {}): TimelineItem[] {
  const first = (xs: Array<string | null | undefined>) => xs.filter((x): x is string => !!x).sort()[0] ?? null
  const shipped = first(plan.shipments.map((s) => s.shippedAt))
  const received = first(plan.shipments.map((s) => s.receivingSince ?? null))
  const items = timelineItems(plan).map((item) => {
    const at = item.key === 'SHIPPED' && item.state === 'done' ? item.at ?? shipped : item.key === 'AT_AMAZON' && item.state === 'done' ? item.at ?? received : item.at
    return { ...item, at, detail: [item.detail, at ? whenWords(at, opts) : null].filter(Boolean).join(' · ') || null }
  })
  for (const s of plan.shipments.filter(isAmazonCancelled)) {
    items.push({ key: `cancelled-${s.id}`, label: `Amazon cancelled ${s.destinationFc || s.shipmentConfirmationId || 'a shipment'}`, state: 'cancelled', at: undefined,
      detail: `${plural(s.units, 'unit')}${s.shipmentConfirmationId ? ` · ${s.shipmentConfirmationId}` : ''}` })
  }
  if (plan.status === 'CLOSED') {
    const at = plan.receiving?.syncedAt ?? null
    items.push({ key: 'CLOSED', label: plan.receiving?.closedShort ? 'Closed short' : 'Closed', state: 'done', at: at ?? undefined, detail: at ? whenWords(at, opts) : null })
  }
  return items
}
