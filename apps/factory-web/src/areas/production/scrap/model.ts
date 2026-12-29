import type { Tone } from '@nexus/ui/primitives'
// F-PR-02: the production pages' one customer filter.
import { PARTY_KEY, partyTerm } from '../_shared/customer/model'
import { isApiError, issuePath } from '../../../lib/api/errors'
import type { Replacement } from '../cutting/api'
import { DOWNGRADE_REASON_WORDS, isDowngradeReason } from '@nexus/factory-domain/production/repair/rules'
import type { Downgrade, DowngradeAsk, DowngradeOptions, RecutAsk, RecutLot, RecutOptions, ReplacementAsk, ScrapAsk, ScrapKind, ScrapRow, ScrapTiles } from './api'
// owr-s5-ns-recut-w (no-stops S1b; C56): the recut ticket of an open recut request.
// N33: the filter bar above the list.
import { SCRAP_ROW_VIEWS, type ScrapRowView } from '@nexus/factory-domain/production/scrap/rules'
import { SCRAP_REFUSAL_TILES, type OverLimitRefusalCode, type ScrapApprovalState, type ScrapRefusalReason } from '@nexus/factory-domain/production/scrap/approval'
import { SCRAP_FILTERS } from '@nexus/factory-domain/views/filters/lists/production'
import { readTerm, withAsk } from '@nexus/factory-domain/views/filters/spec'
import { addressBar, termOfAddress } from '../../../list-frame/filters/model'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { RECUT_LIMITS } from '@nexus/factory-domain/production/rework/recut'
import type { OverrideWarning } from '../../../lib/window-shell/override'
// B-W2b-F51: a refusal names the missing right in words, never its code.
import { rightRef } from '../../../lib/i18n/rights'
import { formatMoney } from '../../../lib/i18n/format'
import { DEFAULT_LOCALE, localeOf } from '../../../lib/i18n/locales'
import { sized } from '../../../lib/size'

/**
 * Production › Floor control › Scrap & rework (SCR-140; design production.scrap): the rules without a screen. What a
 * person may do (the session's permissions; the API checks every call again), the page's address (`?view=` the tiles'
 * saved filters, `?period=` days back, `?kind=`, `?by=` the pareto's dimension, `?group=` a bar's filter, `?q=`,
 * `?open=<row>` the row's detail, `?replace=<row>` Replace scrapped quantity), what the list asks the API (N33: every filter is the API's), the
 * pareto (bars per reason, operation or style with the cumulative line), what Approve reaches, why a replacement or a
 * decision is held, and a refused write in words. Values only with the cost grain. Per work order, bundle, operation
 * and station: never a person (Statuto dei Lavoratori art. 4). B-W2b-126: "Second quality" (downgrade, MES-133) rows, the
 * tile and its saved filter, why a downgrade is held, and its body.
 */

export const SCRAP_NAMESPACE = 'scrap'

export interface Phrase {
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
}
export const phrase = (key: string, params?: Phrase['params']): Phrase => (params ? { key, params } : { key })

// ---- who may do what ---------------------------------------------------------------------------------------------------------

export interface ScrapCan {
  /** production.scrap.view: the page. */
  readonly view: boolean
  /** production.scrap: ask a recut or a lower quantity. */
  readonly ask: boolean
  /** production.scrap.approve: approve or refuse a lower quantity (never one's own). */
  readonly approve: boolean
  /** Nobody else could decide what the reader asked (lib/alone): then they decide it. */
  readonly approveOwn?: boolean
  /** money.cost: the value column and the value in the detail. */
  readonly cost: boolean
  /** workorders.view: the work order a row names opens. */
  readonly workOrders: boolean
  /** production.cutting.view: the recut list of the Cutting page. */
  readonly cutting: boolean
  /** B-W2b-126: production.downgrade: send scrapped garments to second quality, withdraw a downgrade. */
  readonly downgrade: boolean
  /** owr-s5-ns-recut-w (no-stops S1b): production.recuts: make the recut ticket of an open recut request. */
  readonly recuts: boolean
  /** production.scrap.overLimit: yes or no to a report's scrap over the site's limit (never one's own: the server checks it). */
  readonly overLimit: boolean
}

export function scrapCanOf(permissions: readonly string[]): ScrapCan {
  const held = new Set(permissions)
  return {
    view: held.has('production.scrap.view'),
    ask: held.has('production.scrap'),
    approve: held.has('production.scrap.approve'),
    cost: held.has('money.cost'),
    workOrders: held.has('workorders.view'),
    cutting: held.has('production.cutting.view'),
    downgrade: held.has('production.downgrade'),
    recuts: held.has('production.recuts'),
    overLimit: held.has('production.scrap.overLimit'),
  }
}

// ---- the address ---------------------------------------------------------------------------------------------------------------

export const SCRAP_VIEWS = ['all', 'today', 'rework', 'overLimit', 'approve', 'recuts', /* B-W2b-126 */ 'second'] as const
export type ScrapView = (typeof SCRAP_VIEWS)[number]
export const PERIODS = ['7', '30', '90', 'all'] as const
export type Period = (typeof PERIODS)[number]
export const DIMENSIONS = ['reason', 'operation', 'style'] as const
export type Dimension = (typeof DIMENSIONS)[number]

export interface ScrapAddress {
  readonly view: ScrapView
  readonly period: Period
  readonly kind: ScrapKind | null
  readonly by: Dimension
  /** A pareto bar's key (in the `by` dimension). */
  readonly group: string | null
  readonly q: string
  readonly open: string | null
  readonly replace: string | null
  /** B-W2b-126: Downgrade to second quality for this row (`?downgrade=`). */
  readonly downgrade: string | null
  /** F-PR-02: the customer filter (`?party=`); absent or null: every customer. */
  readonly party?: string | null
  /** N33: the filter bar's term (`?f=`). */
  readonly f: string
}

const pick = <T extends string>(values: readonly T[], value: string | null | undefined, fallback: T): T => ((values as readonly string[]).includes(value ?? '') ? (value as T) : fallback)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const rowId = (value: string | null | undefined) => (value && /^[a-z-]+:[0-9a-f-]{36}(:[A-Z0-9_]{1,40})?$/i.test(value) ? value : null)

export function addressOf(params: { get(name: string): string | null } | null): ScrapAddress {
  const kind = params?.get('kind') ?? ''
  const group = (params?.get('group') ?? '').trim()
  const by = pick(DIMENSIONS, params?.get('by'), 'reason')
  return {
    view: pick(SCRAP_VIEWS, params?.get('view'), 'all'),
    period: pick(PERIODS, params?.get('period'), '30'),
    kind: kind === 'SCRAP' || kind === 'REWORK' || kind === 'SECOND' ? kind : null,
    by,
    group: by === 'style' && !UUID.test(group) ? null : group.slice(0, 80) || null,
    q: (params?.get('q') ?? '').trim().slice(0, 60),
    open: rowId(params?.get('open')),
    replace: rowId(params?.get('replace')),
    downgrade: rowId(params?.get('downgrade')),
    ...partyTerm(params),
    f: termOfAddress(params), // N33
  }
}

// ── N33 ──
/**
 * The bar beside the older terms: ONE customer stays `?party=`, the kind of an older link (`?kind=`) is read into the bar, and the
 * kind Second quality alone is that tile's own rows (`?view=second`). Today's scrap, the open rework, the lower quantities and the
 * recuts filter beside the bar.
 */
export const SCRAP_BAR = addressBar<typeof SCRAP_FILTERS, ScrapAddress>(SCRAP_FILTERS, {
  single: { customer: 'party' },
  views: { key: 'view', field: 'kind', states: { second: 'SECOND' }, all: 'all', base: 'all', excludes: { today: ['REWORK', 'SECOND'], rework: ['SCRAP', 'SECOND'], overLimit: ['REWORK', 'SECOND'], approve: ['SECOND'], recuts: ['SECOND'] } },
  // An older term is read last: the tile's own kind is said here too.
  older: { kind: (address) => address.kind ?? (address.view === 'second' ? 'SECOND' : null) },
  cleared: { kind: null },
})

/** A tile or the Rows menu: its rows, without a kind of the bar beside it and without the chart's bar. */
export const viewAddress = (address: ScrapAddress, view: ScrapView): Partial<ScrapAddress> => ({ ...SCRAP_BAR.view(address, view), kind: null, group: null })

/** A bar of the chart is one value of one field. */
const GROUP_FIELD = { reason: 'reason', operation: 'operation', style: 'product' } as const satisfies Record<Dimension, string>

/** What is open is open whenever it was reported, and a day picked in the bar says its own days: the Period box is for the other rows. */
export const periodApplies = (address: ScrapAddress): boolean => !['rework', 'overLimit', 'approve', 'recuts'].includes(address.view) && !readTerm(SCRAP_FILTERS, address.f, () => true).asks.has('date')

/**
 * What the page asks the API: `list` the rows (a pressed bar of the chart is one more filter), `chart` the rows the chart and the
 * tiles count (without that bar), `second` the second-quality rows and their tile, `secondPressed` those rows under the pressed bar of
 * the chart (null: none is pressed; the tile's press takes that bar away, so its number never counts under it). Every filter is the
 * API's: none works on rows already cut.
 */
export function askOf(address: ScrapAddress, now: number): { readonly list: ScrapAsk; readonly chart: ScrapAsk; readonly second: ScrapAsk; readonly secondPressed: ScrapAsk | null } {
  const term = SCRAP_BAR.term(address)
  const view = (SCRAP_ROW_VIEWS as readonly string[]).includes(address.view) ? (address.view as ScrapRowView) : undefined
  const from = periodApplies(address) ? periodFrom(address.period, now) : null
  const approval = address.view === 'overLimit' ? 'WAITING' : undefined
  const ask = (f: string, since: string | null): ScrapAsk => ({ from: since, f: f || undefined, view, q: address.q.trim() || undefined, approval })
  const grouped = address.group ? withAsk(term, GROUP_FIELD[address.by], { kind: 'choice', values: [address.group] }) : term
  // The second-quality tile counts the garments of the Period whatever rows are shown.
  const since = readTerm(SCRAP_FILTERS, term, () => true).asks.has('date') ? null : periodFrom(address.period, now)
  return { list: ask(grouped, from), chart: ask(term, from), second: ask(term, since), secondPressed: address.group ? ask(grouped, since) : null }
}
// ── end N33 ──

export function addressText(address: ScrapAddress): string {
  const query = new URLSearchParams()
  if (address.view !== 'all') query.set('view', address.view)
  if (address.period !== '30') query.set('period', address.period)
  if (address.kind) query.set('kind', address.kind)
  if (address.by !== 'reason') query.set('by', address.by)
  if (address.group) query.set('group', address.group)
  if (address.q.trim()) query.set('q', address.q.trim())
  if (address.open) query.set('open', address.open)
  if (address.replace) query.set('replace', address.replace)
  if (address.downgrade) query.set('downgrade', address.downgrade)
  if (address.party) query.set(PARTY_KEY, address.party)
  if (address.f) query.set('f', address.f) // N33
  const text = query.toString()
  return text ? `?${text}` : ''
}

/** The instant the period starts (null: all), counted back from `now` in whole days. */
export function periodFrom(period: Period, now: number): string | null {
  return period === 'all' ? null : new Date(now - Number(period) * 24 * 60 * 60 * 1000).toISOString()
}

// ---- tiles -----------------------------------------------------------------------------------------------------------------------

export interface TileRule {
  readonly id: 'scrapToday' | 'reworkOpen' | 'overLimit' | 'toApprove' | 'recuts' | 'downgraded'
  /** The saved filter it sets. */
  readonly view: ScrapView
}
export const TILES: readonly TileRule[] = [
  { id: 'scrapToday', view: 'today' },
  { id: 'reworkOpen', view: 'rework' },
  { id: 'overLimit', view: 'overLimit' },
  { id: 'toApprove', view: 'approve' },
  { id: 'recuts', view: 'recuts' },
  // B-W2b-126 (MES-133): the garments sent to second quality in the period, withdrawn ones left out.
  { id: 'downgraded', view: 'second' },
]

/** B-W2b-126: the downgrades' totals (garments, not withdrawn): today and the period read. */
export interface SecondTotals {
  readonly today: number
  readonly period: number
}

export function tileValue(id: TileRule['id'], tiles: ScrapTiles | null, second: SecondTotals | null = null): string {
  if (id === 'downgraded') return second ? String(second.period) : '—'
  if (!tiles) return '—'
  if (id === 'scrapToday') return String(tiles.scrapToday)
  if (id === 'reworkOpen') return String(tiles.reworkOpen)
  if (id === 'overLimit') return tiles.waitingApproval === undefined ? '—' : String(tiles.waitingApproval)
  if (id === 'toApprove') return String(tiles.reductionsToApprove)
  return String(tiles.recutsToCut)
}

// ---- rows ---------------------------------------------------------------------------------------------------------------------------

/** The reason in the person's language ("Macchia" / "Stain"), else its code. */
export const reasonWord = (row: Pick<ScrapRow, 'reasonCode' | 'reasonLabel'>, locale: string): string => (row.reasonLabel ? (locale === 'it' ? row.reasonLabel.it : row.reasonLabel.en) : row.reasonCode)

/** The pareto key of a row in a dimension, with its label. */
export function groupOf(row: ScrapRow, by: Dimension, locale: string): { key: string; label: string } {
  if (by === 'operation') return row.operation ? { key: row.operation.code, label: `${row.operation.seq} · ${row.operation.name}` } : { key: '-', label: '—' }
  if (by === 'style') return row.workOrder.style ? { key: row.workOrder.style.id, label: row.workOrder.style.code } : { key: '-', label: '—' }
  return { key: row.reasonCode, label: reasonWord(row, locale) }
}

export interface ParetoBar {
  readonly key: string
  readonly label: string
  readonly pieces: number
  /** The bars up to this one, as a share of every piece (whole percent). */
  readonly cumulative: number
}

/** The pareto: pieces per group, largest first, the first `top` and "other" for the rest; the cumulative share. */
export function pareto(rows: readonly ScrapRow[], by: Dimension, locale: string, top = 8): ParetoBar[] {
  const groups = new Map<string, { label: string; pieces: number }>()
  // B-W2b-126: a downgrade is scrap that was saved, never a second count of it.
  for (const row of rows.filter((entry) => entry.kind !== 'SECOND')) {
    const group = groupOf(row, by, locale)
    const entry = groups.get(group.key) ?? { label: group.label, pieces: 0 }
    entry.pieces += row.pieces
    groups.set(group.key, entry)
  }
  const sorted = [...groups.entries()].map(([key, entry]) => ({ key, ...entry })).sort((a, b) => b.pieces - a.pieces || a.label.localeCompare(b.label))
  const head = sorted.slice(0, top)
  const rest = sorted.slice(top).reduce((sum, entry) => sum + entry.pieces, 0)
  const bars = rest > 0 ? [...head, { key: '', label: '', pieces: rest }] : head
  const total = bars.reduce((sum, entry) => sum + entry.pieces, 0)
  let running = 0
  return bars.map((entry) => {
    running += entry.pieces
    return { key: entry.key, label: entry.label, pieces: entry.pieces, cumulative: total > 0 ? Math.round((running / total) * 100) : 0 }
  })
}

export const KIND_TONE: Readonly<Record<ScrapKind, Tone>> = { SCRAP: 'danger', REWORK: 'warning', SECOND: 'info' }
export const REPLACEMENT_TONE: Readonly<Record<string, Tone>> = { OPEN: 'info', APPROVED: 'success', REFUSED: 'neutral', DONE: 'success', CANCELLED: 'neutral' }

/** Leather the row held, per lot and hide ("SEED-LOT-1 / HD-1 3,33 ft²"). */
export function materialsText(row: ScrapRow, locale: string): string {
  if (row.materials.length === 0) return '—'
  const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 })
  return row.materials.map((material) => `${material.lotCode} / ${material.hideCode} ${format.format(Number(material.area))} ${UNIT_WORDS[material.uom] ?? material.uom}`).join(' · ')
}
const UNIT_WORDS: Readonly<Record<string, string>> = { FT2: 'ft²', M2: 'm²', DM2: 'dm²' }

/** A value in minor units of its currency ("€ 14,00"); "—" when unknown. */
export function moneyText(value: number | null | undefined, currency: string | null | undefined, locale: string): string {
  if (value === null || value === undefined || !currency) return '—'
  return formatMoney(value / 100, currency, localeOf(locale) ?? DEFAULT_LOCALE)
}

// ---- approve (lower quantities) ----------------------------------------------------------------------------------------------------

/** The row's lower-quantity request waiting for a decision, with its version and who asked (from the open list). */
export function reductionOf(row: ScrapRow, open: readonly Replacement[]): Replacement | null {
  const ids = row.replacements.filter((replacement) => replacement.kind === 'REDUCE' && replacement.status === 'OPEN').map((replacement) => replacement.id)
  return open.find((replacement) => ids.includes(replacement.id)) ?? null
}

/** Why this person may not decide this lower quantity (else null): no right, the asker, not read yet. */
export function decideHeld(reduction: Replacement | null, can: ScrapCan, me: string, busy: boolean): Phrase | null {
  if (!can.approve) return phrase('held.permission', { right: rightRef('production.scrap.approve') })
  if (!reduction) return phrase('held.noReduction')
  if (reduction.createdBy?.id === me && !can.approveOwn) return phrase('held.ownAsk')
  if (busy) return phrase('held.busy')
  return null
}

/** The selected rows Approve N reaches: an open lower quantity someone else asked. */
export function approvable(rows: readonly ScrapRow[], open: readonly Replacement[], can: ScrapCan, me: string): Replacement[] {
  return rows.flatMap((row) => {
    const reduction = reductionOf(row, open)
    return reduction && decideHeld(reduction, can, me, false) === null ? [reduction] : []
  })
}

// ---- a report over the site's limit: yes or no ------------------------------------------------------------------------------------

export const APPROVAL_TONE: Readonly<Record<ScrapApprovalState, Tone>> = { WAITING: 'warning', APPROVED: 'success', REFUSED: 'neutral' }

/** The row's report waits for a yes or no. */
export const waitsForAnswer = (row: Pick<ScrapRow, 'source' | 'approval'>): boolean => row.source.type === 'SCAN' && row.approval?.state === 'WAITING'

/** Why "No" is held (else null): no reason picked; "Other" without words (the same rule as the floor's). */
export function noHeld(draft: { readonly reason: ScrapRefusalReason | null; readonly note: string }): Phrase | null {
  if (!draft.reason) return phrase('overLimit.held.reason')
  if (SCRAP_REFUSAL_TILES.find((tile) => tile.code === draft.reason)?.needsDetail && !draft.note.trim()) return phrase('overLimit.held.note')
  return null
}

const OVER_LIMIT_PROBLEMS: Readonly<Partial<Record<OverLimitRefusalCode, string>>> = {
  SELF_DECISION: 'overLimit.problem.own',
  DECIDED_ALREADY: 'overLimit.problem.answered',
  SCAN_VOIDED: 'overLimit.problem.corrected',
  WORK_ORDER_CLOSED: 'overLimit.problem.closed',
  NOTE_NEEDED: 'overLimit.held.reason',
}

/** A refused answer in words: its own reasons first (one's own report, answered or corrected meanwhile), else as every write. */
export function overLimitProblem(error: unknown): Phrase {
  const code = isApiError(error) ? error.issues.map((issue) => /(?:^|\/)refusal\/([A-Z_]+)$/.exec(issuePath(issue))?.[1]).find(Boolean) : undefined
  const key = OVER_LIMIT_PROBLEMS[code as OverLimitRefusalCode]
  return key ? phrase(key) : writeProblem(error)
}

// ---- Replace scrapped quantity --------------------------------------------------------------------------------------------------

/** Garments of the row still to replace: its pieces less what open, approved or done replacements already cover. */
export function leftToReplace(row: ScrapRow): number {
  const covered = row.replacements.filter((replacement) => replacement.status !== 'REFUSED' && replacement.status !== 'CANCELLED').reduce((sum, replacement) => sum + replacement.quantity, 0)
  return Math.max(0, row.pieces - covered)
}

export interface ReplaceDraft {
  readonly kind: 'RECUT' | 'REDUCE'
  readonly quantity: string
  readonly reason: string
}

/** Why Ask is held (else null). */
export function replaceHeld(row: ScrapRow | null, draft: ReplaceDraft, can: ScrapCan, busy: boolean): Phrase | null {
  if (!can.ask) return phrase('held.permission', { right: rightRef('production.scrap') })
  if (!row) return phrase('held.loading')
  if (row.kind !== 'SCRAP') return phrase('replace.held.rework')
  if (row.workOrder.status !== 'RELEASED' && row.workOrder.status !== 'IN_PROGRESS') return phrase('replace.held.notOpen', { number: row.workOrder.number, status: row.workOrder.status })
  const left = leftToReplace(row)
  if (left === 0) return phrase('replace.held.covered')
  const quantity = Number(draft.quantity)
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > left) return phrase('replace.held.quantity', { max: left })
  if (draft.reason.trim().length < 3) return phrase('held.reason')
  if (busy) return phrase('held.busy')
  return null
}

/** The request Ask sends: from the row's source (a scan's scrap or a finished rework's). */
export function replaceBody(row: ScrapRow, draft: ReplaceDraft): ReplacementAsk {
  return {
    kind: draft.kind,
    quantity: Number(draft.quantity),
    reason: draft.reason.trim(),
    part: draft.kind === 'RECUT' ? row.part : null,
    ...(row.source.type === 'SCAN' ? { sourceScanId: row.source.id } : { reworkOrderId: row.source.id }),
  }
}

// ---- refusals ---------------------------------------------------------------------------------------------------------------------

const REFUSALS: Readonly<Record<string, string>> = {
  // B-W2b-126: second quality (factory-domain production/repair DOWNGRADE_REFUSALS).
  NOT_SCRAP: 'second.refusal.NOT_SCRAP',
  NOT_A_GARMENT: 'second.refusal.NOT_A_GARMENT',
  NOT_A_REASON: 'second.refusal.NOT_A_REASON',
  REASON_WORDS: 'second.refusal.REASON_WORDS',
  SCRAP_WAITS_APPROVAL: 'second.refusal.SCRAP_WAITS_APPROVAL',
  SCRAP_REFUSED: 'second.refusal.SCRAP_REFUSED',
  PPE_CONFIRM: 'second.refusal.PPE_CONFIRM',
  NO_SKU: 'second.refusal.NO_SKU',
  SKU_IN_FINISHED_GOODS: 'second.refusal.SKU_IN_FINISHED_GOODS',
  NOT_A_SECOND_QUALITY_ITEM: 'second.refusal.NOT_A_SECOND_QUALITY_ITEM',
  ALREADY_WITHDRAWN: 'second.refusal.ALREADY_WITHDRAWN',
  GARMENTS_MOVED: 'second.refusal.GARMENTS_MOVED',
  WORK_ORDER_NOT_OPEN: 'problem.notOpen',
  MORE_THAN_SCRAPPED: 'problem.moreThanScrapped',
  MORE_THAN_CELL: 'problem.moreThanCell',
  NO_SCRAP: 'problem.noScrap',
  NOT_A_PART: 'problem.notAPart',
  SELF_DECISION: 'problem.selfDecision',
  WRONG_STATE: 'problem.wrongState',
  NOT_A_REDUCE: 'problem.wrongState',
}

export function readProblem(error: unknown): string {
  if (!isApiError(error)) return 'problem.read'
  if (error.kind === 'forbidden' || error.kind === 'step_up') return 'problem.forbidden'
  if (error.kind === 'not_found') return 'problem.gone'
  if (error.kind === 'unavailable') return 'problem.offline'
  return 'problem.read'
}

/** A refused write in this app's words: the rule the API named (`refusal/<CODE>`), else by its kind. */
export function writeProblem(error: unknown): Phrase {
  if (!isApiError(error)) return phrase('problem.write')
  for (const issue of error.issues) {
    const path = issuePath(issue)
    const code = /(?:^|\/)refusal\/([A-Z_]+)$/.exec(path)?.[1] ?? null
    if (code && REFUSALS[code]) return phrase(REFUSALS[code]!)
  }
  if (error.kind === 'conflict') return phrase('problem.changed')
  if (error.kind === 'forbidden' || error.kind === 'step_up') return phrase('problem.forbidden')
  if (error.kind === 'not_found') return phrase('problem.gone')
  if (error.kind === 'invalid') return phrase('problem.invalid')
  if (error.kind === 'unavailable') return phrase('problem.offline')
  return phrase('problem.write')
}

// ---- CSV --------------------------------------------------------------------------------------------------------------------------

const cell = (value: string | number) => {
  const text = String(value)
  return /[",\n;]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function csvOf(rows: readonly ScrapRow[], header: readonly string[], locale: string, withCost: boolean): string {
  const lines = rows.map((row) =>
    [
      row.at,
      row.workOrder.number,
      row.bundle?.code ?? '',
      row.operation ? `${row.operation.seq} ${row.operation.code}` : '',
      `${row.cell.colourwayCode} ${sized(row.cell.size)}`,
      row.part ?? '',
      row.pieces,
      row.kind,
      reasonWord(row, locale),
      materialsText(row, 'en'),
      row.replacements.map((replacement) => `${replacement.kind} ${replacement.quantity} ${replacement.status}`).join(' · '),
      row.station?.code ?? '',
      ...(withCost ? [row.value === null || row.value === undefined ? '' : (row.value / 100).toFixed(2), row.currency ?? ''] : []),
    ]
      .map(cell)
      .join(','),
  )
  return [header.map(cell).join(','), ...lines].join('\n')
}

// ---- B-W2b-126: second quality instead of scrap (MES-133) ---------------------------------------------------------------------

/** A downgrade as a row of the list (kind SECOND): its garments, its reason in the person's words, the scrap it came from. */
export function downgradeRow(downgrade: Downgrade): ScrapRow {
  const words = isDowngradeReason(downgrade.reasonCode) ? DOWNGRADE_REASON_WORDS[downgrade.reasonCode] : null
  return {
    id: `second:${downgrade.id}`,
    kind: 'SECOND',
    // An older row that names no scrap: its own id (the row opens its downgrade, nothing else reads the source).
    source: downgrade.source ?? { type: 'REWORK', id: downgrade.id },
    at: downgrade.createdAt,
    workOrder: downgrade.workOrder,
    bundle: downgrade.bundle ? { id: downgrade.bundle.id, code: downgrade.bundle.code } : null,
    operation: null,
    cell: downgrade.cell,
    part: downgrade.bundle?.part ?? null,
    pieces: downgrade.quantity,
    reasonCode: downgrade.reasonCode,
    reasonLabel: words ? { it: words.it, en: words.en } : null,
    status: null,
    station: null,
    materials: [],
    replacements: [],
    downgrade,
    // F-PR-02: the customer of the work order it came from.
    customer: downgrade.customer,
    mixedCustomers: downgrade.mixedCustomers,
  }
}

/** The list's rows: the scrap and rework rows with the downgrades, newest first. */
export function withDowngrades(rows: readonly ScrapRow[], downgrades: readonly Downgrade[] | null): ScrapRow[] {
  if (!downgrades || downgrades.length === 0) return [...rows]
  return [...rows, ...downgrades.map(downgradeRow)].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || (a.id < b.id ? 1 : -1))
}

/** Garments of a scrap row already sent to second quality (N33: the API's figure, withdrawn ones left out: those rows may not be on the screen). */
export const downgradedOf = (row: ScrapRow): number => row.downgraded ?? 0

/** Why "Second quality…" is held on a row (else null): not scrap, no right, a cut piece, nothing left. */
export function downgradeOpenHeld(row: ScrapRow, can: ScrapCan): Phrase | null {
  if (row.kind !== 'SCRAP') return phrase('second.held.notScrap')
  if (!can.downgrade) return phrase('held.permission', { right: rightRef('production.downgrade') })
  if (row.part) return phrase('second.held.part', { part: row.part })
  if (row.pieces - downgradedOf(row) <= 0) return phrase('second.held.covered')
  return null
}

export interface DowngradeDraft {
  readonly quantity: string
  readonly reasonCode: string
  readonly note: string
  readonly target: 'SKU' | 'ITEM'
  readonly itemId: string
  readonly toLocationId: string
  readonly ppeConfirmed: boolean
}

export const emptyDowngradeDraft = (options: DowngradeOptions | null): DowngradeDraft => ({
  quantity: String(Math.max(1, options?.left ?? 1)),
  reasonCode: '',
  note: '',
  target: options && !options.sku ? 'ITEM' : 'SKU',
  itemId: '',
  // The site's one place outside finished goods, when there is exactly one; else the person picks.
  toLocationId: (() => {
    const outside = (options?.places ?? []).filter((place) => !place.finishedGoods)
    return outside.length === 1 ? outside[0]!.id : ''
  })(),
  ppeConfirmed: false,
})

/** Why Downgrade is held (else null), checked as the API checks it. */
export function downgradeHeld(options: DowngradeOptions | null, draft: DowngradeDraft, can: ScrapCan, busy: boolean): Phrase | null {
  if (!can.downgrade) return phrase('held.permission', { right: rightRef('production.downgrade') })
  if (!options) return phrase('held.loading')
  if (options.held) return phrase(REFUSALS[options.held.code] ?? 'second.held.general')
  const quantity = Number(draft.quantity)
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > options.left) return phrase('second.held.quantity', { max: options.left })
  if (!draft.reasonCode) return phrase('second.held.reason')
  if (draft.reasonCode === 'OTHER' && draft.note.trim().length < 3) return phrase('second.refusal.REASON_WORDS')
  if (draft.target === 'SKU' && !options.sku) return phrase('second.refusal.NO_SKU')
  if (draft.target === 'ITEM' && !draft.itemId) return phrase(options.items.length === 0 ? 'second.held.noItems' : 'second.held.item')
  const place = options.places.find((entry) => entry.id === draft.toLocationId)
  if (!place) return phrase('second.held.place')
  if (draft.target === 'SKU' && place.finishedGoods) return phrase('second.refusal.SKU_IN_FINISHED_GOODS')
  if (options.ppe && !draft.ppeConfirmed) return phrase('second.refusal.PPE_CONFIRM')
  if (busy) return phrase('held.busy')
  return null
}

/** The request Downgrade sends. */
export function downgradeBody(row: ScrapRow, draft: DowngradeDraft, options: DowngradeOptions): DowngradeAsk {
  return {
    ...(row.source.type === 'SCAN' ? { sourceScanId: row.source.id } : { reworkOrderId: row.source.id }),
    quantity: Number(draft.quantity),
    reasonCode: draft.reasonCode,
    ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
    target: draft.target,
    ...(draft.target === 'ITEM' ? { itemId: draft.itemId } : {}),
    toLocationId: draft.toLocationId,
    ...(options.ppe ? { ppeConfirmed: draft.ppeConfirmed } : {}),
  }
}

// ---- owr-s5-ns-recut-w (no-stops S1b; C56): Make the recut ticket ----------------------------------------------------------------

/** Why "Make the recut ticket" is held on a row's open recut request (else null): no production.recuts, no bundle, busy. */
export function recutOpenHeld(row: ScrapRow, can: ScrapCan, busy: boolean): Phrase | null {
  if (!can.recuts) return phrase('held.permission', { right: rightRef('production.recuts') })
  if (!row.bundle) return phrase('recut.held.noBundle')
  if (busy) return phrase('held.busy')
  return null
}

/** The From choice of end bits (a lot's choice is its id). */
export const END_BITS = 'endBits'

export interface RecutChoice {
  /** The lot's id, or END_BITS. */
  readonly id: string
  /** own: the bundle's own lot · same: another lot of its shade · endBits · other: a lot of another shade (passed with a reason). */
  readonly kind: 'own' | 'same' | 'endBits' | 'other'
  readonly lot: RecutLot | null
}

/** The From choices in order: the bundle's own lots, the other lots of its shade, end bits, then the lots of another shade. */
export function recutChoices(options: RecutOptions): RecutChoice[] {
  return [
    ...options.shadeLots.map((lot): RecutChoice => ({ id: lot.id, kind: 'own', lot })),
    ...options.otherLots.filter((lot) => lot.sameShade).map((lot): RecutChoice => ({ id: lot.id, kind: 'same', lot })),
    { id: END_BITS, kind: 'endBits', lot: null },
    ...options.otherLots.filter((lot) => !lot.sameShade).map((lot): RecutChoice => ({ id: lot.id, kind: 'other', lot })),
  ]
}

/** The choice picked when the window opens: the first one (never another shade: end bits come before it). */
export const recutFirstSource = (options: RecutOptions): string => recutChoices(options)[0]!.id

/** The open request the ticket answers, as the options read it; null: it has its ticket already (or is no longer open). */
export const recutRequestOf = (options: RecutOptions, replacementId: string): RecutOptions['replacements'][number] | null => options.replacements.find((request) => request.id === replacementId) ?? null

export interface RecutDraft {
  readonly rowId: string
  readonly replacementId: string
  /** What a recut of the row's bundle can be (null: being read). */
  readonly options: RecutOptions | null
  /** The options could not be read: the problem's key. */
  readonly readProblem: string | null
  /** The From choice: a lot's id or END_BITS. */
  readonly source: string
  /** A refused make in the server's words (a rule's `refusal/`, a hard stop's `check/`). */
  readonly refusal: string | null
  /** "Do it anyway…" open with these lines (a lot of another shade, for who may pass it); null: closed. */
  readonly anyway: readonly OverrideWarning[] | null
}

/** Why Make the ticket is held (else null): no right, not read yet, the bundle refused now, the request has its ticket, no From, busy. */
export function recutHeld(draft: Pick<RecutDraft, 'options' | 'replacementId' | 'source'>, can: ScrapCan, busy: boolean): Phrase | null {
  if (!can.recuts) return phrase('held.permission', { right: rightRef('production.recuts') })
  const options = draft.options
  if (!options) return phrase('held.loading')
  if (options.refusal) return phrase('recut.held.refused')
  if (!recutRequestOf(options, draft.replacementId)) return phrase('recut.held.hasTicket')
  if (!recutChoices(options).some((choice) => choice.id === draft.source)) return phrase('recut.held.from')
  if (busy) return phrase('held.busy')
  return null
}

/** What Make the ticket sends: the request's part, sets and reason, the row's bundle, the lot or end bits (and the override, sent again). */
export function recutBody(row: ScrapRow, request: RecutOptions['replacements'][number], source: string, override?: OverrideInput): RecutAsk {
  return {
    replacementId: request.id,
    bundleId: row.bundle!.id,
    part: request.part,
    quantity: request.quantity,
    reason: request.reason.trim().slice(0, RECUT_LIMITS.reason),
    ...(source === END_BITS ? { endBits: true as const } : { lotId: source }),
    ...(override ? { override } : {}),
  }
}

/**
 * A refused make in the server's words (409: its `refusal/<CODE>` and `check/<CODE>` issues — a rule, a hard stop for this person —
 * with any warning beside them), else null (then: writeProblem). Warnings alone open "Do it anyway…" first (overrideWarningsOf).
 */
export function recutRefusalWords(error: unknown): string | null {
  if (!isApiError(error) || error.status !== 409) return null
  const words = error.issues.filter((issue) => /^(?:refusal|check|override)\/[A-Z][A-Z0-9_]*$/.test(issuePath(issue))).map((issue) => (issue.message ?? '').trim()).filter((message) => message !== '')
  return words.length > 0 ? [...new Set(words)].join(' ') : null
}

/** The "Do it anyway…" lines in the page's words for a lot of another shade, else the API's. */
export const recutAnywayWords = (warnings: readonly OverrideWarning[], say: (key: string, params?: Phrase['params']) => string, lot: string): OverrideWarning[] =>
  warnings.map((warning) => (warning.code === 'LOT_NOT_SAME_SHADE' ? { code: warning.code, words: say('recut.anyway.LOT_NOT_SAME_SHADE', { lot }) } : warning))
