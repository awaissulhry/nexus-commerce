/**
 * Outbound › FBA send window — step 3 "Pack & weigh" (FBA v3 FW-30, boards F52FbaSendPackWeigh + F52 phone). Pure and
 * tested. The rules and words are the server's (`@nexus/shared/fba-packing`, FB-15 packing station); this file only
 * reads its answer and lays it out:
 *
 *   packing   the box being packed (Box 9 of 15 · SKU · case of 6), what is scanned of the plan's box, the size and the
 *             weight to close it with; the strip "8 of 15 boxes packed · 135 of 217 units scanned"; the differences
 *             from the plan; the box list (Box · Contents · Plan kg · Weighed · Size cm · Photos · State).
 *   review    every box closed: Boxes packed · Units · Weighed total · Photos · Must fix, and one row per difference or
 *             must-fix (Box · Real · What happens · State) before "Send the boxes to Amazon".
 *
 * Nothing here adds a number the server did not send, and nothing names a route (the keyed routes are named only in
 * SendPackWeigh.tsx, which sends them through sendCommand).
 */
import { FBA_BOX_RULES } from '@nexus/shared/fba-cartons'
import type { FbaPlanBoxRow, FbaPlanStepEntry } from '@nexus/shared/fba-send'
import {
  boxLimitProblems, type FbaPackedBoxItem, type FbaPackedBoxState, type FbaPackingContentMode, type FbaPackingProblem,
  type FbaPlanDifference, type FbaPlannedBox, type FbaWeightSource,
} from '@nexus/shared/fba-packing'

import { amountError, typedAmount } from '@/lib/typed-money'
import { timeOrDay } from './sendFrameModel'

/* ── the read (GET …/boxes, FbaPackingView) ───────────────────────────────────────────────────── */

export interface PackedBox {
  id: string
  boxNumber: number
  packingGroupId: string | null
  contents: FbaPackedBoxItem[]
  units: number
  lengthCm: number | null
  widthCm: number | null
  heightCm: number | null
  weightKg: number | null
  weightSource: FbaWeightSource | null
  weightVerified: boolean
  heavy: boolean
  photos: number
  state: FbaPackedBoxState
  stateWords: string
  /** The session's login: never shown. `packedByName` is the person's display name (FB-21), null = none in Nexus. */
  packedBy: string
  packedByName?: string | null
  packedAt: string | null
  version: number
  planned: FbaPlannedBox | null
  createdAt: string
  updatedAt: string
}

/** A difference from the plan and whether a person accepted it (FW-30). `open` = Send waits for a person. */
export interface PackingDifference extends FbaPlanDifference {
  boxId: string
  accepted: { at: string; byName: string | null } | null
  open: boolean
}

export interface PackingException { code: string; title?: string; words: string }

export interface PackingView {
  planId: string
  planStatus: string
  amazonPlanId: string | null
  contentMode: FbaPackingContentMode
  contentWords: string
  boxes: PackedBox[]
  plannedBoxes: number
  /** FB-21: the plan's boxes nobody opened yet (contents, plan kg, size). */
  unopenedBoxes: FbaPlanBoxRow[]
  totals: { boxes: number; closed: number; units: number; plannedUnits: number; weightKg: number; plannedWeightKg: number }
  differences: PackingDifference[]
  mustFix: FbaPackingProblem[]
  exceptions: PackingException[]
  canSend: boolean
  writesOn: boolean
  words: string
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** The server's sentence of a refusal, or "<what> (HTTP n)". */
export function serverSentence(body: unknown, status: number, what: string): string {
  const said = isObj(body) && typeof body.error === 'string' && body.error.trim() ? body.error.trim() : null
  return said ?? `${what} (HTTP ${status})`
}

export function readPacking(status: number, body: unknown): { ok: true; view: PackingView } | { ok: false; message: string } {
  if (status >= 200 && status < 300 && isObj(body) && Array.isArray(body.boxes) && isObj(body.totals)) {
    const v = body as unknown as PackingView
    return {
      ok: true,
      view: {
        ...v,
        boxes: [...v.boxes].sort((a, b) => a.boxNumber - b.boxNumber),
        unopenedBoxes: Array.isArray(v.unopenedBoxes) ? v.unopenedBoxes : [],
        differences: Array.isArray(v.differences) ? v.differences : [],
        mustFix: Array.isArray(v.mustFix) ? v.mustFix : [],
        exceptions: Array.isArray(v.exceptions) ? v.exceptions : [],
      },
    }
  }
  return { ok: false, message: serverSentence(body, status, 'The boxes could not be read') }
}

/* ── words ────────────────────────────────────────────────────────────────────────────────────── */

export const PACK_COPY = {
  scan: 'Scan an item, a box label, or type a SKU',
  scale: 'Scale · not connected',
  /** NEED F/DS: no USB or Bluetooth scale reaches the web yet; the weight is typed (WEIGHT_UNVERIFIED on send). */
  scaleHeld: 'Coming later: no scale is connected to Nexus yet. Type the weight.',
  typeWeight: 'Type the weight',
  weight: 'Weight',
  size: 'Size (from the template; change if the box differs)',
  photos: 'Photos · kept as proof for a claim',
  photoSlots: ['Open box', 'Closed', 'Label on'] as const,
  fcLater: 'FC set at Placement',
  showThem: 'Show them',
  hideThem: 'Hide them',
  closeBox: (n: number) => `Close box ${n}`,
  closeShort: (units: number, short: number) => `Close with ${units} (${short} short)`,
  openBox: (n: number) => `Open box ${n}`,
  openNext: 'Open a box',
  reopen: 'Reopen a box',
  reopenOne: (n: number) => `Reopen box ${n}`,
  takeOver: 'Take it over',
  send: 'Send the boxes to Amazon',
  sendNote: 'The weighed boxes go to Amazon (sizes, weights, contents). Changing a box later means asking Amazon for placement again.',
  undoScan: 'Undo the scan',
  goTo: (n: number) => `Go to box ${n}`,
  wrongTitle: 'Scanned a wrong item',
  readFailed: 'The boxes could not be read',
  noBox: 'No box is open: open the next one to pack it.',
  tryAgain: 'Try again',
  reviewTitle: 'Now · check the differences',
  packTitle: 'Now · pack and weigh',
  reviewColumns: ['Box', 'Real', 'What happens', 'State'] as const,
  boxColumns: ['Box', 'Contents', 'Plan kg', 'Weighed', 'Size cm', 'Photos', 'State'] as const,
  accept: 'Accept',
  acceptOne: (n: number) => `Accept the difference of box ${n}`,
  sendAskTitle: 'Send the boxes to Amazon?',
  sendAccept: 'A person accepts these for this send:',
} as const

const n0 = (n: number) => Math.round(n).toLocaleString('en-GB')
const n1 = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
/** A size or weight as typed: "62", "8.21" (no trailing zeros). */
const typed = (n: number, places = 1) => (Math.round(n * 10 ** places) / 10 ** places).toLocaleString('en-GB', { maximumFractionDigits: places, useGrouping: false })
const plural = (n: number, one: string, many = `${one}s`) => `${n0(n)} ${n === 1 ? one : many}`

/* ── the box being packed ─────────────────────────────────────────────────────────────────────── */

/** The box the card shows: the chosen number when that box exists, else the first open one; null = none open. */
export function currentBox(view: PackingView | null, chosen: number | null): PackedBox | null {
  if (!view) return null
  if (chosen !== null) {
    const pick = view.boxes.find((b) => b.boxNumber === chosen)
    if (pick) return pick
  }
  return view.boxes.find((b) => b.state === 'OPEN') ?? null
}

/** How many boxes this send has: the plan's, or (a draft) the cartons worked out, or the real ones so far. */
export function boxesOf(view: PackingView, expected = 0): number {
  return Math.max(view.plannedBoxes, expected, view.boxes.length, ...view.boxes.map((b) => b.boxNumber))
}

/** The next box number to open: the first number of the plan with no real box, else one past the last. */
export function nextBoxNumber(view: PackingView, expected = 0): number {
  const taken = new Set(view.boxes.map((b) => b.boxNumber))
  const of = boxesOf(view, expected)
  for (let n = 1; n <= of; n++) if (!taken.has(n)) return n
  return of + 1
}

/** "case of 6" · "mixed" · null (no plan box). */
export function caseWords(planned: FbaPlannedBox | null): string | null {
  if (!planned) return null
  if (planned.kind === 'case' && planned.items.length === 1) return `case of ${planned.items[0].quantity}`
  return 'mixed'
}

/** "Box 9 of 15 · XAVIA-HLM-WHT-M · case of 6". */
export function boxTitle(box: PackedBox, of: number): string {
  const skus = box.planned?.items.map((i) => i.msku) ?? box.contents.map((c) => c.sku)
  const what = skus.length === 1 ? skus[0] : skus.length > 1 ? `${skus.length} SKUs` : null
  return [of >= box.boxNumber ? `Box ${box.boxNumber} of ${of}` : `Box ${box.boxNumber}`, what, caseWords(box.planned)].filter(Boolean).join(' · ')
}

export interface ScanProgress { done: number; of: number | null; short: number; words: string }

/** "5 of 6 XAVIA-HLM-WHT-M scanned" — the plan's box against what is in it. */
export function scanProgress(box: PackedBox): ScanProgress {
  const of = box.planned ? box.planned.items.reduce((s, i) => s + i.quantity, 0) : null
  const done = box.units
  const what = box.planned && box.planned.items.length === 1 ? box.planned.items[0].msku : 'units'
  const words = of === null ? `${plural(done, 'unit')} scanned` : `${n0(done)} of ${n0(of)} ${what} scanned`
  return { done, of, short: of !== null && of > done ? of - done : 0, words }
}

/* ── closing a box: size and weight ───────────────────────────────────────────────────────────── */

export interface CloseForm { lengthCm: string; widthCm: string; heightCm: string; weightKg: string }

/** The card's fields: the box's own size, else the plan's (the template); the weight as weighed. */
export function closeForm(box: PackedBox): CloseForm {
  const side = (own: number | null, plan: number | undefined) => (own !== null ? typed(own) : plan !== undefined ? typed(plan) : '')
  return {
    lengthCm: side(box.lengthCm, box.planned?.lengthCm),
    widthCm: side(box.widthCm, box.planned?.widthCm),
    heightCm: side(box.heightCm, box.planned?.heightCm),
    weightKg: box.weightKg !== null ? typed(box.weightKg, 2) : '',
  }
}

/** null for an empty field; NaN when it is no number, or one that reads two ways ("1.200"). */
const parse = (raw: string): number | null => { const n = typedAmount(raw); return n === undefined ? NaN : n }

export interface CloseCheck {
  errors: Partial<Record<keyof CloseForm, string>>
  /** The PATCH body (version, size, a typed weight when it changed, close); null while a field is wrong. */
  body: Record<string, unknown> | null
  /** Over a limit (63.5 cm a side, 23 kg; a one-unit box may be bigger): the server refuses it; said first. */
  limit: string | null
  heavy: boolean
  kg: number | null
}

export function closeCheck(box: PackedBox, form: CloseForm, opts: { close?: boolean } = {}): CloseCheck {
  const errors: CloseCheck['errors'] = {}
  const sides = (['lengthCm', 'widthCm', 'heightCm'] as const).map((k) => {
    const v = parse(form[k])
    if (v === null) errors[k] = 'Type the size'
    else if (Number.isNaN(v) || v <= 0 || v > 999) errors[k] = amountError(form[k], 'A number above 0, at most 999') ?? 'A number above 0, at most 999'
    return v
  })
  const kg = parse(form.weightKg)
  if (kg !== null && (Number.isNaN(kg) || kg <= 0 || kg > 1500)) errors.weightKg = amountError(form.weightKg, 'A number above 0, at most 1,500') ?? 'A number above 0, at most 1,500'
  const okKg = kg !== null && !errors.weightKg ? Math.round(kg * 100) / 100 : null
  const [l, w, h] = sides.map((v) => (typeof v === 'number' && !Number.isNaN(v) ? Math.round(v * 10) / 10 : null))
  const limit = boxLimitProblems({ boxNumber: box.boxNumber, lengthCm: l, widthCm: w, heightCm: h, weightKg: okKg, units: box.units })[0]?.words ?? null
  if (Object.keys(errors).length) return { errors, body: null, limit, heavy: false, kg: okKg }
  const body: Record<string, unknown> = { version: box.version }
  if (l !== box.lengthCm) body.lengthCm = l
  if (w !== box.widthCm) body.widthCm = w
  if (h !== box.heightCm) body.heightCm = h
  // A weight already on the box (a scale reading) is never sent again as typed.
  if (okKg !== null && okKg !== box.weightKg) body.weight = { kg: okKg, source: 'TYPED' }
  if (opts.close) body.close = true
  return { errors, body, limit, heavy: okKg !== null && okKg > FBA_BOX_RULES.heavyOverKg, kg: okKg }
}

/** "8.2 of 23 kg" (the weight bar). */
export function kgOfLimit(kg: number | null): { words: string; percent: number } {
  const max = FBA_BOX_RULES.maxKg
  if (kg === null) return { words: `— of ${max} kg`, percent: 0 }
  return { words: `${n1(kg)} of ${max} kg`, percent: Math.max(0, Math.min(100, Math.round((kg / max) * 100))) }
}

/** Why "Close box 9" waits (or null): a wrong field, over a limit, nothing in it, or short of the plan's box. */
export function closeHeld(box: PackedBox | null, check: CloseCheck | null, progress: ScanProgress | null): string | null {
  if (!box) return PACK_COPY.noBox
  if (box.state !== 'OPEN') return `Box ${box.boxNumber} is closed`
  if (box.units === 0) return `Box ${box.boxNumber} is empty: scan what is in it first`
  if (!check?.body) return 'Type the size of the box first'
  if (check.limit) return check.limit
  if (progress && progress.short > 0) return `${progress.words}: scan ${progress.short} more, or ${PACK_COPY.closeShort(progress.done, progress.short)}`
  return null
}

/* ── the strip, the differences, the box list ─────────────────────────────────────────────────── */

export interface PackStrip { packed: number; of: number; words: string; units: string }

/** "8 of 15 boxes packed" · "135 of 217 units scanned". */
export function packStrip(view: PackingView, expected = 0): PackStrip {
  const of = boxesOf(view, expected)
  const packed = view.boxes.filter((b) => b.packedAt).length
  return {
    packed, of,
    words: `${n0(packed)} of ${plural(of, 'box', 'boxes')} packed`,
    units: `${n0(view.totals.units)} of ${n0(view.totals.plannedUnits)} units scanned`,
  }
}

/** "2 differences from the plan" + the server's sentences. null = none. */
export function differencesBanner(view: PackingView): { title: string; text: string } | null {
  if (!view.differences.length) return null
  const text = view.differences.map((d) => d.words).join('. ')
  return { title: `${plural(view.differences.length, 'difference')} from the plan`, text: `${text}. Amazon gets the weighed boxes, not the plan.` }
}

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'
export interface BoxRow {
  id: string
  n: number
  contents: string
  planKg: string
  weighed: string
  size: string
  photos: string
  state: { words: string; tone: Tone }
  current: boolean
}

const sizeWords = (l: number | null | undefined, w: number | null | undefined, h: number | null | undefined) =>
  l != null && w != null && h != null ? `${typed(l)} × ${typed(w)} × ${typed(h)}` : '—'

function contentsWords(items: ReadonlyArray<{ sku: string; units: number }>): string {
  if (!items.length) return '—'
  const list = items.map((i) => `${i.sku} × ${i.units}`).join(' + ')
  return items.length > 1 ? `Mixed · ${list}` : list
}

/** Every box of the send in number order: the real ones, and the plan's numbers not opened yet ("To pack"). */
export function boxRows(view: PackingView, opts: { current: number | null; expected?: number }): BoxRow[] {
  const of = boxesOf(view, opts.expected ?? 0)
  const byNo = new Map(view.boxes.map((b) => [b.boxNumber, b]))
  const toPack = new Map(view.unopenedBoxes.map((b) => [b.boxNumber, b]))
  const weightDiff = new Map(view.differences.filter((d) => d.kind === 'WEIGHT').map((d) => [d.boxNumber, d]))
  const rows: BoxRow[] = []
  for (let n = 1; n <= of; n++) {
    const b = byNo.get(n)
    if (!b) {
      const p = toPack.get(n)
      rows.push({
        id: `todo-${n}`, n, contents: contentsWords((p?.contents ?? []).map((c) => ({ sku: c.sku ?? c.msku ?? '—', units: c.units }))),
        planKg: p && p.planKg !== null ? n1(p.planKg) : '—', weighed: '—', size: sizeWords(p?.lengthCm, p?.widthCm, p?.heightCm), photos: '—',
        state: { words: 'To pack', tone: 'neutral' }, current: false,
      })
      continue
    }
    const items = b.contents.length ? b.contents.map((c) => ({ sku: c.sku, units: c.units })) : (b.planned?.items ?? []).map((i) => ({ sku: i.msku, units: i.quantity }))
    let state: BoxRow['state'] = { words: b.stateWords, tone: b.state === 'OPEN' ? 'info' : b.state === 'CHANGED' ? 'warning' : b.state === 'SENT' ? 'neutral' : 'success' }
    const diff = weightDiff.get(n)
    if (diff && b.state !== 'OPEN' && b.weightKg !== null && b.planned) {
      const d = Math.round((b.weightKg - b.planned.weightKg) * 10) / 10
      state = { words: `${d > 0 ? '+' : '−'}${n1(Math.abs(d))} kg`, tone: 'warning' }
    }
    rows.push({
      id: b.id, n, contents: contentsWords(items),
      planKg: b.planned ? n1(b.planned.weightKg) : '—',
      weighed: b.weightKg !== null ? n1(b.weightKg) : '—',
      size: sizeWords(b.lengthCm ?? b.planned?.lengthCm, b.widthCm ?? b.planned?.widthCm, b.heightCm ?? b.planned?.heightCm),
      photos: b.photos ? String(b.photos) : '—',
      state,
      current: opts.current === n,
    })
  }
  return rows
}

/* ── review: every box closed ─────────────────────────────────────────────────────────────────── */

/** Every box of the send is closed (none open, none to pack). */
export function allClosed(view: PackingView | null, expected = 0): boolean {
  if (!view || !view.boxes.length) return false
  return view.boxes.every((b) => !!b.packedAt) && view.boxes.length >= boxesOf(view, expected)
}

export interface ReviewMetric { label: string; value: string; hint: string; tone: Tone }

/** Boxes packed 15 of 15 · Units 216 of 217 (1 short · box 9) · Weighed total 180.1 kg (plan 177.2 · +2.9) · Photos 45 · Must fix 1. */
export function reviewMetrics(view: PackingView, expected = 0): ReviewMetric[] {
  const of = boxesOf(view, expected)
  const t = view.totals
  const short = t.plannedUnits - t.units
  const shortBoxes = [...new Set(view.differences.filter((d) => d.kind === 'UNITS').map((d) => d.boxNumber))]
  const delta = Math.round((t.weightKg - t.plannedWeightKg) * 10) / 10
  const photos = view.boxes.reduce((s, b) => s + b.photos, 0)
  const per = view.boxes.length && view.boxes.every((b) => b.photos === view.boxes[0].photos) ? view.boxes[0].photos : null
  return [
    { label: 'Boxes packed', value: `${n0(t.closed)} of ${n0(of)}`, hint: '', tone: t.closed < of ? 'warning' : 'neutral' },
    {
      label: 'Units', value: `${n0(t.units)} of ${n0(t.plannedUnits)}`,
      hint: short > 0 ? [`${n0(short)} short`, shortBoxes.length ? `box ${shortBoxes.join(', ')}` : null].filter(Boolean).join(' · ') : short < 0 ? `${n0(-short)} over` : '',
      tone: short !== 0 ? 'warning' : 'neutral',
    },
    {
      label: 'Weighed total', value: `${n1(t.weightKg)} kg`,
      hint: t.plannedWeightKg > 0 ? `plan ${n1(t.plannedWeightKg)} · ${delta >= 0 ? '+' : '−'}${n1(Math.abs(delta))}` : '',
      tone: 'neutral',
    },
    { label: 'Photos', value: n0(photos), hint: per ? `${per} a box` : '', tone: 'neutral' },
    { label: 'Must fix', value: n0(view.mustFix.length), hint: view.mustFix[0]?.words ?? '', tone: view.mustFix.length ? 'danger' : 'neutral' },
  ]
}

export interface ReviewRow {
  id: string
  box: string
  real: string
  what: string
  state: { words: string; tone: Tone }
  /** "Marco Bianchi · 15 Dec 10:42" under Accepted; '' = nobody to name. */
  who: string
  /** The difference an Accept button takes; null = nothing to accept. */
  accept: PackingDifference | null
}

const acceptedAt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/Rome' })
/** A difference's state: accepted by a person, waiting for one, or with Amazon as it is. */
function differenceState(d: PackingDifference): Pick<ReviewRow, 'state' | 'who' | 'accept'> {
  if (d.accepted) return { state: { words: 'Accepted', tone: 'success' }, who: [d.accepted.byName, acceptedAt.format(new Date(d.accepted.at)).replace(',', '')].filter(Boolean).join(' · '), accept: null }
  return d.open ? { state: { words: 'To accept', tone: 'warning' }, who: '', accept: d } : { state: { words: 'Sent', tone: 'neutral' }, who: '', accept: null }
}

const WHAT: Readonly<Record<FbaPlanDifference['kind'], string>> = {
  WEIGHT: 'Amazon gets the weighed box, not the plan',
  HEAVY: 'Heavy label added to the print run',
  UNITS: 'Amazon gets the units in the box, not the plan',
}

/** One row per difference (a person accepts it, or reopens the box) and per must-fix (it blocks Send), in box order. */
export function reviewRows(view: PackingView): ReviewRow[] {
  const strip = (words: string, n: number | null) => (n === null ? words : words.replace(new RegExp(`^Box ${n}:? `), ''))
  const rows: Array<ReviewRow & { n: number }> = [
    ...view.differences.map((d, i) => ({
      id: `d${i}`, n: d.boxNumber, box: `Box ${d.boxNumber}`, real: strip(d.words, d.boxNumber), what: WHAT[d.kind], ...differenceState(d),
    })),
    ...view.mustFix.map((p, i) => ({
      id: `m${i}`, n: p.boxNumber ?? Number.MAX_SAFE_INTEGER, box: p.boxNumber === null ? 'All' : `Box ${p.boxNumber}`, real: strip(p.words, p.boxNumber),
      what: 'Fix it before Send', state: { words: 'Must fix', tone: 'danger' as Tone }, who: '', accept: null,
    })),
  ]
  return rows.sort((a, b) => a.n - b.n).map(({ n: _n, ...r }) => r)
}

/** "216 units · 15 boxes · 180.1 kg". */
export function reviewFooter(view: PackingView): string {
  return `${plural(view.totals.units, 'unit')} · ${plural(view.boxes.length, 'box', 'boxes')} · ${n1(view.totals.weightKg)} kg`
}

/** Why "Send the boxes to Amazon" waits, in the server's words (the plan not at Amazon yet, a must-fix, a difference to accept). */
export function sendHeld(view: PackingView | null): string | null {
  if (!view) return 'Reading the boxes…'
  if (view.canSend) return null
  return view.mustFix[0]?.words ?? view.words
}

/* ── answers ──────────────────────────────────────────────────────────────────────────────────── */

/** A scan the plan puts in another box (409/400 WRONG_BOX): "Not in box 9" · "GALE-JKT-GRY-M belongs in boxes 1–4." · 4. */
export function wrongScan(body: unknown): { title: string; text: string; goTo: number | null } | null {
  if (!isObj(body) || body.code !== 'WRONG_BOX' || typeof body.error !== 'string') return null
  const words = body.error
  const at = words.indexOf(': ')
  const title = at > 0 ? words.slice(0, at) : 'Not in this box'
  const text = at > 0 ? words.slice(at + 2) : words
  const m = /belongs in box(?:es)? (\d+)/.exec(words)
  return { title, text: `${text.charAt(0).toUpperCase()}${text.slice(1)}. Put it aside: nothing was added.`, goTo: m ? Number(m[1]) : null }
}

/** Someone else packs it (409 LOCKED): the server's sentence; the person may take it over. */
export const isLocked = (body: unknown): boolean => isObj(body) && body.code === 'LOCKED'
/** The version read is old (409 CONFLICT): read the boxes again. */
export const isConflict = (body: unknown): boolean => isObj(body) && body.code === 'CONFLICT'

/**
 * The rail's note under Pack & weigh: "since 09:58 · Marco" (the first box opened, and who opened it). No display name in
 * Nexus = the time alone, never the login (`packedBy`).
 */
export function packingSince(view: PackingView | null, now: number, timeZone = 'Europe/Rome'): string | null {
  if (!view || !view.boxes.length) return null
  const first = [...view.boxes].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))[0]
  return [`since ${timeOrDay(first.createdAt, now, timeZone)}`, first.packedByName].filter(Boolean).join(' · ')
}

/** FW-30: Amazon is making, or made, the placement options: the real boxes can still go, and new options follow. */
export const REWEIGH_STATUSES: readonly string[] = ['PLACING', 'QUOTING', 'WAITING_FOR_CHOICE']

/**
 * The station is the plan's Now: a draft on step 3, a plan before its pick when the person opened it ("Pack & weigh"), or a
 * plan at BOXES whose real boxes are not all with Amazon yet. Until the
 * boxes are read (or when the read failed) the plan's own steps tell: the runner writes a BOXES step when it sends them, so
 * without one nothing is with Amazon and the window never says it waits for it.
 */
export function stationShown(status: string, view: PackingView | null, draftOnPack: boolean, asked = false, steps: ReadonlyArray<Pick<FbaPlanStepEntry, 'step' | 'result'>> = []): boolean {
  if (status === 'DRAFT') return draftOnPack
  if (REWEIGH_STATUSES.includes(status)) return asked
  if (status !== 'BOXES') return false
  if (!view) return !steps.some((e) => e.step === 'BOXES' && e.result !== 'FAILED')
  return view.boxes.some((b) => b.state !== 'SENT')
}
