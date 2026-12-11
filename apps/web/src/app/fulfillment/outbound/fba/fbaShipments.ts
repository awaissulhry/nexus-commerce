/**
 * Outbound › FBA shipments (`/fulfillment/outbound/fba`, plan U9; boards O25FbaShipments, O25FbaShipmentsPhone) — the
 * pure part: the address (`?view=&plan=&tab=`), the rows and cards in words, the plan's DetailModal in words (its tabs,
 * Overview, SKUs, Shipments, the footer's buttons and their held reasons), the confirms' words, the notices, the New
 * draft picker and the key hints. Framework-free: the tests import it in Node.
 *
 * Honest by construction: a fulfilment centre, a shipment id, a time or a box count is shown only when the server sent
 * it; "—" otherwise. The plan's steps and words are the shared ones (`@nexus/shared/fba-send`, `matrix/fba/plansDrawer`).
 */
import { FBA_PLAN_VIEWS, FBA_SEND_COPY, type FbaPlanListView, type FbaPlanView, type FbaSendDraft, type FbaSendLine, type FbaSendSku, type FbaShipmentView } from '@nexus/shared/fba-send'
import type { MediaChoice } from '@/design-system/lib/media-choice'
import type { Tone } from '@/design-system/primitives'
import { keepsKey } from '@/lib/command-key'

import {
  amazonWord, canPrintLabels, canShip, clockText, packedText, planName, planUpdatedAt, shipmentTransportText, statusText, statusTone,
  type TimeOptions,
} from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { crossLinkHref } from '../_lib/outboundLinks'
import { comingLater, needsPermission } from '../_lib/heldWords'
import { outboundHref, outboundRoute } from '../_lib/outboundRoutes'

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

/* ── the address ──────────────────────────────────────────────────────────────────────────────── */

export const PLAN_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'skus', label: 'SKUs' },
  { id: 'shipments', label: 'Shipments' },
  { id: 'timeline', label: 'Timeline' },
] as const
export type PlanTab = (typeof PLAN_TABS)[number]['id']

export interface FbaParams {
  /** The tab the URL names; null = the page picks (`defaultView`). */
  view: FbaPlanListView | null
  /** The plan open in the DetailModal. */
  plan: string | null
  /** The DetailModal's tab. */
  tab: PlanTab
  /** The list's page (1-based). */
  page: number
}

/** `?view=` → a tab; anything else → null (the page picks Drafts, or In progress when there is no draft). */
export function viewOf(raw: string | null | undefined): FbaPlanListView | null {
  return raw && (FBA_PLAN_VIEWS as readonly string[]).includes(raw) ? (raw as FbaPlanListView) : null
}

const tabOf = (raw: string | null): PlanTab => (PLAN_TABS.some((t) => t.id === raw) ? (raw as PlanTab) : 'overview')

export function parseFbaParams(query: string): FbaParams {
  const q = new URLSearchParams(query)
  const page = Number(q.get('page'))
  return {
    view: viewOf(q.get('view')),
    plan: q.get('plan')?.trim() || null,
    tab: tabOf(q.get('tab')),
    page: Number.isInteger(page) && page > 1 ? page : 1,
  }
}

/**
 * The page's query after a change. Another tab closes the plan and goes back to page 1; opening a plan keeps the tab
 * and the page; closing it drops its tab. Other keys (`order`, …) stay.
 */
export function withFbaParams(current: string, change: Partial<FbaParams>): string {
  const next = new URLSearchParams(current)
  const set = (key: string, value: string | null) => (value ? next.set(key, value) : next.delete(key))
  if (change.view !== undefined) {
    set('view', change.view)
    next.delete('plan'); next.delete('tab'); next.delete('page')
  }
  if (change.page !== undefined) set('page', change.page > 1 ? String(change.page) : null)
  if (change.plan !== undefined) {
    set('plan', change.plan)
    if (!change.plan) next.delete('tab')
  }
  if (change.tab !== undefined) set('tab', change.tab === 'overview' ? null : change.tab)
  const q = next.toString()
  return q ? `?${q}` : ''
}

/** The tab shown when the URL names none: Drafts while there is one, else In progress, else Drafts. */
export function defaultView(counts: Readonly<Record<FbaPlanListView, number>> | null): FbaPlanListView {
  if (!counts) return 'drafts'
  if (counts.drafts > 0) return 'drafts'
  return counts.active > 0 ? 'active' : 'drafts'
}

/* ── the page's words ─────────────────────────────────────────────────────────────────────────── */

export const PAGE_SIZE = 50

export const PAGE_COPY = {
  title: FBA_SEND_COPY.pageTitle,
  subtitle: 'Drafts and shipments to Amazon FBA, for every product.',
  tabsLabel: 'FBA shipments',
  automation: 'FBA automation',
  fnsku: 'FNSKU labels',
  newDraft: FBA_SEND_COPY.newDraft,
  readFailed: 'FBA shipments could not be read',
  columns: { name: 'Name', to: 'To', from: 'From', skus: 'SKUs', units: 'Units', boxes: 'Boxes', status: 'Status', updated: 'Updated', action: 'Action' },
  open: 'Open',
  notHere: 'This shipment is not there any more.',
} as const

/** R-4: Amazon FBA lives in three places (board O25, the info banner above the tabs). */
export const R4 = {
  title: 'Amazon FBA lives in three places',
  text: 'Here you send stock to Amazon. Stock shows what is at Amazon; Replenishment says what to send next.',
  stock: { label: 'FBA stock', href: crossLinkHref('stockFba') },
  restock: { label: 'FBA restock', href: crossLinkHref('replenishFba') },
} as const

/** The tab's label (Drafts · In progress · Done). */
export const tabLabel = (view: FbaPlanListView): string => FBA_SEND_COPY.views[view]

export const EMPTY: Record<FbaPlanListView, { title: string; description: string }> = {
  drafts: { title: 'No drafts', description: 'Send to FBA… in a product\'s Matrix adds SKUs to a draft. New draft starts one here.' },
  active: { title: 'Nothing in progress', description: 'A draft you send to Amazon shows here until it is at Amazon.' },
  done: { title: 'Nothing done yet', description: 'Shipments at Amazon and cancelled plans show here.' },
}

/** "1 shipment", "3 shipments". */
export const countWords = (n: number): string => plural(n, 'shipment')

/** Where "FBA automation" goes: its page while it is live (plan U12), else a held button that says why. */
export function automationLink(): { href: string | null; held: string | null } {
  return outboundRoute('fbaAutomation').live
    ? { href: outboundHref('fbaAutomation'), held: null }
    : { href: null, held: comingLater('rules that make FBA drafts by themselves are built next') }
}

/** "FNSKU labels": the labels page, with the plan's SKUs when it is opened from a plan. */
export function fnskuHref(planId?: string | null): string {
  return outboundHref('fnskuLabels', { plan: planId ?? undefined })
}

/** The page's permission (`/api/fba/inbound` → `inbound.manage`): the reason a change button is held without it. */
export const NO_PERMISSION = needsPermission('Manage FBA inbound', 'change FBA shipments')

/* ── the list ─────────────────────────────────────────────────────────────────────────────────── */

/** The status word: the shared one, except HELD — the writes switch is off, or Amazon asked to wait — says "Held". */
export const statusWord = (status: FbaPlanView['status']): string => (status === 'HELD' ? 'Held' : statusText(status))

/** One row (desktop) or card (phone), in words. */
export interface ShipmentRow {
  id: string
  name: string
  /** FBA15… of the first shipment; "Not sent yet" for a draft; "—" before Amazon names one. */
  conf: string
  to: string
  fc: string
  from: string
  skus: number
  units: number
  boxes: string
  status: string
  tone: Tone
  /** Every status pill has a dot, as boards O25 draw it (lead R4: Shipped = success pill with a dot). */
  dot: boolean
  updated: string
  updatedAt: string
  /** "2 SKUs · 7 units · 1 box" (the phone card's second line). */
  sizeText: string
  /** The FNSKU labels button on the row (Ready to ship). */
  labels: boolean
  /** HELD / FAILED: the plan's one sentence. */
  why: string | null
}

const boxCount = (plan: Pick<FbaPlanView, 'shipments'>): number => plan.shipments.reduce((n, s) => n + s.boxes.length, 0)
const fcsOf = (plan: Pick<FbaPlanView, 'shipments'>): string => [...new Set(plan.shipments.map((s) => s.destinationFc).filter(Boolean))].join(', ')

export function shipmentRow(plan: FbaPlanView, opts: TimeOptions = {}): ShipmentRow {
  const updatedAt = planUpdatedAt(plan)
  const boxes = boxCount(plan)
  const first = plan.shipments[0]
  return {
    id: plan.id,
    name: planName(plan),
    conf: first?.shipmentConfirmationId || (plan.status === 'DRAFT' ? 'Not sent yet' : '—'),
    to: plan.market ? `Amazon ${plan.market}` : '—',
    fc: fcsOf(plan) || '—',
    from: plan.from?.code || plan.from?.name || '—',
    skus: plan.skus,
    units: plan.units,
    boxes: boxes > 0 ? boxes.toLocaleString('en-GB') : '—',
    status: statusWord(plan.status),
    tone: statusTone(plan.status),
    dot: true,
    updated: clockText(updatedAt, opts),
    updatedAt,
    sizeText: [plural(plan.skus, 'SKU'), plural(plan.units, 'unit'), boxes > 0 ? plural(boxes, 'box', 'boxes') : null].filter(Boolean).join(' · '),
    labels: plan.status === 'READY_TO_SHIP',
    why: plan.status === 'HELD' || plan.status === 'FAILED' ? plan.message : null,
  }
}

/** The phone card's first line under the name: "Amazon DE · LEJ1 · from IT-MAIN" (no FC yet: left out). */
export const cardPlace = (row: Pick<ShipmentRow, 'to' | 'fc' | 'from'>): string =>
  [row.to, row.fc !== '—' ? row.fc : null, `from ${row.from}`].filter(Boolean).join(' · ')

/* ── the list's pages (the API pages by cursor) ───────────────────────────────────────────────── */

/** The list's page count for a tab's count. */
export const pageCountOf = (count: number | null | undefined): number => Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE))

/**
 * The cursors to read before page `page` can be read: `cursors[k]` is the cursor of page k + 1 (`cursors[0]` = null,
 * the first page). Returns the page to read next to get closer (the last one known), or null when `page`'s own cursor
 * is known.
 */
export function cursorWalk(cursors: ReadonlyArray<string | null | undefined>, page: number): { readPage: number; cursor: string | null } {
  const want = Math.max(1, page)
  for (let p = want; p >= 1; p--) {
    const c = p === 1 ? null : cursors[p - 1]
    if (p === 1 || typeof c === 'string') return { readPage: p, cursor: c ?? null }
  }
  return { readPage: 1, cursor: null }
}

/* ── the plan's DetailModal ───────────────────────────────────────────────────────────────────── */

/** The tabs with their counts: SKUs = the plan's lines; Shipments = Amazon's shipments (0 for a draft). */
export function planTabs(plan: FbaPlanView | null): Array<{ id: PlanTab; label: string; count?: number }> {
  return PLAN_TABS.map((t) => ({
    id: t.id,
    label: t.label,
    count: !plan ? undefined : t.id === 'skus' ? Math.max(plan.lines.length, plan.skus) : t.id === 'shipments' ? plan.shipments.length : undefined,
  }))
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
  const row = shipmentRow(plan)
  return { title: row.name, subtitle: cardPlace(row), status: row.status, tone: row.tone, dot: row.dot }
}

/**
 * Who did it, as a person may see it. The plan read carries the actor's e-mail (`createdBy`, `shippedBy`) or user id
 * (`confirmedBy`): never shown (lead ruling — an e-mail or an id is not a name). Until the read carries a display name,
 * a known actor is "A teammate".
 */
export const TEAMMATE = 'A teammate'
const whoWord = (who: string | null | undefined): string | null => (who && who.trim() ? TEAMMATE : null)

const timeOr = (iso: string | null | undefined, opts: TimeOptions, who?: string | null): string =>
  iso ? [clockText(iso, opts), whoWord(who)].filter(Boolean).join(' · ') : '—'

/** The Overview's "Plan" card (board O25: three columns). */
export function overviewItems(plan: FbaPlanView, opts: TimeOptions = {}): Array<{ label: string; value: string }> {
  const row = shipmentRow(plan, opts)
  const confs = plan.shipments.map((s) => s.shipmentConfirmationId).filter(Boolean)
  return [
    { label: 'To', value: row.fc !== '—' ? `${row.to} · ${row.fc}` : row.to },
    { label: 'From', value: row.from },
    { label: 'Ready to ship', value: plan.readyToShipOn ? dayText(plan.readyToShipOn) : '—' },
    { label: 'SKUs', value: String(plan.skus) },
    { label: 'Units', value: plan.units.toLocaleString('en-GB') },
    { label: 'Boxes', value: row.boxes },
    { label: 'Created', value: timeOr(plan.createdAt, opts, plan.createdBy) },
    { label: 'Confirmed with Amazon', value: timeOr(plan.confirmedAt, opts, plan.confirmedBy) },
    { label: 'Shipment', value: confs.length ? confs.join(', ') : row.conf },
  ]
}

/** `2026-12-10` → "Thu 10 Dec" (a day, no time zone shift). */
export function dayText(day: string): string {
  const t = Date.parse(`${day}T12:00:00Z`)
  if (!Number.isFinite(t)) return day
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(t)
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

export function shipmentCards(plan: FbaPlanView, opts: TimeOptions = {}): ShipmentCardView[] {
  return plan.shipments.map((s) => ({
    id: s.id,
    title: s.shipmentConfirmationId || '—',
    amazon: `Amazon: ${s.status ? amazonWord(s.status) : '—'}`,
    items: [
      { label: 'Fulfilment centre', value: s.destinationFc || '—' },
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
  return plan.status === 'DRAFT' ? 'Not sent to Amazon yet' : 'Typed when you mark it shipped'
}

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

/** HELD: the writes switch is off or Amazon asked to wait. The banner says so; the plan resumes by itself. */
export function heldBanner(plan: Pick<FbaPlanView, 'status' | 'message'>): { title: string; text: string } | null {
  if (plan.status !== 'HELD') return null
  return {
    title: 'Held: nothing is sent to Amazon now',
    text: plan.message || 'Sending to Amazon is switched off for this business, or Amazon asked Nexus to wait. The plan goes on by itself when it may.',
  }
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

/* ── the keys (ONE info icon by the pager lists them) ─────────────────────────────────────────── */

export interface KeyHintLine { keyLabel: string; label: string; disabled?: boolean }
export const KEY_HINTS: readonly KeyHintLine[] = [
  { keyLabel: 'j', label: 'Next row' },
  { keyLabel: 'k', label: 'Previous row' },
  { keyLabel: 'Enter', label: 'Open the shipment' },
  { keyLabel: '1–3', label: 'Tabs' },
  { keyLabel: 'Esc', label: 'Close' },
]
