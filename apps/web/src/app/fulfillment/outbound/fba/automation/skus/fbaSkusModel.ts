/**
 * Outbound › FBA automation › SKU settings (`/fulfillment/outbound/fba/automation/skus`, plan U12 PR 2; boards
 * F03FbaSkuSettings, F04FbaCalculator) — the pure part: the address (`?q=&calc=&market=`), the rows, the calculator's
 * steps, the case-only / case + loose comparison, the CSV and the held reasons. Framework-free: the tests import it in Node.
 *
 * Today half only (plan D4): the numbers are the ONE read `GET /api/fulfillment/replenishment/fba`; the server runs the
 * shared R-14 maths (`@nexus/shared/fba-send-qty`). What this file works out beyond the server's own numbers (the target
 * at Amazon, the other packing, the cover once it all arrives) calls those same shared functions, imported, never
 * copied. Per-SKU settings (level, max FBA level, rounding, target cover) and the rules have no service yet: their
 * cells say "—" and every control that would save one is held "Coming later". Nothing here writes, least of all an FBA
 * quantity.
 */
import { fbaCover, fbaNeed, fbaPack, type FbaBand, type FbaPack, type FbaPackMode, type FbaSendSettings } from '@nexus/shared/fba-send-qty'
import type { CaseCount } from '@nexus/shared/stock-cases'
import type { Tone } from '@/design-system/primitives'

import type { TimeOptions } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { whenWords } from '../../../_lib/whenWords'
import { comingLater } from '../../../_lib/heldWords'
import { crossLinkHref } from '../../../_lib/outboundLinks'
import { outboundHref } from '../../../_lib/outboundRoutes'
import { BAND_TONE, BAND_WORDS, fbaNumbersOnRecord, productTitle, rowBand, stockReadWords, type FbaSkuAnswer, type FbaSkuRow } from '../fbaAutoModel'

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
const n0 = (n: number) => n.toLocaleString('en-GB')
const n1 = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const days = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} d`
/** A number with as many decimals as it needs (up to 4), so a product written out adds up. */
const fmt = (n: number) => String(Math.round(n * 1e4) / 1e4)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/* ── the address ──────────────────────────────────────────────────────────────────────────────── */

/** The page's own path (the FBA automation row's sub-page `/skus`, outboundRoutes.ts). */
export const SKUS_PATH = `${outboundHref('fbaAutomation')}/skus`

export interface SkusParams {
  /** The search box: SKU or name. */
  q: string
  /** The SKU whose numbers the calculator explains; null = closed. */
  calc: string | null
  /** The Amazon market "Amazon says" reads (two letters); null = the server's default. */
  market: string | null
}

const marketOf = (raw: string | null): string | null => {
  const m = (raw ?? '').trim().toUpperCase()
  return /^[A-Z]{2}$/.test(m) ? m : null
}

/** An address's state; anything unknown → its default. A SKU is kept as typed (the calculator says when it is unknown). */
export function parseSkusParams(query: string): SkusParams {
  const p = new URLSearchParams(query)
  const calc = (p.get('calc') ?? '').trim()
  return { q: (p.get('q') ?? '').trim(), calc: calc || null, market: marketOf(p.get('market')) }
}

/** The query after a change. Other keys stay. */
export function withSkusParams(current: string, change: Partial<SkusParams>): string {
  const next = new URLSearchParams(current)
  const set = (key: string, value: string | null | undefined) => (value ? next.set(key, value) : next.delete(key))
  if (change.q !== undefined) set('q', change.q.trim())
  if (change.calc !== undefined) set('calc', change.calc)
  if (change.market !== undefined) set('market', change.market)
  const q = next.toString()
  return q ? `?${q}` : ''
}

/** The calculator of one SKU (the home's Explain links here). */
export const calcHref = (sku: string, market?: string | null): string => {
  const m = marketOf(market ?? null)
  return `${SKUS_PATH}?calc=${encodeURIComponent(sku)}${m ? `&market=${m}` : ''}`
}

/** The market to read: the asked one only while the pool is not known or serves it. */
export const marketToRead = (asked: string | null, poolMarkets: readonly string[] | null): string | null =>
  asked && (!poolMarkets || poolMarkets.includes(asked)) ? asked : null

/* ── the read ─────────────────────────────────────────────────────────────────────────────────── */

/** Every FBA SKU (not only those under the reorder point); `market` for "Amazon says". */
export const skusRead = (market: string | null): string =>
  `/api/fulfillment/replenishment/fba${market ? `?market=${encodeURIComponent(market)}` : ''}`

/**
 * The inputs the server also sends per row (apps/api fba-send-qty.service.ts `FbaSendQtyRow`): the calculator shows
 * them in its equations. Optional: an older answer without them still shows the server's results.
 */
export interface CalcInputs {
  amazonInTransit: number | null
  markedShipped: number | null
  fromAvailable: number | null
  fromFreeSealed: CaseCount[]
  inOpenDraftsFromHere: number | null
  ownChannelsPerDay: number | null
}

export function calcInputs(row: FbaSkuRow): CalcInputs {
  const r = row as FbaSkuRow & Record<string, unknown>
  const sealed = Array.isArray(r.fromFreeSealed)
    ? (r.fromFreeSealed as unknown[]).flatMap((c): CaseCount[] => {
      const o = c as Record<string, unknown>
      const units = num(o?.unitsPerCase)
      const cases = num(o?.cases)
      return units !== null && cases !== null && units > 0 && cases > 0 ? [{ unitsPerCase: units, cases }] : []
    }).sort((a, b) => b.unitsPerCase - a.unitsPerCase)
    : []
  return {
    amazonInTransit: num(r.amazonInTransit),
    markedShipped: num(r.markedShipped),
    fromAvailable: num(r.fromAvailable),
    fromFreeSealed: sealed,
    inOpenDraftsFromHere: num(r.inOpenDraftsFromHere),
    ownChannelsPerDay: num(r.ownChannelsPerDay),
  }
}

/* ── the page's words ─────────────────────────────────────────────────────────────────────────── */

export const PAGE_COPY = {
  title: 'SKU settings',
  subtitle: 'Per SKU: the automation level, how far FBA may fill, the case size and how to round.',
  rules: 'Rules',
  exportCsv: 'Export CSV',
  customize: 'Customize',
  search: 'Search SKU or name',
  clear: 'Clear',
  explain: 'Explain the numbers',
  replenishment: 'Open in Replenishment R08',
  close: 'Close',
  changeRule: 'Change rule',
  choose: 'Choose',
} as const

/** The banner above the grid (the board's mode banner, Today words, with what is live since R-14). */
export const TODAY_BANNER = {
  title: 'Today: FBA available, FBA in transit, the cover and our send quantity are live',
  text: 'They come from the one shared send-quantity maths that Replenishment R08 also reads. Level, max FBA level, rounding and target cover per SKU are not saved anywhere yet: they show “—”, and every control that would change one is held. Amazon says is Amazon’s advice; a person types the Send qty in the draft.',
} as const

/** The held reasons, in the board's words. */
export const HELD = {
  edit: comingLater('FBA SKU settings (level, max FBA level, rounding, target cover) have no service yet, so nothing can be saved'),
  customize: comingLater('columns: the one Customize dialog of the grid'),
  level: comingLater('levels come with the rules: OFF, OBSERVE (dry run, log only), PROPOSE (a rule makes a draft)'),
  changeRule: comingLater('FBA rules have no service yet'),
  use: comingLater('the packing per SKU is not saved yet; the business’s FBA settings pack every SKU the same way'),
} as const

/** A per-SKU setting that does not exist yet: the cell's "—" and its tip. */
export const NOT_YET = { text: '—', tip: 'Coming later' } as const

/* ── the rows ─────────────────────────────────────────────────────────────────────────────────── */

export interface SkuSettingRow {
  id: string
  sku: string
  name: string
  /** The Product cell's first line: the product's title, else its SKU (`productTitle`); the SKU goes under it. */
  title: string
  /** The product's thumbnail; null → the DS Thumbnail's empty box. */
  image: string | null
  /** "12 per case · 3 sealed free" / "No sealed case free" (from the From warehouse, the read's own). */
  caseText: string
  caseTone: Tone
  available: string
  inTransit: string
  /** "stale, not counted" when Amazon's inbound is older than 48 h; '' otherwise. */
  inTransitSub: string
  open: string
  openSub: string
  speed: string
  amazonSays: string
  ours: string
  /** "due" / "nothing needed" / "skipped" / "capped by the warehouse". */
  oursSub: string
  cover: string
  coverTone: Tone
  bandWord: string
  /** The skip's or flag's full sentence; null when none. */
  why: string | null
  calcHref: string
}

const PACK_WORDS: Record<FbaPackMode, string> = { CASE_AND_LOOSE: 'Case + loose', CASE_ONLY: 'Case only', LOOSE_ONLY: 'Loose only' }
export const packWords = (mode: FbaPackMode): string => PACK_WORDS[mode]

export function caseText(sealed: readonly CaseCount[]): { text: string; tone: Tone } {
  if (!sealed.length) return { text: 'No sealed case free', tone: 'warning' }
  const free = sealed.reduce((n, c) => n + c.cases, 0)
  return { text: `${sealed.map((c) => `${c.unitsPerCase}`).join(' / ')} per case · ${plural(free, 'sealed free', 'sealed free')}`, tone: 'neutral' }
}

/** Stale Amazon inbound: none of it counted, or only its fresh rows (the result is above the units marked shipped). */
function staleWords(row: FbaSkuRow, markedShipped: number | null): string {
  if (!row.fbaInTransitStale) return ''
  return markedShipped !== null && row.fbaInTransit > markedShipped ? 'partly stale' : 'stale, not counted'
}

function oursSub(row: FbaSkuRow): string {
  if (row.skip) return 'skipped'
  if (!row.need) return 'nothing needed'
  if (row.limitedBy === 'WAREHOUSE') return 'capped by the warehouse'
  if (row.limitedBy === 'CASES') return 'whole cases only'
  return 'due'
}

export function skuSettingRow(row: FbaSkuRow, settings: FbaSendSettings): SkuSettingRow {
  const inputs = calcInputs(row)
  const band: FbaBand | null = rowBand(row, settings)
  const c = caseText(inputs.fromFreeSealed)
  return {
    id: row.productId,
    sku: row.sku,
    name: row.name ?? '',
    title: productTitle(row),
    image: row.thumbnailUrl ?? null,
    caseText: c.text,
    caseTone: c.tone,
    available: n0(row.fbaAvailable),
    inTransit: n0(row.fbaInTransit),
    inTransitSub: staleWords(row, inputs.markedShipped),
    open: n0(row.inOpenPlansOrDrafts),
    openSub: [row.inOpenPlans ? `plan ${n0(row.inOpenPlans)}` : '', row.inDrafts ? `draft ${n0(row.inDrafts)}` : ''].filter(Boolean).join(' + '),
    speed: row.speed ? n1(row.speed) : '—',
    amazonSays: row.amazonSays?.qty != null ? n0(row.amazonSays.qty) : '—',
    ours: row.skip || !row.ours ? '—' : n0(row.ours.units),
    oursSub: oursSub(row),
    cover: row.fbaCover === null ? '—' : days(row.fbaCover),
    coverTone: band ? BAND_TONE[band] : 'neutral',
    bandWord: band ? BAND_WORDS[band] : 'No Amazon sales',
    why: row.skip?.words ?? (row.flags.length ? row.flags.map((f) => f.words).join(' ') : null),
    calcHref: calcHref(row.sku),
  }
}

/** The rows the search keeps (SKU or name, any case), in the server's order (by SKU). */
export function skuSettingRows(answer: Pick<FbaSkuAnswer, 'rows' | 'settings'>, q: string): SkuSettingRow[] {
  const want = q.trim().toLowerCase()
  return answer.rows
    .filter((r) => !want || `${r.sku} ${r.name ?? ''}`.toLowerCase().includes(want))
    .map((r) => skuSettingRow(r, answer.settings))
}

export const countText = (n: number): string => plural(n, 'FBA SKU')
export const selectedText = (n: number, of: number): string => `Selected ${n} of ${countText(of)}`
export const editLabel = (n: number): string => `Edit ${n}…`

export function footText(answer: Pick<FbaSkuAnswer, 'pool' | 'truncated'> | null): string {
  const pool = answer ? `${answer.pool.code} pool` : 'FBA pool'
  return `${pool} · Ours = the shared send-quantity maths, now${answer?.truncated ? ' · Only the first 2,000 FBA SKUs are read' : ''}`
}

export const SKUS_EMPTY = { title: 'No FBA SKU', description: 'No product of this business is sold through FBA yet.' } as const
export const SKUS_NO_MATCH = (q: string) => ({ title: 'No SKU matches', description: `Nothing matches “${q}”. Clear the search to see every FBA SKU.` })

/* ── the CSV (Export CSV: the rows as filtered, built here, nothing sent) ─────────────────────── */

const CSV_HEAD = ['SKU', 'Name', 'Case size', 'FBA available', 'FBA in transit', 'In open plans / drafts', 'Amazon sales a day', 'Amazon says', 'Ours', 'FBA cover', 'Band']
/** A text cell a spreadsheet would run as a formula gets a leading ' (CSV injection); quotes where needed. */
const cell = (v: string): string => {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return /[",\n\r;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}
/** Numbers without the thousands comma, so a spreadsheet reads them as numbers. */
const plain = (v: string): string => (/^[\d,]+(\.\d+)?$/.test(v) ? v.replace(/,/g, '') : v)
/** A number cell stays a number; every other cell is text. */
const csvCell = (v: string): string => (/^[\d,]+(\.\d+)?$/.test(v) ? plain(v) : cell(v))

export function skusCsv(rows: readonly SkuSettingRow[]): string {
  const lines = rows.map((r) => [r.sku, r.name, r.caseText, r.available, r.inTransit, r.open, r.speed, r.amazonSays, r.ours, r.cover, r.bandWord].map(csvCell).join(','))
  return [CSV_HEAD.join(','), ...lines].join('\n')
}

export const csvName = (now = new Date()): string => `fba-sku-settings-${now.toISOString().slice(0, 10)}.csv`

/* ── the calculator (F04) ─────────────────────────────────────────────────────────────────────── */

export interface CalcStep {
  n: string
  label: string
  /** Where the number comes from (the small line under the label). */
  source: string
  equation: string
  result: string
  /** A step that needs a rule or a SKU setting: shown, with "Coming later". */
  later?: boolean
}

export interface CalcSide {
  mode: FbaPackMode
  title: string
  units: string
  equation: string
  after: string
  /** The business's FBA settings pack this way. */
  current: boolean
}

export interface CalcView {
  sku: string
  name: string
  /** The product's title, else its SKU (`productTitle`): the dialog's title. */
  title: string
  market: string
  amazonSays: string
  ours: string
  oursHint: string
  fromCode: string
  fromAvailable: string
  when: string
  nowLine: string
  steps: CalcStep[]
  sides: CalcSide[]
  skipped: string | null
}

const packText = (p: Pick<FbaPack, 'cases' | 'looseUnits' | 'units'>): string => {
  const parts = p.cases.map((c) => `${c.cases} × ${c.unitsPerCase}`).concat(p.looseUnits > 0 ? [`${p.looseUnits} loose`] : [])
  return parts.length ? `${parts.join(' + ')} = ${p.units}` : 'Nothing to pack'
}

/** The calculator's numbers for one SKU: every step from the read, the rest from the same shared functions. */
export function calcView(row: FbaSkuRow, answer: Pick<FbaSkuAnswer, 'settings' | 'settingsSource' | 'speedWindowDays' | 'generatedAt' | 'fbaSync' | 'from' | 'pool' | 'market'> & { rows?: readonly FbaSkuRow[] }, opts: TimeOptions = {}): CalcView {
  const s = answer.settings
  const i = calcInputs(row)
  const v = row.speed
  const a = row.fbaAvailable
  const t = row.fbaInTransit
  const open = row.inOpenPlansOrDrafts
  const window = answer.speedWindowDays
  const L = s.daysToAmazon
  const SD = s.safetyDays
  const C = s.targetCoverDays
  const total = L + SD + C
  // The target at Amazon: the shared need with nothing there, coming or planned (R-14's own rounding).
  const target = fbaNeed({ speed: v, available: 0, inTransit: 0, inPlansOrDrafts: 0, settings: s })
  const band = rowBand(row, s)
  const read = whenWords(answer.generatedAt, opts)
  // The same count the Status card uses (every SKU of the answer): when any SKU has FBA numbers, the stock was read at
  // some time, and this SKU's 0 may be a read 0 — "not read yet" would contradict the card (review 12-11).
  const stockRead = stockReadWords(answer.fbaSync, opts, fbaNumbersOnRecord(answer.rows ?? [row]))
  const kbDays = s.keepBackDays
  const capped = Math.min(row.need, row.warehouseFree)
  const steps: CalcStep[] = [
    {
      n: '1', label: 'Amazon sales a day', source: `Same speed as Replenishment · ${window}-day window`,
      equation: `${n0(Math.round(v * window))} Amazon FBA units in ${window} days, all pool markets (${answer.pool.markets.join(', ') || answer.pool.code}) ÷ ${window}`,
      result: n1(v),
    },
    { n: '2', label: 'FBA available', source: 'Amazon fulfillable', equation: `${answer.pool.code} pool, ${stockRead}`, result: n0(a) },
    {
      n: '3', label: 'FBA in transit', source: 'The bigger of Amazon’s and marked shipped, never the sum; plans and drafts never in it',
      equation: row.fbaInTransitStale
        ? i.amazonInTransit !== null && i.markedShipped !== null
          ? `max(Amazon shipped + receiving ${n0(i.amazonInTransit)} from fresh rows only, ${staleWords(row, i.markedShipped)}: rows older than 48 h not counted; marked shipped ${n0(i.markedShipped)})`
          : 'Amazon’s inbound is older than 48 h: not counted'
        : i.amazonInTransit !== null && i.markedShipped !== null
          ? `max(Amazon shipped + receiving ${n0(i.amazonInTransit)}, marked shipped ${n0(i.markedShipped)})`
          : t ? 'Shipped + receiving at Amazon' : 'Nothing on the way',
      result: n0(t),
    },
    {
      n: '4', label: 'FBA cover', source: `Critical ≤ ${days(L / 2)} · High ≤ ${days(L)} · reorder point ≤ ${days(L + SD)}`,
      equation: v ? `(${n0(a)} + ${n0(t)}) ÷ ${n1(v)} = ${n1((a + t) / v)} → ${row.fbaCover} days` : 'No Amazon sales in the window: no cover',
      result: row.fbaCover === null ? '—' : `${days(row.fbaCover)}${band ? ` · ${BAND_WORDS[band]}` : ''}`,
    },
    { n: '5', label: 'Trigger', source: 'A rule’s conditions', equation: 'No rule yet: today a person decides when to send', result: '—', later: true },
    {
      n: '6', label: 'Days to cover', source: `From the FBA settings (${answer.settingsSource === 'BUSINESS' ? 'saved for this business' : 'the defaults'}); a SKU’s own target cover comes later`,
      equation: `${L} to Amazon + ${SD} safety + ${C} target cover`, result: days(total),
    },
    { n: '7', label: 'Target at Amazon', source: '', equation: `${fmt(v)} × ${total} = ${fmt(v * total)} → rounded up`, result: n0(target) },
    {
      n: '8', label: 'In open plans / drafts', source: 'Not shipped yet; taken off the need, not added to cover',
      equation: open ? [row.inOpenPlans ? `${n0(row.inOpenPlans)} in open plans` : '', row.inDrafts ? `${n0(row.inDrafts)} in drafts` : ''].filter(Boolean).join(' + ') : 'None',
      result: n0(open),
    },
    { n: '9', label: 'Need', source: 'Once per SKU for the pool', equation: `max(0, ${n0(target)} − ${n0(a)} − ${n0(t)} − ${n0(open)})`, result: n0(row.need) },
    {
      n: '10', label: 'Warehouse free', source: `Keep-back: own channels a day × ${kbDays} d`,
      equation: i.fromAvailable !== null && i.inOpenDraftsFromHere !== null
        ? `${answer.from.code} ${n0(i.fromAvailable)} available − ${n0(i.inOpenDraftsFromHere)} in open drafts − ${n0(row.keepBack)} keep-back${i.ownChannelsPerDay !== null ? ` (${n1(i.ownChannelsPerDay)} a day × ${kbDays} d)` : ''}`
        : `${answer.from.code} available − open drafts − ${n0(row.keepBack)} keep-back`,
      result: n0(row.warehouseFree),
    },
    {
      n: '11', label: 'Caps', source: 'Max FBA level and most per run come with SKU settings and rules',
      equation: `min(need ${n0(row.need)}, free ${n0(row.warehouseFree)})`, result: n0(capped),
    },
    {
      n: '12', label: `Pack · ${packWords(s.packMode)}`, source: row.skip ? '' : 'Ours = the Send qty a person can type in the draft',
      equation: row.skip ? row.skip.words : row.ours ? packText(row.ours) : 'Nothing to pack',
      result: row.ours && !row.skip ? n0(row.ours.units) : '—',
    },
  ]

  // A skipped SKU gets no packing: the panel says why instead. Loose only shows only when it is the business's setting.
  const modes: FbaPackMode[] = s.packMode === 'LOOSE_ONLY' ? ['CASE_ONLY', 'CASE_AND_LOOSE', 'LOOSE_ONLY'] : ['CASE_ONLY', 'CASE_AND_LOOSE']
  const sides: CalcSide[] = row.skip ? [] : modes.map((mode) => {
    const p = fbaPack({ need: row.need, cap: row.warehouseFree, freeSealed: i.fromFreeSealed, packMode: mode, rounding: s.rounding })
    const after = v ? fbaCover({ available: a + open + p.units, inTransit: t, speed: v }) : null
    return {
      mode,
      title: `${packWords(mode)}${s.packMode === mode ? ' · FBA settings' : ''}`,
      units: plural(p.units, 'unit'),
      equation: mode === 'CASE_ONLY' && !i.fromFreeSealed.length && row.need > 0 ? 'No sealed case free at the From warehouse' : packText(p),
      after: after === null ? '' : `FBA cover once all arrives: (${n0(a)} + ${n0(t)} + ${n0(open)} in plans / drafts + ${n0(p.units)}) ÷ ${n1(v)} = ${days(after)}`,
      current: s.packMode === mode,
    }
  })

  return {
    sku: row.sku,
    name: row.name ?? '',
    title: productTitle(row),
    market: row.amazonSays?.market ?? answer.market,
    amazonSays: row.amazonSays?.qty != null ? n0(row.amazonSays.qty) : '—',
    ours: row.ours && !row.skip ? n0(row.ours.units) : '—',
    oursHint: row.skip ? 'skipped' : 'now, step 12',
    fromCode: answer.from.code,
    fromAvailable: i.fromAvailable !== null ? n0(i.fromAvailable) : '—',
    when: `Now, with today’s open plans and drafts counted · worked out ${read} · ${stockRead}`,
    nowLine: row.inDrafts ? `In open drafts: ${plural(row.inDrafts, 'unit')}. A draft holds no stock; its units are taken off the need.` : 'In no open draft.',
    steps,
    sides,
    skipped: row.skip?.words ?? null,
  }
}

/**
 * The calculator's title (board F04 "How many to send · <title> · <variant>"): the product's title (`productTitle`;
 * the read sends no variant of its own, so it shows only when the name carries it); nothing read yet → the words alone.
 */
export const calcTitle = (title: string | null): string => (title ? `How many to send · ${title}` : 'How many to send')
/** The unknown SKU's words. */
export const unknownSku = (sku: string): string => `No FBA SKU “${sku}” in this read. It may not be sold through FBA, or its SKU changed.`

/** The use button's words for the chosen packing. */
export const useLabel = (side: CalcSide | null): string => !side ? 'Use this' : side.units === '0 units' ? `Save ${packWords(side.mode)} for this SKU` : `Use ${packWords(side.mode)} · ${side.units.replace(/ units?$/, '')}`

export const REPLENISHMENT_HREF = crossLinkHref('replenishFba')
export const RULES_HREF = outboundHref('fbaAutomation')

/* ── keys ─────────────────────────────────────────────────────────────────────────────────────── */

export interface KeyHintLine { keyLabel: string; label: string }
export const KEY_HINTS: readonly KeyHintLine[] = [
  { keyLabel: '/', label: 'Search' },
  { keyLabel: 'j', label: 'Next row' },
  { keyLabel: 'k', label: 'Previous row' },
  { keyLabel: 'x', label: 'Tick the row' },
  { keyLabel: 'Enter', label: 'Explain' },
  { keyLabel: 'Esc', label: 'Clear the ticks' },
]
