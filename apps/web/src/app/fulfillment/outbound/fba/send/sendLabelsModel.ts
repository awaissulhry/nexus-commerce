/**
 * Outbound › FBA — the send window's step 6, Labels (FBA v3 FW-33, boards F55 FbaSendLabels + F55 phone). Pure and tested.
 *
 * The run, its counts and its states are the server's (`@nexus/shared/fba-labels`, FB-16): one merged PDF a plan, in
 * print order. This file only says them as the board draws them.
 *
 *   step     READY_TO_SHIP is two steps in the window: Labels until the run is printed, then Ship & track. The window holds
 *            the plan on Labels after a print until "Next: ship & track"; a plan Amazon or a person already shipped is past it.
 *   rows     FNSKU item labels · Box labels · Box content · Heavy labels · Pallet labels + bill of lading (one row while the
 *            plan has no pallet; two rows on a pallet plan).
 *   printed  the last run the server kept (time, labels). Who = a login in the read, so it is not shown (NEED F: a name).
 *
 * Honest words: Nexus has no station printers yet (NEED F), so the Printer column names the paper, and Print opens the PDF.
 */
import type { FbaLabelKind, FbaLabelRow, FbaLabelsBuildAnswer, FbaLabelsView } from '@nexus/shared/fba-labels'
import type { FbaPlanView } from '@nexus/shared/fba-send'

import type { LabelLayout } from '@/design-system/components/LabelPreview'
import { refusalText } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'

const TIME_ZONE = 'Europe/Rome'
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
const dayKey = (at: number, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(at)

export const LABELS_COPY = {
  next: 'Next: ship & track',
  back: 'Labels',
  download: 'Download PDF',
  pdf: 'PDF',
  reprintOne: 'Reprint one box',
  reprint: 'Reprint…',
  reading: 'Reading the labels…',
  building: 'Making the labels…',
  readTitle: 'The labels could not be read',
  failedTitle: 'The labels were not printed',
  blocked: 'The browser blocked the new tab. The labels are ready:',
  openPdf: 'Open the PDF',
  // The server prints the whole run or single boxes (NEED F: a run of some kinds only).
  pickLater: 'Coming later: printing only some of the labels',
} as const

/** One key slot per plan and per what is printed, so a retry of one print never replays another. */
export const labelsSlot = (planId: string, boxId: string | null): string => `fba-labels:${planId}:${boxId ?? 'all'}`

/* ── the step ─────────────────────────────────────────────────────────────────────────────────── */

/**
 * A READY_TO_SHIP plan is on Labels (true) or on Ship & track (false). `held` = what the window holds: 'labels' after a
 * print here or "Labels" pressed on Ship & track, 'ship' after "Next: ship & track", null = the plan as it was opened.
 */
export function atLabelsStep(
  plan: Pick<FbaPlanView, 'status' | 'shipments' | 'amazonAhead'>,
  view: Pick<FbaLabelsView, 'printed'> | null,
  held: 'labels' | 'ship' | null,
): boolean {
  if (plan.status !== 'READY_TO_SHIP') return false
  if (plan.amazonAhead || plan.shipments.some((s) => s.shippedAt)) return false
  if (held) return held === 'labels'
  return !view?.printed
}

/* ── the server's answers ─────────────────────────────────────────────────────────────────────── */

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const looksLikeView = (v: unknown): v is FbaLabelsView => isRecord(v) && Array.isArray(v.rows) && Array.isArray(v.items) && isRecord(v.totals)

export function readLabelsView(status: number, body: unknown): FbaLabelsView {
  if (status >= 200 && status < 300 && looksLikeView(body)) return body
  throw new Error(refusalText(status, body).message)
}
export const isBuildAnswer = (body: unknown): body is FbaLabelsBuildAnswer => looksLikeView(body) && isRecord((body as unknown as Record<string, unknown>).built)

/* ── the rows ─────────────────────────────────────────────────────────────────────────────────── */

export type LabelTone = 'neutral' | 'info' | 'success' | 'warning'
export interface LabelRunRow {
  id: string
  kind: FbaLabelKind
  title: string
  /** "121"; "—" for box content (nothing prints: it goes by API). */
  count: string
  forWords: string
  /** Why (part of) the row waits; null when it all prints. */
  why: string | null
  printer: string
  state: { words: string; tone: LabelTone } | null
  prints: boolean
}

const TITLE: Readonly<Record<FbaLabelKind, string>> = {
  ITEM: 'FNSKU item labels', BOX: 'Box labels', BOX_CONTENT: 'Box content', HEAVY: 'Heavy labels', PALLET: 'Pallet labels', BOL: 'Bill of lading',
}
const STATE: Readonly<Record<FbaLabelRow['state'], { words: string; tone: LabelTone } | null>> = {
  READY: { words: 'Ready', tone: 'info' },
  WAITING: { words: 'Waiting', tone: 'neutral' },
  HELD: { words: 'On hold', tone: 'warning' },
  NONE: null,
  COMING_LATER: { words: 'Coming later', tone: 'neutral' },
  EXCEPTION: { words: 'Counted by hand', tone: 'warning' },
}
const paperWords = (row: FbaLabelRow): string =>
  row.state === 'NONE' ? '—' : row.paper === 'LABEL_100x150' ? '100 × 150 mm' : row.paper === 'A4' ? 'A4' : row.paper === 'ITEM_LABEL' ? 'Item label paper' : '—'

/** "FBA15K2XQ7RM U000001–08": Amazon's box ids of one shipment as a range; other ids are counted. */
export function boxRange(shipmentId: string, boxIds: readonly string[]): string {
  const nums = boxIds.map((id) => (id.startsWith(`${shipmentId}U`) ? id.slice(shipmentId.length + 1) : ''))
  if (!boxIds.length) return `${shipmentId} no boxes`
  if (nums.some((n) => !/^\d+$/.test(n))) return `${shipmentId} · ${plural(boxIds.length, 'box', 'boxes')}`
  const sorted = [...nums].sort((a, b) => Number(a) - Number(b))
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  if (sorted.length === 1) return `${shipmentId} U${first}`
  const whole = Number(last) - Number(first) === sorted.length - 1
  return whole ? `${shipmentId} U${first}–${Number(last) > 99 ? Number(last) : last.slice(-2)}` : `${shipmentId} · ${plural(boxIds.length, 'box', 'boxes')}`
}

function forWordsOf(row: FbaLabelRow, plan: Pick<FbaPlanView, 'shipments'>): string {
  if (row.kind === 'BOX') {
    const given = plan.shipments.filter((s) => s.boxes.some((b) => b.boxId))
    return given.length ? given.map((s) => boxRange(s.shipmentConfirmationId, s.boxes.map((b) => b.boxId).filter(Boolean))).join(' · ') : row.forWords
  }
  if (row.kind === 'BOX_CONTENT') {
    if (row.state === 'EXCEPTION') return 'Counted by hand at Amazon'
    if (row.state === 'WAITING') return 'Goes by API with the weighed boxes'
    return /^2D/.test(row.words) ? '2D barcode, on the box labels' : 'Sent by API · Amazon has it for this plan ✓'
  }
  return row.forWords
}

/** "Printed 10:58" today, "Printed 14 Dec 10:58" another day. */
export function printedAt(iso: string, now: number, timeZone = TIME_ZONE): string {
  const at = Date.parse(iso)
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).format(at)
  if (dayKey(at, timeZone) === dayKey(now, timeZone)) return `Printed ${time}`
  return `Printed ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone }).format(at)} ${time}`
}

/** The run's rows as F55 draws them. `printed` = the run shown as printed. */
export function labelRunRows(view: Pick<FbaLabelsView, 'rows'>, plan: Pick<FbaPlanView, 'shipments'>, printed: { at: string } | null, now: number, timeZone = TIME_ZONE): LabelRunRow[] {
  const noPallets = view.rows.filter((r) => r.kind === 'PALLET' || r.kind === 'BOL').every((r) => r.state === 'NONE')
  return view.rows.filter((r) => !(noPallets && r.kind === 'BOL')).map((r) => {
    const content = r.kind === 'BOX_CONTENT'
    const prints = r.state === 'READY' && r.count > 0
    // Box content prints nothing of its own: it is sent, so it stays "Ready" beside a printed run.
    const state = printed && prints ? { words: printedAt(printed.at, now, timeZone), tone: 'success' as const } : STATE[r.state]
    return {
      id: r.kind,
      kind: r.kind,
      title: noPallets && r.kind === 'PALLET' ? 'Pallet labels + bill of lading' : TITLE[r.kind],
      count: content ? '—' : r.count.toLocaleString('en-GB'),
      forWords: forWordsOf(r, plan),
      why: r.state === 'WAITING' || r.state === 'HELD' || r.state === 'COMING_LATER' || r.state === 'EXCEPTION' || r.waiting > 0 ? r.words : null,
      printer: content ? '2D barcode only if Amazon refuses' : paperWords(r),
      state: content && r.state === 'READY' ? { words: 'Sent', tone: 'success' } : state,
      prints,
    }
  })
}

/** "Print all · 140 labels" / on a phone "Print all · 140". */
export function printAllWords(view: Pick<FbaLabelsView, 'totals'>, narrow: boolean): string {
  const n = view.totals.labels
  return narrow ? `Print all · ${n.toLocaleString('en-GB')}` : `Print all · ${plural(n, 'label')}`
}

/** Why Print all waits, or null. */
export function printHeld(view: FbaLabelsView | null): string | null {
  if (!view) return LABELS_COPY.reading
  return view.totals.canPrint ? null : view.words
}

/** The line beside the previews (F55): the maker-barcode SKUs, then where the box labels and the content come from. */
export function labelsNote(view: Pick<FbaLabelsView, 'items'>): string {
  const maker = view.items.filter((i) => i.source === 'MAKER').map((i) => i.sku)
  const first = maker.length
    ? `${maker.slice(0, 3).join(', ')}${maker.length > 3 ? ` and ${maker.length - 3} more` : ''} ${maker.length === 1 ? 'carries its' : 'carry their'} maker barcode (brand owner): no item label. `
    : ''
  return `${first}Box labels come from Amazon after booking; box content goes by API (2D barcode only as fallback).`
}

/* ── printed ──────────────────────────────────────────────────────────────────────────────────── */

/** The boxes as a person counts them: 1…n over the plan's shipments, as the Boxes section and the Heavy labels number them. */
export interface LabelBox { boxId: string; n: number; words: string; heavy: boolean }
export function labelBoxes(plan: Pick<FbaPlanView, 'shipments'>, view: Pick<FbaLabelsView, 'heavyBoxes'> | null): LabelBox[] {
  const heavy = new Set((view?.heavyBoxes ?? []).map((b) => b.ref))
  let n = 0
  return plan.shipments.flatMap((s) => s.boxes.map((b) => {
    n += 1
    const isHeavy = heavy.has(b.boxId)
    const kg = b.weightKg != null ? `${b.weightKg.toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg` : null
    return { boxId: b.boxId, n, heavy: isHeavy, words: [`Box ${n}`, s.destinationFc || null, b.boxId, kg, isHeavy ? 'Heavy' : null].filter(Boolean).join(' · ') }
  })).filter((b) => !!b.boxId)
}

/** "Boxes 5 and 6" from the Heavy labels' boxes. */
function heavyWords(view: Pick<FbaLabelsView, 'heavyBoxes'>): string | null {
  const names = view.heavyBoxes.map((b) => (b.boxNumber !== null ? String(b.boxNumber) : b.ref))
  if (!names.length) return null
  const joined = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]
  return `Heavy on top and side of ${names.length === 1 ? 'box' : 'boxes'} ${joined}`
}

/** The printed banner: "Printed 10:58 · 140 labels" + what to stick where. */
export function printedBanner(view: FbaLabelsView, printed: { at: string; labels: number }, now: number, timeZone = TIME_ZONE): { title: string; text: string } {
  const content = view.rows.find((r) => r.kind === 'BOX_CONTENT')
  return {
    title: `${printedAt(printed.at, now, timeZone)} · ${plural(printed.labels, 'label')}`,
    text: [
      ['Stick one box label on each box', heavyWords(view)].filter(Boolean).join('; ') + '.',
      content?.state === 'READY' && !/^2D/.test(content.words) ? 'Box content went by API.' : null,
    ].filter(Boolean).join(' '),
  }
}

/* ── the previews ─────────────────────────────────────────────────────────────────────────────── */

/** The first item label that carries an FNSKU known here (a new SKU's is Amazon's: nothing to draw yet). */
export function itemPreview(view: Pick<FbaLabelsView, 'items'>, titles: Readonly<Record<string, string>>): LabelLayout | null {
  const item = view.items.find((i) => i.source === 'LOCAL' && i.labels > 0 && i.fnsku)
  if (!item?.fnsku) return null
  return {
    name: `Item label ${item.sku}`, widthMm: 62, heightMm: 29,
    blocks: [{ kind: 'barcode', value: item.fnsku, heightMm: 9 }, { kind: 'text', text: titles[item.productId] ?? item.sku }, { kind: 'text', text: 'New' }],
  }
}

/** One box label: a heavy box when there is one (the board shows box 5), else the first. The real label is Amazon's PDF. */
export function boxPreview(view: Pick<FbaLabelsView, 'heavyBoxes'>, plan: Pick<FbaPlanView, 'shipments'>): LabelLayout | null {
  const heavy = new Set(view.heavyBoxes.map((b) => b.ref))
  const all = plan.shipments.flatMap((s) => s.boxes.map((b, i) => ({ s, b, i }))).filter((x) => !!x.b.boxId)
  const pick = all.find((x) => heavy.has(x.b.boxId)) ?? all[0]
  if (!pick) return null
  const { s, b, i } = pick
  const contents = b.items.map((x) => `${x.msku} × ${x.quantity}`).join(', ')
  const kg = b.weightKg != null ? `${b.weightKg.toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg` : null
  return {
    name: `Box label ${b.boxId}`, widthMm: 100, heightMm: 52,
    blocks: [
      { kind: 'row', blocks: [{ kind: 'text', text: `FBA · ${s.destinationFc || '—'}`, size: 'md', bold: true }, { kind: 'text', text: `Box ${i + 1} of ${s.boxes.length}`, size: 'md', align: 'end' }] },
      { kind: 'barcode', value: b.boxId, heightMm: 14 },
      ...(contents ? [{ kind: 'text' as const, text: contents, size: 'md' as const }] : []),
      ...(kg ? [{ kind: 'text' as const, text: [kg, heavy.has(b.boxId) ? 'HEAVY' : null].filter(Boolean).join(' · '), size: 'md' as const }] : []),
    ],
  }
}
