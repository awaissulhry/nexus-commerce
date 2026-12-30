import { unitShort } from '@nexus/factory-domain/product/units/words'
import type { Tone } from '@nexus/ui/primitives'
import type { DockDefault } from '../../../lib/record-frame/model' // F-OP-316 (pp-k1 k1.2: the frame's core)
import { isApiError, issuePath } from '../../../lib/api/errors'
// F-PR-01: the one progress rule lives with the shared production parts (office and portal).
import { percentOf, progressFigure, type ProgressFigure } from '../../../lib/production/model'
import type { BundleRow, CutEntry, CutLog, ListQuery, ReleaseCheck, ReleaseCheckCode, WorkOrder, WorkOrderRow, WorkOrderStatus, WorkOrderWip } from './api'
import { sized } from '../../../lib/size'

/**
 * The Production office screens' rules, without a screen (SCR-069 … SCR-073): what a person may do (from the session's
 * permissions; the API checks every call again), the list's saved views and tiles, the record's tabs and its next step
 * (held with its reason, never disabled), the release check in this app's words, the size grid's layers, the hides'
 * area bars, where each bundle waits, and an API error as a message key. Words are message keys of the `production`
 * catalogue with their parameters (`Phrase`); the views translate them. No money anywhere (the production manager sees
 * no cost; the work order API carries none).
 */

export interface Phrase {
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
}
const phrase = (key: string, params?: Phrase['params']): Phrase => (params ? { key, params } : { key })

// ---- who may do what ---------------------------------------------------------------------------------------------------------

export interface ProductionCan {
  /** workorders.view: every page of the area. */
  readonly view: boolean
  /** production.labour.view: Labour & corrections (B-W2b-57; where a correction waiting is decided, else Today). */
  readonly labour: boolean
  /** workorders.manage: new work orders, a draft's sizes, due date and priority, start / complete / close / cancel. */
  readonly manage: boolean
  /** workorders.release. */
  readonly release: boolean
  /** production.cut.correct: the office's correction of a cut entry. */
  readonly correctCuts: boolean
  /** production.bundles: reprint a bundle ticket. */
  readonly bundles: boolean
  /** production.bundles.view: a bundle's full page (B-W2b-59). */
  readonly bundlesView: boolean
  /** print.labels: send a ticket to a label printer. */
  readonly printLabels: boolean
  /** quality.inspections.view: the Quality tab. */
  readonly quality: boolean
  /** inventory.issue: the pick list on the Materials tab. */
  readonly pick: boolean
  /** orders.view: find the sales order a new work order is made from. */
  readonly orders: boolean
  /** production.extraops.add: add an unplanned operation to a released work order (B-W2b-82). */
  readonly extraOps: boolean
}

export function abilitiesOf(permissions: readonly string[]): ProductionCan {
  const held = new Set(permissions)
  return {
    view: held.has('workorders.view'),
    labour: held.has('production.labour.view'),
    manage: held.has('workorders.manage'),
    release: held.has('workorders.release'),
    correctCuts: held.has('production.cut.correct'),
    bundles: held.has('production.bundles'),
    bundlesView: held.has('production.bundles.view'),
    printLabels: held.has('print.labels'),
    quality: held.has('quality.inspections.view'),
    pick: held.has('inventory.issue'),
    orders: held.has('orders.view'),
    extraOps: held.has('production.extraops.add'),
  }
}

export const STATUS_TONE: Readonly<Record<WorkOrderStatus, Tone>> = Object.freeze({
  DRAFT: 'neutral',
  RELEASED: 'info',
  IN_PROGRESS: 'warning',
  COMPLETED: 'success',
  CLOSED: 'neutral',
  CANCELLED: 'danger',
  ON_HOLD: 'danger',
})

// ---- the list: saved views and tiles -------------------------------------------------------------------------------------------

/** Rows ▾: the saved views (design wo-grid). `open` is the default. */
// B-W2a-46: ON_HOLD (design wo-metrics "On hold (W2a)").
export const LIST_VIEWS = ['open', 'late', 'DRAFT', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CLOSED', 'CANCELLED', 'all'] as const
export type ListView = (typeof LIST_VIEWS)[number]
export const DEFAULT_VIEW: ListView = 'open'

export function viewOf(value: string | null | undefined): ListView {
  return (LIST_VIEWS as readonly string[]).includes(value ?? '') ? (value as ListView) : DEFAULT_VIEW
}

/**
 * The view an address asks for: `?view=`, or the API list's own query (record-links LIST_PAGES keeps it: Today's
 * "See all" opens `?status=DRAFT` or `?late=true`).
 */
export function viewFromAddress(params: { get(name: string): string | null } | null | undefined): ListView {
  const view = params?.get('view')
  if (view) return viewOf(view)
  if (params?.get('late') === 'true') return 'late'
  const status = params?.get('status')
  if (status && (LIST_VIEWS as readonly string[]).includes(status)) return status as ListView
  return DEFAULT_VIEW
}

/** The API query of a view and a search. */
export function viewQuery(view: ListView, q: string, cursor: string | null = null): ListQuery {
  const base: ListQuery = { q: q.trim() || undefined, cursor, limit: 50 }
  if (view === 'open') return { ...base, open: true }
  if (view === 'late') return { ...base, late: true }
  if (view === 'all') return base
  return { ...base, status: view }
}

// F-PR-03: the tiles moved to work-orders/list/model.ts listTiles (+ At risk and Waiting on customer, the API's filters).

// ---- numbers --------------------------------------------------------------------------------------------------------------------

/**
 * A decimal string of the API (areas and quantities in the base unit, four decimals) as the person reads it: grouped and
 * with the language's decimal mark, without trailing zeros ("50.4000" → "50,4" in Italian). Not a number: as it came.
 */
export function quantityText(value: string, locale: string): string {
  const number = Number(value)
  if (!Number.isFinite(number)) return value
  return new Intl.NumberFormat(locale === 'it' ? 'it-IT' : 'en-GB', { maximumFractionDigits: 4 }).format(number)
}

// ---- progress ------------------------------------------------------------------------------------------------------------------

/** A share in whole percent (0–100), or null when nothing is counted or nothing is planned (lib/production's one rule). */
export { percentOf }

/**
 * F-PR-01 — a work order's short progress as ONE figure (lib/production `progressFigure`): the furthest step counted,
 * its words ("Sewn 80 of 100") and its bar (80 %) from the same number — the list's bar no longer shows finished 0 %
 * beside "Sewn 80 of 100" (rule R5, "a bar shows the figure its words name"). A draft is not released yet: no bar.
 */
export function listProgress(row: Pick<WorkOrderRow, 'progress' | 'pieces' | 'status'>): ProgressFigure {
  return progressFigure(row.progress, row.pieces, row.status !== 'DRAFT')
}

/** The furthest step a work order's progress counts, for one short phrase in the list ("finished 6 of 24"). */
export function progressPhrase(row: Pick<WorkOrderRow, 'progress' | 'pieces' | 'status'>): Phrase {
  return listProgress(row).words
}

// ---- the record --------------------------------------------------------------------------------------------------------------

// B-W2a-72: 'labour' = Labour & cost (design production.workorders rec:labour), after Quality.
// ---- B-TH-265 (threads plan, the rule of picture 38; 08-tabs O-PRO-WO): tabs 9 → 7 — Documents and Activity go. The traveller and the
// frozen style revision are in the band's ⋯ (R-7: the traveller is made on request and stored nowhere, so it never moves to the Files
// view); the work order's thread is docked beside every tab, Activity's tools in its "⋯" (R-ACT). Cutting + Bundles merge in the
// production lane's own step (agreement T1: they own the tab bodies).
// ---- F-PR-06 (06-tree A.4): tabs 7 → 6 — Cutting and Bundles are ONE tab, "Cutting & bundles" (`cutting`): one cut-and-bundled table,
// hides or lays, yield, bundles. An old ?tab=bundles (and ?tab=bundles&at=<seq> from Floor now) opens it.
export const RECORD_TABS = ['overview', 'materials', 'cutting', 'operations', 'quality', 'labour'] as const
export type RecordTab = (typeof RECORD_TABS)[number]

/**
 * Every old `?tab=` keeps working (R-8): Documents lands on Overview (its doors are in the band's ⋯), Activity on Overview with the
 * thread open, Bundles on Cutting & bundles (F-PR-06).
 */
export const MERGED_TABS: Readonly<Record<string, RecordTab>> = { documents: 'overview', activity: 'overview', bundles: 'cutting' }
// ---- end F-PR-06

export function tabOf(value: string | null | undefined): RecordTab {
  const asked = value ?? ''
  if ((RECORD_TABS as readonly string[]).includes(asked)) return asked as RecordTab
  return Object.hasOwn(MERGED_TABS, asked) ? MERGED_TABS[asked]! : 'overview'
}

/**
 * F-OP-316 (order page follow-up 12): the docked thread's width when the person chose none — ONE per viewport on every tab, the grid
 * rule the order page has (#1753): a third under 1600 px (Cutting & bundles needs the room), 40 % from 1600. Before, only Cutting &
 * bundles was a third, so at 1280–1599 px the dock changed its width with the tab. A width the person picks holds on every tab
 * (RecordFrame keeps one per record type).
 */
export const DOCK_DEFAULT: DockDefault = 'grid'
// ---- end B-TH-265

export type StepKind = 'release' | 'start' | 'complete' | 'close'

export interface NextStep {
  readonly kind: StepKind | null
  /** Why the step cannot be taken now (shown on the held button), or null. */
  readonly held: Phrase | null
  /** owr-ov-b2 (BLOCKS B32): Complete with pieces not finished — "Complete short" asks why (the override kit's window). */
  readonly short?: number
}

/** owr-ov-b2 (BLOCKS B32): the pieces of its cells the floor has not finished yet (the WIP's own count). */
export const piecesLeft = (wip: Pick<WorkOrderWip, 'cells'>): number => wip.cells.reduce((sum, cell) => sum + Math.max(0, cell.quantity - (cell.finished ?? 0)), 0)

/**
 * The band's primary action by state (design: Release → … → Close): a DRAFT is released (held with the number of checks
 * open, or without the right), a RELEASED one is started by hand (the floor's first work starts it too), one IN_PROGRESS
 * is completed when every cell is finished (WIP readyToComplete) — owr-ov-b2: or short, with a reason — a COMPLETED one is closed.
 * Held, never hidden.
 */
export function nextStep(workOrder: Pick<WorkOrder, 'status' | 'nextActions'>, can: ProductionCan, check: ReleaseCheck | null, wip: Pick<WorkOrderWip, 'readyToComplete' | 'cells'> | null): NextStep {
  switch (workOrder.status) {
    case 'DRAFT': {
      if (!can.release) return { kind: 'release', held: phrase('held.noRelease') }
      if (!check) return { kind: 'release', held: phrase('held.checking') }
      const open = check.checks.filter((entry) => entry.state === 'BLOCKED')
      // A short material is released with the planner's reason (the dialog asks for it); owr-ov-b1: a check this person may pass
      // ("Release anyway…", the override kit's window, after the press) holds nothing either.
      if (!releasePassable(check)) return { kind: 'release', held: phrase('held.checksOpen', { count: open.length }) }
      return { kind: 'release', held: null }
    }
    case 'RELEASED':
      return { kind: 'start', held: can.manage ? null : phrase('held.noManage') }
    case 'IN_PROGRESS': {
      if (!can.manage) return { kind: 'complete', held: phrase('held.noManage') }
      if (!wip) return { kind: 'complete', held: phrase('held.checking') }
      // owr-ov-b2 (BLOCKS B32): pieces not finished never hold it (the server completes it anyway): Complete asks why ("Complete short").
      if (!wip.readyToComplete) {
        const left = piecesLeft(wip)
        if (left > 0) return { kind: 'complete', held: null, short: left }
      }
      return { kind: 'complete', held: null }
    }
    case 'COMPLETED':
      return { kind: 'close', held: can.manage ? null : phrase('held.noManage') }
    default:
      return { kind: null, held: null }
  }
}

/** Cancel (⋯): a draft, a released or an in-progress work order, with workorders.manage and a reason. */
export function mayCancel(workOrder: Pick<WorkOrder, 'nextActions'>, can: ProductionCan): boolean {
  return can.manage && workOrder.nextActions.includes('CANCELLED')
}

/** Due date and priority change until the work order is closed or cancelled (the API's rule). */
export function mayEditDetails(workOrder: Pick<WorkOrder, 'status'>, can: ProductionCan): boolean {
  return can.manage && workOrder.status !== 'CLOSED' && workOrder.status !== 'CANCELLED'
}

// ---- the release check in this app's words ------------------------------------------------------------------------------------

export interface CheckItem {
  readonly code: ReleaseCheckCode
  readonly state: ReleaseCheck['checks'][number]['state']
  readonly words: Phrase
  readonly problems: readonly Phrase[]
}

const cellLabel = (workOrder: Pick<WorkOrder, 'cells'>, cellId: string): string => {
  const cell = workOrder.cells.find((entry) => entry.id === cellId)
  return cell ? `${cell.colourwayCode} ${sized(cell.size)}` : '—'
}

/**
 * Each check as one sentence of this app (by its code and state, with the record's own facts), and each problem by
 * where it is (`cells/<id>/certificate`, `materials/<item>[/<colour>]`, `checks/WORK_CENTRES/<kind>`,
 * `cells/<id>/bom/<line>`, `cells/<id>/size`). The API's English sentences are never drawn.
 */
export function checkItems(check: ReleaseCheck, workOrder: Pick<WorkOrder, 'cells' | 'orders' | 'revision' | 'labelTemplate' | 'site'>, locale: string): CheckItem[] {
  return check.checks.map((entry) => {
    const params: Record<string, string | number> = {
      revision: workOrder.revision?.revision ?? '—',
      revisionStatus: workOrder.revision?.status ?? '—',
      label: workOrder.labelTemplate ? `${workOrder.labelTemplate.code} v${workOrder.labelTemplate.revision}` : '—',
      site: workOrder.site.code,
      cells: workOrder.cells.length,
      count: entry.problems.length,
    }
    let wordKey = `check.${entry.code}.${entry.state}`
    if (entry.code === 'REVISION' && entry.state === 'BLOCKED') wordKey = workOrder.revision ? 'check.REVISION.notReleased' : 'check.REVISION.none'
    if (entry.code === 'LABEL_TEMPLATE' && entry.state === 'BLOCKED') wordKey = !workOrder.revision ? 'check.noRevision' : workOrder.labelTemplate ? 'check.LABEL_TEMPLATE.notActive' : 'check.LABEL_TEMPLATE.none'
    if (entry.code === 'LABEL_TEMPLATE' && entry.problems.some((problem) => problem.path === 'checks/LABEL_TEMPLATE/room')) wordKey = workOrder.labelTemplate && workOrder.revision?.status !== 'DRAFT' ? 'check.LABEL_TEMPLATE.noRoomVersion' : 'check.LABEL_TEMPLATE.noRoom'
    if (entry.code === 'BOM' && entry.state === 'BLOCKED' && !workOrder.revision) wordKey = 'check.noRevision'
    // B-W2b-245: the cells refused only because they wait for a later release of the revision (B-W2b-231's scope).
    if (entry.code === 'CELLS' && entry.state === 'BLOCKED' && entry.problems.length > 0 && entry.problems.every((problem) => problem.path.endsWith('/scope'))) wordKey = 'check.CELLS.scope'
    // B-W2b-368 (XF1:01): a made-to-measure unit waits for its factory review, or made-to-measure stopped for its template.
    if (entry.code === 'CELLS' && entry.state === 'BLOCKED' && entry.problems.length > 0 && entry.problems.every((problem) => problem.path.endsWith('/measures') || problem.path.endsWith('/mtm'))) wordKey = 'check.CELLS.unit'
    // No kind named: the routing has no step at all (no revision, or a routing without operations).
    if (entry.code === 'WORK_CENTRES' && entry.state === 'BLOCKED' && !entry.problems.some((problem) => problem.path.startsWith('checks/WORK_CENTRES/'))) wordKey = 'check.WORK_CENTRES.noSteps'
    // B-W2a-46: a shortage the plan expects in time passes MATERIAL (its own words); a hold names how many.
    if (entry.code === 'MATERIAL' && entry.state === 'OK' && check.materials.some((line) => Number(line.short) > 0)) wordKey = 'check.MATERIAL.expected'
    const problems = entry.state === 'BLOCKED' || entry.state === 'OVERRIDDEN' ? entry.problems.flatMap((problem) => problemWords(problem.path, entry.code, check, workOrder, locale)) : []
    return { code: entry.code, state: entry.state, words: phrase(wordKey, params), problems }
  })
}

function problemWords(path: string, code: ReleaseCheckCode, check: ReleaseCheck, workOrder: Pick<WorkOrder, 'cells' | 'orders' | 'site'>, locale: string): Phrase[] {
  const parts = path.split('/')
  if (parts[0] === 'cells' && parts[1]) {
    const cell = cellLabel(workOrder, parts[1])
    if (parts[2] === 'certificate') return [phrase('problem.certificate', { cell })]
    if (parts[2] === 'bom') return [phrase('problem.bom', { cell })]
    if (parts[2] === 'size') return [phrase('problem.size', { cell })]
    // B-W2b-245: a cell outside the style revision's release scope (B-W2b-231: it waits for a later release).
    if (parts[2] === 'scope') return [phrase('problem.scope', { cell })]
    // B-W2b-368 (XF1:01): the unit's measures not confirmed by the factory review; made-to-measure off for its template.
    if (parts[2] === 'measures') return [phrase('problem.measures', { cell })]
    if (parts[2] === 'mtm') return [phrase('problem.mtm', { cell })]
  }
  if (parts[0] === 'materials' && parts[1]) {
    const line = check.materials.find((entry) => entry.itemId === parts[1] && (entry.itemColourId ?? '') === (parts[2] ?? ''))
    if (!line) return [phrase('problem.material.unknown')]
    const held = line.held.filter((entry) => Number(entry.quantity) > 0)
    return [
      phrase('problem.material.short', { material: line.label, short: line.short, uom: unitShort(line.baseUom, locale), needed: line.needed, available: line.available }),
      ...held.map((entry) => phrase('problem.material.held', { quantity: entry.quantity, uom: unitShort(line.baseUom, locale), reason: `reason.${entry.reason}` })),
    ]
  }
  if (parts[0] === 'checks' && parts[1] === 'WORK_CENTRES' && parts[2]) return [phrase('problem.workCentre', { kind: `kind.${parts[2]}`, site: workOrder.site.code })]
  // B-W2a-46: a hold that blocks the release (`holds/<id>`, or the work order's own hold under another record).
  if (parts[0] === 'holds' || (parts[0] === 'checks' && parts[1] === 'HOLDS')) {
    const hold = (check.holds ?? []).find((entry) => (parts[0] === 'holds' ? entry.holdId === parts[1] : entry.holdId === null))
    return [phrase('problem.hold', { since: hold?.placedAt.slice(0, 10) ?? '—' })]
  }
  // `checks/<CODE>`: the check's own sentence says it.
  if (parts[0] === 'checks' && parts[1] === code) return []
  return [phrase('problem.other')]
}

/** "Release · 2 checks open" — how many checks hold the release (0: it can go). */
export function openChecks(check: ReleaseCheck | null): number {
  return check ? check.checks.filter((entry) => entry.state === 'BLOCKED').length : 0
}

/** Only a short material holds the release: the planner may release with a reason (workorders.release). */
export function onlyMaterialShort(check: ReleaseCheck | null): boolean {
  if (!check) return false
  const open = check.checks.filter((entry) => entry.state === 'BLOCKED')
  return open.length === 1 && open[0]!.code === 'MATERIAL'
}

/**
 * owr-ov-b1 (the override kit; BLOCKS B13, B14, B16): the release may be pressed — every BLOCKED check is a short material (the
 * dialog's reason) or one this person passes with a reason (the server's `overridable`: "Release anyway…" asks it after the press).
 */
export function releasePassable(check: ReleaseCheck | null): boolean {
  if (!check) return false
  return check.checks.every((entry) => entry.state !== 'BLOCKED' || entry.code === 'MATERIAL' || entry.overridable === true)
}

/** owr-ov-b1: the release dialog asks the material reason — a material is short and nothing else holds it but passable checks. */
export function materialAsked(check: ReleaseCheck | null): boolean {
  return releasePassable(check) && (check?.checks.some((entry) => entry.state === 'BLOCKED' && entry.code === 'MATERIAL') ?? false)
}

// ---- the size run --------------------------------------------------------------------------------------------------------------

export const SIZE_LAYERS = ['quantity', 'cut', 'bundled', 'sewn', 'finished', 'balance'] as const
export type SizeLayer = (typeof SIZE_LAYERS)[number]

export interface SizeRun {
  readonly colours: Array<{ key: string; label: string; offered: string[] }>
  readonly sizes: Array<{ key: string; label: string }>
  readonly value: Record<string, Record<string, number>>
  /** The layer counts nothing yet (a draft, or no cell counts the step). */
  readonly uncounted: boolean
}

/**
 * The colour × size grid of one layer: the ordered quantity, or what the floor counted (cut, bundled, sewn, finished),
 * or what is left (quantity − finished). Sizes in the style's scale order; a size a colourway has no cell in is "not
 * offered". A cell the step does not count reads 0 only when the layer counts something elsewhere; else `uncounted`.
 */
export function sizeRunOf(workOrder: Pick<WorkOrder, 'cells' | 'style'>, layer: SizeLayer): SizeRun {
  const used = new Set(workOrder.cells.map((cell) => cell.size))
  const order = workOrder.style.sizes.filter((size) => used.has(size))
  for (const size of used) if (!order.includes(size)) order.push(size)
  const colours = new Map<string, { key: string; label: string; offered: string[] }>()
  const value: Record<string, Record<string, number>> = {}
  let counted = layer === 'quantity'
  for (const cell of workOrder.cells) {
    const key = cell.colourwayCode
    if (!colours.has(key)) colours.set(key, { key, label: `${cell.colourwayCode} · ${cell.colourwayName}`, offered: [] })
    colours.get(key)!.offered.push(cell.size)
    const row = (value[key] ??= {})
    const shown =
      layer === 'quantity' ? cell.quantity
        : layer === 'balance' ? (cell.progress.finished === null ? null : Math.max(0, cell.quantity - cell.progress.finished))
          : cell.progress[layer]
    if (shown !== null) counted = true
    row[cell.size] = (row[cell.size] ?? 0) + (shown ?? 0)
  }
  return { colours: [...colours.values()], sizes: order.map((size) => ({ key: size, label: sized(size) })), value, uncounted: !counted }
}

/** The totals the overview shows beside the grid: pieces, and each step summed (null when nothing counts it). */
export function stepTotals(workOrder: Pick<WorkOrder, 'cells'>): Record<'cut' | 'bundled' | 'sewn' | 'finished', number | null> {
  const sum = (step: 'cut' | 'bundled' | 'sewn' | 'finished') => {
    const values = workOrder.cells.map((cell) => cell.progress[step]).filter((value): value is number => value !== null)
    return values.length ? values.reduce((total, value) => total + value, 0) : null
  }
  return { cut: sum('cut'), bundled: sum('bundled'), sewn: sum('sewn'), finished: sum('finished') }
}

/** A draft's cells as the editor's value (colourway × size → pieces) and back, per order line (the API's unit). */
export function draftGrid(workOrder: Pick<WorkOrder, 'cells'>): Record<string, Record<string, number>> {
  const value: Record<string, Record<string, number>> = {}
  for (const cell of workOrder.cells) (value[cell.colourwayCode] ??= {})[cell.size] = cell.quantity
  return value
}

/** The grid one count beside the other, so a form keeps the counts somebody typed and lets the others follow (lib/typed-cell/form). */
const CELL_MARK = '\u0000'
export const flatGrid = (grid: Readonly<Record<string, Readonly<Record<string, number>>>>): Record<string, number> =>
  Object.fromEntries(Object.entries(grid).flatMap(([colour, sizes]) => Object.entries(sizes).map(([size, count]) => [`${colour}${CELL_MARK}${size}`, count])))
export const cellOf = (key: string): { readonly colour: string; readonly size: string } => {
  const [colour = '', size = ''] = key.split(CELL_MARK)
  return { colour, size }
}
export function gridOf(flat: Readonly<Record<string, number>>): Record<string, Record<string, number>> {
  const grid: Record<string, Record<string, number>> = {}
  for (const [key, count] of Object.entries(flat)) (grid[cellOf(key).colour] ??= {})[cellOf(key).size] = count
  return grid
}

/** The PUT body's cells for an edited grid: every cell of the draft with its new count (0 removes it). */
export function cellsBody(workOrder: Pick<WorkOrder, 'cells'>, grid: Readonly<Record<string, Readonly<Record<string, number>>>>): Array<{ salesOrderLineId: string; size: string; quantity: number }> {
  // B-W2b-284: a sample cell of no order line is never set here (its work order's sizes are its round's: `sizesFromRound`).
  return workOrder.cells.flatMap((cell) => (cell.salesOrderLineId === null ? [] : [{ salesOrderLineId: cell.salesOrderLineId, size: cell.size, quantity: grid[cell.colourwayCode]?.[cell.size] ?? 0 }]))
}

/** B-W2b-284: a sample work order made for no order line: its sizes are its round's, never edited on the work order. */
export const sizesFromRound = (workOrder: Pick<WorkOrder, 'kind' | 'cells'>): boolean => workOrder.kind === 'SAMPLE' && workOrder.cells.some((cell) => cell.salesOrderLineId === null)

export function gridChanged(workOrder: Pick<WorkOrder, 'cells'>, grid: Readonly<Record<string, Readonly<Record<string, number>>>>): boolean {
  return workOrder.cells.some((cell) => (grid[cell.colourwayCode]?.[cell.size] ?? 0) !== cell.quantity)
}

// ---- cutting -------------------------------------------------------------------------------------------------------------------

export interface HideBar {
  readonly issued: number
  /** Each part's share of what was issued, in whole percent (they add up to 100 when anything was issued). */
  readonly parts: Array<{ part: 'cut' | 'waste' | 'returned' | 'left'; value: string; percent: number }>
}

/** A hide's area bar (cut + waste + returned + left = issued, the API's base unit). */
export function hideBar(hide: CutLog['hides'][number]): HideBar {
  const issued = Number(hide.issued)
  const parts = (['cut', 'waste', 'returned', 'left'] as const).map((part) => ({ part, value: hide[part], amount: Math.max(0, Number(hide[part])) }))
  const shares = parts.map((entry) => (issued > 0 ? (entry.amount / issued) * 100 : 0))
  // Whole percents that still add up to 100 (largest remainder).
  const floors = shares.map(Math.floor)
  let left = issued > 0 ? 100 - floors.reduce((sum, value) => sum + value, 0) : 0
  const order = shares.map((share, index) => ({ index, rest: share - floors[index]! })).sort((a, b) => b.rest - a.rest)
  for (const entry of order) {
    if (left <= 0) break
    floors[entry.index]! += 1
    left -= 1
  }
  return { issued, parts: parts.map((entry, index) => ({ part: entry.part, value: entry.value, percent: floors[index]! })) }
}

export type CorrectHold = 'reversal' | 'reversed' | 'usedUp' | 'notOpen' | 'noRight' | null

/**
 * Whether the office may correct an entry, before asking (the API checks again: a bundle that names it answers 409 in
 * words): a live cut of an open work order; of a used-up hide only its closing cut (correcting it opens the hide again).
 */
export function correctHold(entry: CutEntry, log: CutLog, can: ProductionCan): CorrectHold {
  if (entry.reversalOfId) return 'reversal'
  if (!entry.live || entry.reversedById) return 'reversed'
  if (!can.correctCuts) return 'noRight'
  if (!['RELEASED', 'IN_PROGRESS'].includes(log.workOrder.status)) return 'notOpen'
  const hide = log.hides.find((row) => row.hideId === entry.hideId)
  if (hide && (hide.state === 'CONSUMED' || hide.state === 'SCRAPPED') && !entry.closing) return 'usedUp'
  return null
}

/** The pieces of an entry, grouped by cell ("BLK 50: sleeve 2, body 2"). */
export function entryPieces(entry: CutEntry): Array<{ cell: string; parts: Array<{ part: string; pieces: number }> }> {
  const cells = new Map(entry.cells.map((cell) => [cell.workOrderSizeId, `${cell.colourwayCode} ${cell.size}`]))
  const grouped = new Map<string, Array<{ part: string; pieces: number }>>()
  for (const piece of entry.pieces) {
    const cell = cells.get(piece.workOrderSizeId) ?? '—'
    const list = grouped.get(cell) ?? []
    list.push({ part: piece.part, pieces: piece.pieces })
    grouped.set(cell, list)
  }
  return [...grouped.entries()].map(([cell, parts]) => ({ cell, parts }))
}

// ---- bundles -------------------------------------------------------------------------------------------------------------------

/**
 * The scanned operation a bundle waits at: the first scanned operation (routing order) it is not done at, or null when
 * it is done at every one (finished) or void. `scanned` are the work order's scanned operations' seqs in order.
 */
export function waitingAt(bundle: Pick<BundleRow, 'status' | 'doneAt' | 'part'>, scanned: readonly number[]): number | null {
  if (bundle.status !== 'ACTIVE') return null
  const done = new Set(bundle.doneAt)
  return scanned.find((seq) => !done.has(seq)) ?? null
}

/** Why a bundle's ticket may not be reprinted (its box stays off with the reason), or null. */
export function reprintHold(bundle: Pick<BundleRow, 'status'>, workOrderStatus: WorkOrderStatus): 'void' | 'notOpen' | null {
  if (bundle.status !== 'ACTIVE') return 'void'
  if (workOrderStatus !== 'RELEASED' && workOrderStatus !== 'IN_PROGRESS') return 'notOpen'
  return null
}

export const REPRINT_REASONS = ['lost', 'damaged', 'unreadable'] as const
export type ReprintReason = (typeof REPRINT_REASONS)[number] | 'other'

// ---- errors in this app's words -------------------------------------------------------------------------------------------------

const CUT_CODES = new Set(['WORK_ORDER_NOT_OPEN', 'HIDE_USED_UP', 'NOT_A_CUT', 'REVERSED_ALREADY', 'IN_BUNDLE'])
const BUNDLE_CODES = new Set(['WORK_ORDER_NOT_OPEN', 'VOIDED', 'SCANNED', 'REPLACED', 'FLOOR_NOT_READY'])

/** A failed read, as a message key. */
export function readProblem(error: unknown): string {
  if (!isApiError(error)) return 'error.read'
  if (error.kind === 'forbidden') return 'error.forbidden'
  if (error.kind === 'unavailable') return 'error.offline'
  return 'error.read'
}

/**
 * A refused write, as words: a cutting or bundle refusal by its code (`refusal/<CODE>`), bars of the planning board that
 * book an operation the change would take away (`scheduleSlots/<WORKING|PUBLISHED>/<slot>`, B-W2a-F3), a changed record
 * (409 without a refusal: read again), no right, a bad request, no answer.
 */
export function writeProblem(error: unknown, area: 'workOrder' | 'cut' | 'bundle' = 'workOrder'): Phrase {
  if (!isApiError(error)) return phrase('error.write')
  const refusal = error.issues.map(issuePath).find((path) => path.startsWith('refusal/'))
  const code = refusal?.split('/')[1]
  if (code && area === 'cut' && CUT_CODES.has(code)) return phrase(`refusal.cut.${code}`)
  if (code && area === 'bundle' && BUNDLE_CODES.has(code)) return phrase(`refusal.bundle.${code}`)
  if (code) return phrase('refusal.other')
  const booked = error.issues.map(issuePath).filter((path) => path.startsWith('scheduleSlots/'))
  if (booked.some((path) => path.startsWith('scheduleSlots/PUBLISHED/'))) return phrase('error.scheduledPublished')
  if (booked.length > 0) return phrase('error.scheduled', { count: booked.length })
  switch (error.kind) {
    case 'conflict':
      return phrase(area === 'workOrder' ? 'error.changed' : 'error.conflict')
    case 'forbidden':
    case 'step_up':
      return phrase('error.forbidden')
    case 'not_found':
      return phrase('error.gone')
    case 'invalid':
      return phrase(area === 'bundle' ? 'error.printer' : 'error.invalid')
    case 'unavailable':
      return phrase('error.offline')
    default:
      return phrase('error.write')
  }
}

/** The release's refusal: which checks hold it (`checks/<CODE>…`, `cells/…`, `materials/…`), as check codes. */
export function releaseRefusalCodes(error: unknown): ReleaseCheckCode[] {
  if (!isApiError(error) || error.kind !== 'conflict') return []
  const codes = new Set<ReleaseCheckCode>()
  for (const path of error.issues.map(issuePath)) {
    const [head, second, third] = path.split('/')
    if (head === 'checks' && second) codes.add(second as ReleaseCheckCode)
    if (head === 'materials') codes.add('MATERIAL')
    // B-W2a-46: a hold that blocks the release.
    if (head === 'holds') codes.add('HOLDS')
    if (head === 'cells') codes.add(third === 'certificate' ? 'CERTIFICATE' : third === 'bom' ? 'BOM' : 'CELLS')
  }
  return [...codes]
}


/** A live change that touches this work order (its id in the event's fields), or any work order (list pages). */
export function liveTouches(change: { type: string; fields: Readonly<Record<string, unknown>> }, workOrderId?: string): boolean {
  const ours = change.type.startsWith('workorder.') || change.type.startsWith('production.')
  if (!ours) return false
  if (!workOrderId) return true
  return change.fields.workOrderId === workOrderId
}
