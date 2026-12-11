/**
 * Outbound › FBA automation › Review draft (`…/fba/automation/drafts/<planId>`, plan U12 PR 3; boards F05FbaDraftReview,
 * F05FbaDraftReviewPhone) — the pure part. Today half (plan D4): a person (or Claude, for a person) made the draft; no
 * rule did. The page reads the draft (`GET /api/fba/inbound/plans/:id`), the open drafts for the tabs, and the FBA
 * numbers of its SKUs (`GET /api/fulfillment/replenishment/fba?market=`). Its ONLY writes are FBA shipments' own draft
 * routes, through FBA shipments' own editor (`../../FbaDraftEditor`: save as typed, delete, the keyed send): the same
 * keys, the same "outcome unknown" rule. Never an FBA quantity. Framework-free (Node tests).
 */
import { fbaPlanViewOf, type FbaBoxResult, type FbaPlanView, type FbaSendSummary } from '@nexus/shared/fba-send'
import type { Metric } from '@/design-system/components'
import type { TimelineStep } from '@/design-system/components'
import type { Tone } from '@/design-system/primitives'

import { planName } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { whenWords, type WhenOptions } from '../../../_lib/whenWords'
import { comingLater } from '../../../_lib/heldWords'
import { outboundHref } from '../../../_lib/outboundRoutes'
import { fnskuHref, statusWord } from '../../fbaShipments'
import { BAND_TONE, BAND_WORDS, COST_PRICE_LABEL, costText, draftReviewHref, rowBand, type FbaSkuAnswer } from '../fbaAutoModel'

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
const kg = (n: number) => `${(Math.round(n * 10) / 10).toLocaleString('en-GB', { maximumFractionDigits: 1 })} kg`

export const REVIEW_COPY = {
  title: 'Review draft',
  subtitle: 'Check the draft, change any line, then send it to Amazon yourself.',
  back: 'Back to FBA automation',
  tabsLabel: 'Drafts',
  todayTitle: 'Today: drafts are made by a person',
  todayText: 'A person types cases and loose units here or in FBA shipments, then Send to Amazon. Nexus then checks the warehouse’s free units; with Amazon writes off the plan waits as Held. Rules that make drafts come later.',
  discard: 'Discard',
  sendAsk: 'Send to Amazon…',
  lines: 'Lines',
  linesFoot: 'Send qty = cases × case size + loose. Saved as you type, as in FBA shipments.',
  fnsku: 'FNSKU labels',
  fbaShipments: 'FBA shipments',
  comparePacking: 'Compare packing',
  atAmazon: 'At Amazon',
  atAmazonFoot: 'Ours: what Nexus works out to send now, after the units already in open plans and drafts (this one too).',
  boxPlan: 'Box plan',
  boxFoot: 'Each sealed case is its own box; loose units share mixed boxes up to 23 kg. Same as the draft in FBA shipments.',
  afterSend: 'After Send to Amazon',
  placement: 'See the placement step',
} as const

/** The held reasons (the board's Planned controls, in the person's words). */
export const REVIEW_HELD = {
  comparePacking: comingLater('re-planning the lines as Case-only, Case + loose or Loose only comes with FBA rules; today change the cases and loose units in the lines'),
  placement: comingLater('Amazon returns placement options with fees after Send to Amazon; a person confirms one in FBA shipments'),
} as const

/* ── the address ──────────────────────────────────────────────────────────────────────────────── */

export { draftReviewHref }

/* ── the draft's state ────────────────────────────────────────────────────────────────────────── */

/**
 * What the page shows: reading · gone (404, or discarded here) · sent (sent here: never Send again, even while the plan is
 * read again) · moved (it is not a draft any more: sent elsewhere, cancelled) · draft (the review).
 */
export type ReviewState = 'reading' | 'gone' | 'sent' | 'moved' | 'draft'
export function reviewState(plan: FbaPlanView | null | undefined, deleted: boolean, sent = false): ReviewState {
  if (deleted || plan === null) return 'gone'
  if (sent && (plan === undefined || plan.status === 'DRAFT')) return 'sent'
  if (plan === undefined) return 'reading'
  return plan.status === 'DRAFT' ? 'draft' : 'moved'
}

/** "Made by a person · 11 Dec, 09:12". Claude's draft says so; an e-mail or a user id is never shown as a name. */
export function madeLine(plan: Pick<FbaPlanView, 'source' | 'createdAt'>, opts: WhenOptions = {}): string {
  const who = plan.source === 'claude' ? 'Made by Claude, for a person to send' : 'Made by a person'
  return `${who} · ${whenWords(plan.createdAt, opts)}`
}

/** The draft's place: "IT-MAIN → Amazon DE". */
export const routeText = (plan: Pick<FbaPlanView, 'from' | 'market'>): string =>
  `${plan.from?.code || plan.from?.name || '—'} → ${plan.market ? `Amazon ${plan.market}` : '—'}`

/** The open drafts as link tabs (board: "IT-MAIN → Amazon DE" with its units); this draft first when the list misses it. */
export function draftTabs(drafts: readonly FbaPlanView[], current: FbaPlanView | null): Array<{ id: string; label: string; count: number; href: string }> {
  const list = current && current.status === 'DRAFT' && !drafts.some((d) => d.id === current.id) ? [current, ...drafts] : drafts
  return list.map((d) => ({ id: d.id, label: routeText(d), count: d.units, href: draftReviewHref(d.id) }))
}

/** Not a draft any more (sent, cancelled, done): where it is now. */
export function movedState(plan: FbaPlanView): { title: string; text: string; href: string } {
  const view = fbaPlanViewOf(plan.status)
  return {
    title: `${planName(plan)} is not a draft any more`,
    text: `It is ${statusWord(plan.status)} now. FBA shipments shows its steps.`,
    href: outboundHref('fbaShipments', { view, plan: plan.id }),
  }
}

export const GONE = {
  title: 'This draft is not there any more',
  text: 'It was discarded. No stock was held for a draft.',
} as const

/* ── the tiles (board: Units · Boxes · Weight · Value; Value = cost price, Owner 12-11) ──────────── */

/** The saved draft's Σ units × cost price (no currency: Product stores none) and its lines without a cost. */
export type DraftCost = Pick<FbaPlanView, 'totalCostPrice' | 'costMissingLines'>

/** "1 line without a cost"; a total with every line costed → "units × cost price"; nothing sent → no hint. */
function costHint(cost: DraftCost | null): string | undefined {
  if (cost?.costMissingLines) return `${plural(cost.costMissingLines, 'line')} without a cost`
  return cost?.totalCostPrice != null ? 'units × cost price' : undefined
}

export function reviewTiles(summary: Pick<FbaSendSummary, 'units' | 'skus' | 'boxes' | 'weightKg'> | null, cost: DraftCost | null = null): Metric[] {
  return [
    { label: 'Units', value: summary ? summary.units.toLocaleString('en-GB') : '—', hint: summary ? plural(summary.skus, 'SKU') : undefined },
    { label: 'Boxes', value: summary ? summary.boxes.toLocaleString('en-GB') : '—', hint: 'sealed cases + mixed' },
    { label: 'Weight', value: summary ? kg(summary.weightKg) : '—', hint: 'boxes ≤ 23 kg' },
    { label: COST_PRICE_LABEL, value: costText(cost?.totalCostPrice), hint: costHint(cost) },
  ]
}

export const linesTitle = (summary: Pick<FbaSendSummary, 'units' | 'skus'> | null): string =>
  summary ? `${REVIEW_COPY.lines} · ${plural(summary.skus, 'SKU')} · ${plural(summary.units, 'unit')}` : REVIEW_COPY.lines

/* ── the box plan ─────────────────────────────────────────────────────────────────────────────── */

export interface BoxLine { id: string; title: string; detail: string; weight: string }

/** One line per kind of box: "3 × sealed case", "60 × 40 × 40 cm · 6 × GALE-JKT-M", "12.4 kg" (one box's weight). */
export function boxLines(plan: Pick<FbaBoxResult, 'boxes'> | null): BoxLine[] {
  return (plan?.boxes ?? []).map((b, i) => ({
    id: `${i}`,
    title: `${b.quantity} × ${b.kind === 'case' ? 'sealed case' : 'mixed box'}`,
    detail: `${b.lengthCm} × ${b.widthCm} × ${b.heightCm} cm · ${b.items.map((it) => `${it.quantity} × ${it.msku}`).join(', ')}`,
    weight: `${kg(b.weightKg)}${b.quantity > 1 ? ' each' : ''}`,
  }))
}

/* ── after Send to Amazon (board: three steps) ────────────────────────────────────────────────── */

export const AFTER_SEND: readonly TimelineStep[] = [
  { key: 'checked', label: '1 · Checked here', tone: 'info', detail: 'Warehouse free units, boxes ≤ 23 kg, an Amazon SKU on every line.' },
  { key: 'options', label: '2 · Amazon returns placement options', tone: 'info', detail: 'Each with its fee. With Amazon writes off, the plan waits as Held.' },
  { key: 'confirm', label: '3 · A person confirms the placement', tone: 'warning', detail: 'In FBA shipments. Final, and the fee is charged. No rule does this step.' },
]

/* ── the confirms ─────────────────────────────────────────────────────────────────────────────── */

export function sendAsk(name: string, s: { units: number; from: string | null; market: string | null }, summary: Pick<FbaSendSummary, 'boxes' | 'weightKg'> | null): { title: string; subtitle: string; lines: string[] } {
  const boxes = summary ? ` in ${plural(summary.boxes, 'box', 'boxes')}, ${kg(summary.weightKg)},` : ''
  return {
    title: `Send ${name} to Amazon?`,
    subtitle: `${plural(s.units, 'unit')}${boxes} from ${s.from ?? 'the warehouse'} to Amazon ${s.market ?? ''}.`.replace(' .', '.'),
    lines: [
      'The warehouse is checked now and the units are held there. A draft held nothing until this moment.',
      'Amazon then returns placement options with fees. You confirm one in FBA shipments; that is final.',
      'With Amazon writes off, the plan waits as Held.',
    ],
  }
}

export const discardAsk = (name: string): { title: string; subtitle: string } => ({
  title: `Discard ${name}?`,
  subtitle: 'The draft and your edits go away. No stock was held.',
})

export const NOTICE_DISCARDED = { tone: 'success' as const, title: 'Draft discarded', description: 'No stock was held.' }

/** Where Discard goes (board F05): the next open draft's review, or FBA automation's Drafts tab when none is left. */
export function afterDiscard(tabs: readonly { id: string; href: string }[], discarded: string, home: string): string {
  return tabs.find((t) => t.id !== discarded)?.href ?? home
}

/** A sent draft until the plan is read again: it went, so Send is never offered twice. */
export const SENT_STATE = { title: 'Sent to Amazon', text: 'The units are held at the warehouse. FBA shipments shows the plan while Amazon’s steps run.' } as const

export const NOTICE_SENT = { tone: 'success' as const, title: 'Sent to Amazon', description: 'The units are held at the warehouse. FBA shipments shows the plan while Amazon’s steps run.' }

/* ── At Amazon: the draft's SKUs in the FBA numbers (board columns Amazon says · Ours · FBA cover) ── */

export interface AtAmazonRow { id: string; sku: string; cover: string; coverTone: Tone; band: string; amazonSays: string; ours: string }

export function atAmazonRows(answer: Pick<FbaSkuAnswer, 'rows' | 'settings'> | null, plan: Pick<FbaPlanView, 'lines'>): AtAmazonRow[] {
  if (!answer) return []
  const byId = new Map(answer.rows.map((r) => [r.productId, r]))
  return plan.lines.flatMap((line) => {
    const row = byId.get(line.productId)
    if (!row) return [{ id: line.productId, sku: line.sku, cover: '—', coverTone: 'neutral' as Tone, band: 'No FBA numbers', amazonSays: '—', ours: '—' }]
    const band = rowBand(row, answer.settings)
    return [{
      id: line.productId,
      sku: row.sku,
      cover: row.fbaCover === null ? '—' : `${Number.isInteger(row.fbaCover) ? row.fbaCover : row.fbaCover.toFixed(1)} d`,
      coverTone: band ? BAND_TONE[band] : 'neutral',
      band: band ? BAND_WORDS[band] : 'No sales',
      amazonSays: row.amazonSays?.qty != null ? row.amazonSays.qty.toLocaleString('en-GB') : '—',
      ours: row.skip || !row.ours ? '—' : row.ours.units.toLocaleString('en-GB'),
    }]
  })
}

/* ── links and keys ───────────────────────────────────────────────────────────────────────────── */

export const reviewLinks = (planId: string) => ({
  home: outboundHref('fbaAutomation', { tab: 'drafts' }),
  fbaShipments: outboundHref('fbaShipments', { view: 'drafts', plan: planId }),
  fnsku: fnskuHref(planId),
})

export const KEY_HINTS = [
  { keyLabel: 'Tab', label: 'Next line, same column' },
  { keyLabel: 'Shift Tab', label: 'Previous line' },
  { keyLabel: '1–9', label: 'Drafts' },
] as const

/**
 * The key went to a field or a popup (a listbox, a menu, a combobox): it is the person's typing or choosing, not a
 * page command. Duck-typed on the event target, so Node tests can call it.
 */
export interface KeyTarget { isContentEditable?: boolean; tagName?: string; closest?: (selector: string) => unknown }
export function typingIn(target: KeyTarget | EventTarget | null): boolean {
  const el = target as KeyTarget | null
  if (!el || typeof el.tagName !== 'string') return false
  if (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName.toUpperCase())) return true
  return typeof el.closest === 'function' && !!el.closest('[role="listbox"], [role="menu"], [role="combobox"]')
}

/** Keys 1–9 → the n-th draft tab; anything else null. */
export const draftForKey = (key: string, count: number): number | null => {
  const n = /^[1-9]$/.test(key) ? Number(key) : 0
  return n >= 1 && n <= count ? n - 1 : null
}
