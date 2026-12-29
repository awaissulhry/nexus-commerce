/**
 * ISR v2 ST-3 — the Overview's bulk actions (boards S02, S02b, S02c, S14), as pure functions. No React: the tests import
 * it in Node.
 *
 * Every action works on OWN WAREHOUSE rows only (one row = one product at one own warehouse = one change). Amazon FBA
 * and Shopify levels are never a target: the Overview's rows hold own warehouse shelves only, and nothing here builds a
 * write for any other location. A ticked family counts as its sizes (all listed, §6.2 #6).
 *
 *   expandTicked(ticked, sizesOf)        the rows an action works on: a family → its sizes; rows with no own shelf apart
 *   tickedWords(expansion)               "7 rows · 5 sizes of 1 product + 2 products"
 *   typeHeld / adjustWords               why the button waits for a number; what the press will do, before it
 *   ADJUST_REASONS / reasonLabel         the same 10 reasons as one row (S01b), the Italian fiscal ones included
 *   reasonGroups / keptReason            the reasons that fit the way of the pieces first; none is chosen at the start
 *   countWay / countReason               the same rule for the count of ONE row (its cell and the product window)
 *   adjustLines / adjustSummary / adjustBody / adjustOutcome
 *                                        Adjust (S02): "Set the count" or "Add or remove", each row sent as "after, if it
 *                                        is still now" in ONE batch (one press, one Idempotency-Key); the answer per row
 *   WRITE_OFF_REASONS / parseWriteOff / chosenShelves / costOf
 *                                        Adjust as a write-off (D3 A, Stock › Insights › Slow movers): units to take off,
 *                                        a write-off reason, one shelf per product; the rest is Adjust itself
 *   undoBody / undoOutcome               Undo the saved rows: each back only while it still shows the number left
 *   moveLines / moveCheck / moveBody / moveOutcome / transferSource / transferBody / transferOutcome
 *                                        Move (S02b): a quantity per row, never above free (on hand − reserved); Move now
 *                                        (one bulk-transfer) or Make a transfer (one transfer order, one source)
 *   RESERVE_REASONS / reserveLines / reserveBody / reserveOutcome
 *   reorderLines / reorderOutcome        Set reorder point (RULING O4: kept here until Replenishment › Rules saves)
 *   pauseProductIds                      Pause selling (the old bar's POST /stock/pause)
 *   resultCounts / resultTitle / retryIds / fixableIds   the result window (S02c)
 */
import type { PauseResult } from '@/components/inventory/pauseOutcome'
import { COUNT_REASONS, DEFAULT_COUNT_REASON, type CountReason } from './countModel'
import type { OverviewRow } from './overviewModel'

// ── What an action works on ─────────────────────────────────────────────────────────────────────────────────────────

export interface BulkTarget {
  /** The row id `<productId>:<locationId>`. */
  id: string
  productId: string
  sku: string
  locationId: string
  locationCode: string
  levelId: string | null
  onHand: number
  reserved: number
  /** Free = on hand − reserved (never below 0). */
  free: number
  /** The level's own reorder point; null = the product's number. */
  levelReorderAt: number | null
  /** The number the row shows (the level's or the product's). */
  reorderAt: number | null
}

export interface TickExpansion {
  targets: BulkTarget[]
  /** Ticked families and how many of their sizes became targets. */
  families: number
  sizes: number
  /** Ticked products that are not a family (their own rows). */
  products: number
  /** Families whose sizes are not read yet: read them before the action runs. */
  unread: string[]
  /** Ticked rows with no own warehouse shelf (SKU): nothing can change them here. */
  noShelf: string[]
  /** Every product id ticked (families as themselves), for Pause. */
  productIds: string[]
}

export function targetOf(r: OverviewRow): BulkTarget | null {
  if (r.kind === 'parent' || !r.locationId || !r.locationCode) return null
  return {
    id: r.id, productId: r.productId, sku: r.sku, locationId: r.locationId, locationCode: r.locationCode, levelId: r.levelId,
    onHand: r.onHand, reserved: r.reserved, free: Math.max(0, r.onHand - r.reserved), levelReorderAt: r.levelReorderAt,
    reorderAt: r.reorderAt,
  }
}

/**
 * The rows the ticks stand for. A family stands for every size row the page shows for it (`sizesOf`; undefined = not
 * read yet → `unread`). A size ticked beside its own family counts once.
 */
export function expandTicked(
  ticked: readonly OverviewRow[],
  sizesOf: (parentId: string) => readonly OverviewRow[] | undefined,
): TickExpansion {
  const out: TickExpansion = { targets: [], families: 0, sizes: 0, products: 0, unread: [], noShelf: [], productIds: [] }
  const seen = new Set<string>()
  const products = new Set<string>()
  const add = (r: OverviewRow) => {
    if (seen.has(r.id)) return false
    seen.add(r.id)
    const t = targetOf(r)
    if (t) out.targets.push(t)
    else if (!out.noShelf.includes(r.sku)) out.noShelf.push(r.sku)
    return true
  }
  const familyIds = new Set(ticked.filter((r) => r.kind === 'parent').map((r) => r.productId))
  for (const r of ticked) {
    if (!out.productIds.includes(r.productId)) out.productIds.push(r.productId)
    if (r.kind === 'parent') {
      out.families++
      const sizes = sizesOf(r.productId)
      if (!sizes) { out.unread.push(r.productId); continue }
      for (const size of sizes) if (add(size)) out.sizes++
    } else if (r.parentId && familyIds.has(r.parentId)) {
      add(r)
    } else {
      if (add(r)) products.add(r.productId)
    }
  }
  out.products = products.size
  return out
}

/** "1 row" / "3 rows" (en-GB digits); the one plural for every bulk sentence. */
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

/** "7 rows · 5 sizes of 1 product + 2 products" (S02 selection line). */
export function tickedWords(e: TickExpansion): string {
  const parts: string[] = []
  if (e.families) parts.push(`${plural(e.sizes, 'size')} of ${plural(e.families, 'product')}`)
  if (e.products) parts.push(plural(e.products, 'product'))
  const head = plural(e.targets.length, 'row')
  return parts.length ? `${head} · ${parts.join(' + ')}` : head
}

// ── Adjust (S02) ────────────────────────────────────────────────────────────────────────────────────────────────────

/** The same 10 reasons as one row (S01b): Damage, Deterioration*, Theft, Scrap, Destruction*, Internal use*, Found,
 *  Initial load, Other, Recount (* Italian fiscal). Nothing is chosen at the start: "Damage" stood there, also over +5 pieces. */
export const ADJUST_REASONS: readonly CountReason[] = COUNT_REASONS
export const CHOOSE_REASON = 'Choose a reason'

/** Which way the pieces go: out, in, or a count of what is there. Null: nobody knows yet. */
export type PieceWay = 'out' | 'in' | 'count' | null
const FITS: Readonly<Record<Exclude<PieceWay, null>, readonly string[]>> = {
  out: ['DAMAGE', 'DETERIORATION', 'THEFT', 'SCRAP', 'DESTRUCTION', 'INTERNAL_USE', 'RECOUNT', 'OTHER'],
  in: ['FOUND', 'INITIAL_LOAD', 'RECOUNT', 'OTHER'],
  count: ['RECOUNT', 'INITIAL_LOAD', 'FOUND', 'OTHER'],
}
const FIT_WORDS: Readonly<Record<Exclude<PieceWay, null>, string>> = { out: 'For pieces that go out', in: 'For pieces that come in', count: 'For a count' }

export const pieceWay = (mode: AdjustMode, amount: number | null): PieceWay => (mode === 'set' ? 'count' : !amount ? null : amount < 0 ? 'out' : 'in')

/** The list of reasons for the way of the pieces: nobody finds pieces by theft, and none are found by taking them out. A count goes both ways,
 *  so all ten are there, the ones that fit first. Not known yet: by kind, as always. */
export function reasonGroups(way: PieceWay): Array<{ label: string; reasons: CountReason[] }> {
  if (!way) return (['Write-off', 'Adjustment', 'Count'] as const).map((g) => ({ label: g, reasons: ADJUST_REASONS.filter((r) => r.group === g) }))
  const first = FITS[way]
  const fits = { label: FIT_WORDS[way], reasons: first.map((id) => ADJUST_REASONS.find((r) => r.id === id)!) }
  return way !== 'count' ? [fits] : [
    fits,
    { label: 'Other reasons', reasons: ADJUST_REASONS.filter((r) => !first.includes(r.id)) },
  ]
}

/** The number tells the way after the reason was chosen (`chosenFor`): a reason that does not fit it goes, and a person chooses again. */
export const keptReason = (id: string, chosenFor: PieceWay, now: PieceWay): string => (id && now && now !== chosenFor && !FITS[now].includes(id) ? '' : id)

/** "Set the count" on many rows goes both ways: a row that goes up is no damage, and nothing was found where one goes down. Null: the reason fits
 *  every row that is sent. */
export function reasonMisfit(lines: readonly Pick<AdjustLine, 'target' | 'after' | 'send'>[], reasonId: string): string | null {
  const reason = ADJUST_REASONS.find((r) => r.id === reasonId)
  if (!reason) return null
  const wrong = (way: 'in' | 'out') => (FITS[way].includes(reasonId) ? 0 : lines.filter((l) => l.send && (way === 'in' ? l.after > l.target.onHand : l.after < l.target.onHand)).length)
  const up = wrong('in'), down = wrong('out')
  if (up) return `${plural(up, 'row goes', 'rows go')} up: “${reason.label}” does not fit.`
  return down ? `${plural(down, 'row goes', 'rows go')} down: “${reason.label}” does not fit.` : null
}

/** The count of ONE row (its cell, and "Set the count" in the product window): more than was there comes in, less goes out. Nothing typed, or the
 *  same number: a count, all ten reasons are there, Recount first. */
export const countWay = (seen: number, typed: number | null): Exclude<PieceWay, null> => (typed === null || typed === seen ? 'count' : typed > seen ? 'in' : 'out')

/** The reason of that count, shown and sent: what the person chose while it fits the number, else Recount. Worked out from the number on the way,
 *  so the "1" of "12" does not lose a "Found" that was chosen first. */
export const countReason = (chosen: string, way: Exclude<PieceWay, null>): string => (way === 'count' || FITS[way].includes(chosen) ? chosen : DEFAULT_COUNT_REASON)

/** "Damage · write-off", "Recount · count". */
export function reasonLabel(r: CountReason): string {
  return `${r.label} · ${r.group.toLowerCase()}`
}

/** An id that is not in the list is "Other": never a write-off that nobody chose. */
export function adjustReason(id: string): CountReason {
  return ADJUST_REASONS.find((r) => r.id === id) ?? ADJUST_REASONS.find((r) => r.id === 'OTHER')!
}

export type AdjustMode = 'set' | 'delta'
export type AdjustCheck = 'ok' | 'noChange' | 'underReserved' | 'belowZero'

export interface AdjustLine {
  target: BulkTarget
  after: number
  availableAfter: number
  check: AdjustCheck
  /** Sent in the batch. */
  send: boolean
}

/** A whole number (a sign allowed in "Add or remove"); else null. */
export function parseAmount(text: string, mode: AdjustMode): number | null {
  const t = text.trim().replace('−', '-')
  if (!(mode === 'set' ? /^\d+$/ : /^[+-]?\d+$/).test(t)) return null
  const v = Number(t)
  return Number.isSafeInteger(v) ? v : null
}

/** Why the button waits for a number. The field starts empty: a number that is filled in is sent by a person who only looks. */
export function typeHeld(text: string, amount: number | null, mode: AdjustMode): string | null {
  if (amount != null) return null
  return !text.trim() ? 'Type how many pieces' : mode === 'set' ? 'Type the count: a whole number of 0 or more.' : 'Type the change: a whole number, − to remove.'
}

/** The preview: each row's after, and whether it is sent. Below 0 is never sent; under reserved only if asked. */
export function adjustLines(targets: readonly BulkTarget[], mode: AdjustMode, amount: number | null, skipUnderReserved: boolean): AdjustLine[] {
  return targets.map((target) => {
    const after = amount == null ? target.onHand : mode === 'set' ? amount : target.onHand + amount
    const availableAfter = after - target.reserved
    let check: AdjustCheck = 'ok'
    if (after < 0) check = 'belowZero'
    else if (after === target.onHand) check = 'noChange'
    else if (after < target.reserved) check = 'underReserved'
    const send = amount != null && (check === 'ok' || (check === 'underReserved' && !skipUnderReserved))
    return { target, after, availableAfter, check, send }
  })
}

// ── Adjust as a write-off (D3 A) ────────────────────────────────────────────────────────────────────────────────────

/** What the write-off form shows beside a shelf: its bins and the cost of a unit. */
export interface WriteOffFacts { bins: string; unitCostCents: number | null }

/** The reasons booked as WRITE_OFF (the same ones as Adjust). */
export const WRITE_OFF_REASONS: readonly CountReason[] = ADJUST_REASONS.filter((r) => r.group === 'Write-off')

/** The units typed (1 or more, no sign) as the change Adjust sends (−units); anything else → null. */
export function parseWriteOff(text: string): number | null {
  const v = /^\d+$/.test(text.trim()) ? Number(text.trim()) : 0
  return v >= 1 && Number.isSafeInteger(v) ? -v : null
}

/** One shelf per product: the only one, or the one the person picked. `unpicked`: the SKUs that still need a pick. */
export function chosenShelves(targets: readonly BulkTarget[], picked: Readonly<Record<string, string>>): { groups: BulkTarget[][]; chosen: BulkTarget[]; unpicked: string[] } {
  const by = new Map<string, BulkTarget[]>()
  for (const t of targets) by.set(t.productId, [...(by.get(t.productId) ?? []), t])
  const groups = [...by.values()]
  const chosen: BulkTarget[] = []
  const unpicked: string[] = []
  for (const g of groups) {
    const one = g.length === 1 ? g[0] : g.find((t) => t.id === picked[g[0].productId])
    if (one) chosen.push(one)
    else unpicked.push(g[0].sku)
  }
  return { groups, chosen, unpicked }
}

/** Cents at cost of the units that leave; null when a unit cost is not known. */
export function costOf(lines: readonly AdjustLine[], facts: (t: BulkTarget) => WriteOffFacts): number | null {
  let cents = 0
  for (const l of lines) {
    const cost = facts(l.target).unitCostCents
    if (cost == null) return null
    cents += cost * (l.target.onHand - l.after)
  }
  return cents
}

export const CHECK_WORDS: Readonly<Record<AdjustCheck, string>> = {
  ok: 'Ok', noChange: 'No change · skipped', underReserved: 'Under reserved', belowZero: 'Below 0 · skipped',
}

export interface AdjustSummary { change: number; skipped: number; units: number; underReserved: number }

export function adjustSummary(lines: readonly AdjustLine[]): AdjustSummary {
  const sent = lines.filter((l) => l.send)
  return {
    change: sent.length,
    skipped: lines.length - sent.length,
    units: sent.reduce((sum, l) => sum + (l.after - l.target.onHand), 0),
    underReserved: lines.filter((l) => l.check === 'underReserved').length,
  }
}

/** What the press will do, before it: "5 sizes change · 5 pieces go out · 2 skipped". */
export function adjustWords(lines: readonly AdjustLine[], amount: number | null): string {
  const sizes = (list: readonly AdjustLine[]) => new Set(list.map((l) => l.target.productId)).size
  if (amount == null) return `Nothing typed yet · ${plural(sizes(lines), 'size')} ticked`
  const sent = lines.filter((l) => l.send)
  const moved = sent.map((l) => l.after - l.target.onHand)
  const come = moved.filter((d) => d > 0).reduce((a, d) => a + d, 0), go = -moved.filter((d) => d < 0).reduce((a, d) => a + d, 0)
  const pieces = come ? `${plural(come, 'piece')} ${come === 1 ? 'comes' : 'come'} in${go ? `, ${go.toLocaleString('en-GB')} ${go === 1 ? 'goes' : 'go'} out` : ''}` : go ? `${plural(go, 'piece')} ${go === 1 ? 'goes' : 'go'} out` : ''
  const skipped = lines.length - sent.length
  return [`${plural(sizes(sent), 'size changes', 'sizes change')}`, pieces, skipped ? `${skipped.toLocaleString('en-GB')} skipped` : ''].filter(Boolean).join(' · ')
}

/** "−5 units" / "+3 units" / "0 units" with a true minus. */
export function signedUnits(n: number): string {
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${plural(Math.abs(n), 'unit')}`
}

export interface AdjustChange { productId: string; locationId: string; value: number; expected: number }
export interface AdjustBody { reason: CountReason['code']; notes: string | null; changes: AdjustChange[] }

/** The note keeps the person's pick ("[DAMAGE] Water damage, shelf A-03"), as one row does; "Other" writes no prefix. */
export function adjustNotes(reasonId: string, note: string): string | null {
  const r = adjustReason(reasonId)
  const text = note.trim()
  const prefix = r.id === 'OTHER' ? '' : `[${r.id}]`
  return [prefix, text].filter(Boolean).join(' ') || null
}

/** ONE batch for the press: every sent row as "after, if it is still now" (compare-and-swap per row). */
export function adjustBody(lines: readonly AdjustLine[], reasonId: string, note: string): AdjustBody {
  return {
    reason: adjustReason(reasonId).code,
    notes: adjustNotes(reasonId, note),
    changes: lines.filter((l) => l.send).map((l) => ({ productId: l.target.productId, locationId: l.target.locationId, value: l.after, expected: l.target.onHand })),
  }
}

// ── The result (S02c) ───────────────────────────────────────────────────────────────────────────────────────────────

export type ResultState = 'saved' | 'notSaved' | 'skipped' | 'unknown'

export type ResultFix =
  | { kind: 'adjust'; label: string; value: number; expected: number }
  | { kind: 'move'; label: string; quantity: number }

export interface ResultRow {
  /** The target id. */
  id: string
  productId: string
  locationId: string
  sku: string
  where: string
  state: ResultState
  /** "4 → 3" or the reason, in the server's words where it gave some. */
  detail: string
  code?: string
  /** On hand before / after (saved rows: Undo needs both). */
  before?: number
  after?: number
  /** The on hand the server holds now (a refused row). */
  current?: number | null
  fix?: ResultFix
}

export const UNKNOWN_ROW = 'No answer from the server. Safe to retry: the same key never changes it twice.'

const RUNNING_PREFIX = 'The same request is still running.'

/** The answer did not say what happened (no answer, a gateway, the proxy's plain 500, or the same key still running). */
export function outcomeUnknown(status: number, body: unknown): boolean {
  if (status === 0 || [502, 503, 504].includes(status)) return true
  if (status >= 500 && (body === null || typeof body !== 'object')) return true
  const error = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined
  return status === 409 && typeof error === 'string' && error.startsWith(RUNNING_PREFIX)
}

function wordsOf(body: unknown, fallback: string): { words: string; code: string | undefined } {
  const b = (body && typeof body === 'object' ? body : {}) as { error?: unknown; code?: unknown }
  const words = typeof b.error === 'string' && b.error.trim() ? b.error.trim() : fallback
  return { words, code: typeof b.code === 'string' ? b.code : undefined }
}

const rowBase = (t: BulkTarget) => ({ id: t.id, productId: t.productId, locationId: t.locationId, sku: t.sku, where: t.locationCode })

const ADJUST_SKIP_WORDS: Readonly<Record<Exclude<AdjustCheck, 'ok'>, (l: AdjustLine) => string>> = {
  belowZero: () => 'Would go below 0',
  underReserved: (l) => `Under reserved (${l.target.reserved} reserved; you chose to skip)`,
  noChange: (l) => `Already ${l.target.onHand}: nothing to change`,
}

interface AdjustAnswerRow { productId?: string; locationId?: string; ok?: boolean; noop?: boolean; quantity?: number; error?: string; code?: string; current?: number }

/**
 * What one Adjust (or a per-row fix) did, row by row: saved, not saved with the server's words and a fix where one
 * exists (409 STALE_ON_HAND → "Use 8 → 7"), skipped before sending, or unknown when the answer was lost.
 */
export function adjustOutcome(lines: readonly AdjustLine[], mode: AdjustMode, status: number, body: unknown): ResultRow[] {
  const unknown = outcomeUnknown(status, body)
  const ok = status >= 200 && status < 300
  const results = ok && body && typeof body === 'object' && Array.isArray((body as { results?: unknown }).results)
    ? ((body as { results: AdjustAnswerRow[] }).results)
    : []
  const whole = ok ? null : wordsOf(body, `The server refused the change (${status}). Nothing was changed.`)
  return lines.map((l): ResultRow => {
    const base = rowBase(l.target)
    if (!l.send) return { ...base, state: 'skipped', detail: l.check === 'ok' ? 'Not sent' : ADJUST_SKIP_WORDS[l.check](l) }
    if (unknown) return { ...base, state: 'unknown', detail: UNKNOWN_ROW, before: l.target.onHand, after: l.after }
    if (whole) return { ...base, state: 'notSaved', detail: whole.words, code: whole.code ?? `HTTP_${status}` }
    const r = results.find((x) => x.productId === l.target.productId && x.locationId === l.target.locationId)
    if (!r) return { ...base, state: 'unknown', detail: 'The server did not answer for this row. Load the new numbers before you change it again.' }
    if (r.ok) {
      const after = typeof r.quantity === 'number' ? r.quantity : l.after
      return { ...base, state: 'saved', detail: r.noop ? `Already ${after}` : `${l.target.onHand} → ${after}`, before: l.target.onHand, after }
    }
    const code = r.code ?? 'FAILED'
    const current = typeof r.current === 'number' ? r.current : null
    if (code === 'STALE_ON_HAND' && current != null) {
      const value = mode === 'delta' ? current + (l.after - l.target.onHand) : l.after
      return {
        ...base, state: 'notSaved', code, current,
        detail: `On hand changed: it is ${current} now, you saw ${l.target.onHand}. Not changed.`,
        ...(value >= 0 && value !== current ? { fix: { kind: 'adjust' as const, label: `Use ${current} → ${value}`, value, expected: current } } : {}),
      }
    }
    const words = r.error?.trim() || 'The server refused this row.'
    return { ...base, state: 'notSaved', code, current, detail: `${words} (${code})` }
  })
}

/** The shelves Pause selling set down, as saved rows: Undo takes them like the rows of an Adjust. */
export function pausedRows(levels: PauseResult['levels']): ResultRow[] {
  return (levels ?? []).map((l) => ({
    id: `${l.productId}:${l.locationId}`, productId: l.productId, locationId: l.locationId, sku: l.sku, where: l.location,
    state: 'saved', detail: `${l.before} → ${l.after}`, before: l.before, after: l.after,
  }))
}

/** Undo: each saved row back to its number before, only while it still shows the number left. ONE batch, its own key. */
export function undoBody(rows: readonly ResultRow[]): AdjustBody {
  return {
    reason: 'INVENTORY_COUNT',
    notes: '[UNDO]',
    changes: rows.filter((r) => r.state === 'saved' && r.before != null && r.after != null && r.before !== r.after)
      .map((r) => ({ productId: r.productId, locationId: r.locationId, value: r.before!, expected: r.after! })),
  }
}

/** What Undo did: "Put back" or "Not put back" with why ("You left 1; it is 0 now. Not changed."). */
export function undoOutcome(rows: readonly ResultRow[], status: number, body: unknown): ResultRow[] {
  const sent = rows.filter((r) => r.state === 'saved' && r.before != null && r.after != null && r.before !== r.after)
  const lines: AdjustLine[] = sent.map((r) => ({
    target: { id: r.id, productId: r.productId, sku: r.sku, locationId: r.locationId, locationCode: r.where, levelId: null, onHand: r.after!, reserved: 0, free: r.after!, levelReorderAt: null, reorderAt: null },
    after: r.before!, availableAfter: r.before!, check: 'ok', send: true,
  }))
  return adjustOutcome(lines, 'set', status, body).map((r, i) => {
    if (r.state !== 'notSaved' || r.code !== 'STALE_ON_HAND') return { ...r, fix: undefined }
    return { ...r, fix: undefined, detail: `You left ${sent[i].after}; it is ${r.current ?? '—'} now. Not changed.` }
  })
}

// ── Move (S02b) ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface MoveLine {
  target: BulkTarget
  /** A destination can take it and it has free units. */
  offered: boolean
  /** Why not offered. */
  why: string | null
}

export function moveLines(targets: readonly BulkTarget[], toLocationId: string | null, toCode: string | null): MoveLine[] {
  return targets.map((target) => {
    if (toLocationId && target.locationId === toLocationId) return { target, offered: false, why: `Already at ${toCode ?? 'the destination'}` }
    if (target.free <= 0) return { target, offered: false, why: target.onHand > 0 ? 'Nothing free: every unit is reserved' : 'Nothing on the shelf' }
    return { target, offered: true, why: null }
  })
}

/** All that is free, in every row that can go: one press, when a person asks for it. A move starts with nothing. */
export function allFree(lines: readonly MoveLine[]): Record<string, number> {
  return Object.fromEntries(lines.filter((l) => l.offered).map((l) => [l.target.id, l.target.free]))
}

export interface MoveCheck {
  /** Rows asking for more than is free (never sent). */
  over: string[]
  /** Rows with a quantity that is not a whole number of 0 or more. */
  invalid: string[]
  rows: number
  units: number
  sendable: boolean
}

export function moveCheck(lines: readonly MoveLine[], qty: Readonly<Record<string, number>>, toLocationId: string | null): MoveCheck {
  const over: string[] = []
  const invalid: string[] = []
  let rows = 0
  let units = 0
  for (const l of lines) {
    if (!l.offered) continue
    const q = qty[l.target.id] ?? 0
    if (!Number.isInteger(q) || q < 0) { invalid.push(l.target.id); continue }
    if (q > l.target.free) { over.push(l.target.id); continue }
    if (q > 0) { rows++; units += q }
  }
  return { over, invalid, rows, units, sendable: !!toLocationId && rows > 0 && over.length === 0 && invalid.length === 0 }
}

/** "Only 6 free: 3 are reserved" under a quantity above free. */
export function overWords(t: BulkTarget): string {
  return `Only ${t.free} free: ${t.reserved} ${t.reserved === 1 ? 'is' : 'are'} reserved`
}

export interface MoveBody { toLocationId: string; items: Array<{ productId: string; fromLocationId: string; quantity: number }> }

/** ONE bulk-transfer for the press: only offered rows with a quantity, never above free (the server checks again). */
export function moveBody(lines: readonly MoveLine[], qty: Readonly<Record<string, number>>, toLocationId: string): MoveBody {
  return {
    toLocationId,
    items: lines
      .filter((l) => l.offered && (qty[l.target.id] ?? 0) > 0 && (qty[l.target.id] ?? 0) <= l.target.free)
      .map((l) => ({ productId: l.target.productId, fromLocationId: l.target.locationId, quantity: qty[l.target.id] })),
  }
}

interface MoveAnswer {
  saved?: Array<{ productId: string; fromLocationId: string; quantity: number; transferNumber?: string }>
  notSaved?: Array<{ productId: string; fromLocationId: string; quantity: number | null; code: string; error: string; free?: number }>
  skipped?: Array<{ productId: string; fromLocationId: string; reason: string }>
}

/** What one Move did, row by row; a row refused for INSUFFICIENT_AVAILABLE offers "Move 5 instead". */
export function moveOutcome(lines: readonly MoveLine[], qty: Readonly<Record<string, number>>, toCode: string, status: number, body: unknown): ResultRow[] {
  const unknown = outcomeUnknown(status, body)
  const ok = status >= 200 && status < 300
  const answer = (ok && body && typeof body === 'object' ? body : {}) as MoveAnswer
  const whole = ok ? null : wordsOf(body, `The server refused the move (${status}). Nothing moved.`)
  const same = (t: BulkTarget) => (x: { productId: string; fromLocationId: string }) => x.productId === t.productId && x.fromLocationId === t.locationId
  return lines.map((l): ResultRow => {
    const t = l.target
    const base = rowBase(t)
    const q = qty[t.id] ?? 0
    if (!l.offered) return { ...base, state: 'skipped', detail: l.why ?? 'Not offered' }
    if (q <= 0) return { ...base, state: 'skipped', detail: 'You chose 0 units' }
    if (q > t.free) return { ...base, state: 'skipped', detail: `${overWords(t)} (not sent)` }
    if (unknown) return { ...base, state: 'unknown', detail: UNKNOWN_ROW }
    if (whole) return { ...base, state: 'notSaved', detail: whole.words, code: whole.code ?? `HTTP_${status}` }
    const saved = answer.saved?.find(same(t))
    if (saved) return { ...base, state: 'saved', detail: `${t.onHand} → ${t.onHand - saved.quantity} · ${toCode} +${saved.quantity}`, before: t.onHand, after: t.onHand - saved.quantity }
    const refused = answer.notSaved?.find(same(t))
    if (refused) {
      if (refused.code === 'INSUFFICIENT_AVAILABLE' && typeof refused.free === 'number') {
        return {
          ...base, state: 'notSaved', code: refused.code,
          detail: `Only ${refused.free} ${refused.free === 1 ? 'is' : 'are'} free now at ${t.locationCode}. Reserved units never move. Nothing moved for this row.`,
          ...(refused.free > 0 ? { fix: { kind: 'move' as const, label: `Move ${refused.free} instead`, quantity: refused.free } } : {}),
        }
      }
      return { ...base, state: 'notSaved', code: refused.code, detail: `${refused.error} (${refused.code})` }
    }
    const skipped = answer.skipped?.find(same(t))
    if (skipped) return { ...base, state: 'skipped', detail: skipped.reason }
    return { ...base, state: 'unknown', detail: 'The server did not answer for this row. Load the new numbers before you move it again.' }
  })
}

/** A transfer order has ONE source: the rows' one warehouse, or why not. */
export function transferSource(lines: readonly MoveLine[], qty: Readonly<Record<string, number>>): { locationId: string; code: string } | { why: string } {
  const sending = lines.filter((l) => l.offered && (qty[l.target.id] ?? 0) > 0)
  const codes = [...new Set(sending.map((l) => l.target.locationCode))]
  if (codes.length === 0) return { why: 'No row to send' }
  if (codes.length > 1) return { why: `The rows sit in ${codes.length} warehouses (${codes.join(', ')}); a transfer has one source. Use Move now, or tick rows of one warehouse.` }
  const first = sending[0].target
  return { locationId: first.locationId, code: first.locationCode }
}

export interface TransferBody { sourceLocationId: string; destinationLocationId: string; lines: Array<{ productId: string; quantity: number }>; notes: string }

export function transferBody(lines: readonly MoveLine[], qty: Readonly<Record<string, number>>, sourceLocationId: string, destinationLocationId: string): TransferBody {
  return {
    sourceLocationId,
    destinationLocationId,
    lines: lines.filter((l) => l.offered && (qty[l.target.id] ?? 0) > 0 && (qty[l.target.id] ?? 0) <= l.target.free)
      .map((l) => ({ productId: l.target.productId, quantity: qty[l.target.id] })),
    notes: 'From Stock › Overview (bulk move)',
  }
}

/** A transfer is one order: every row saved together ("On TR-0042 (draft)"), or none with the server's words. */
export function transferOutcome(lines: readonly MoveLine[], qty: Readonly<Record<string, number>>, status: number, body: unknown): { rows: ResultRow[]; number: string | null } {
  const unknown = outcomeUnknown(status, body)
  const ok = status >= 200 && status < 300
  const number = ok && body && typeof body === 'object' ? ((body as { transfer?: { number?: string } }).transfer?.number ?? null) : null
  const whole = ok ? null : wordsOf(body, `The server refused the transfer (${status}). Nothing was made.`)
  const rows = lines.map((l): ResultRow => {
    const t = l.target
    const base = rowBase(t)
    const q = qty[t.id] ?? 0
    if (!l.offered) return { ...base, state: 'skipped', detail: l.why ?? 'Not offered' }
    if (q <= 0) return { ...base, state: 'skipped', detail: 'You chose 0 units' }
    if (unknown) return { ...base, state: 'unknown', detail: UNKNOWN_ROW }
    if (whole) return { ...base, state: 'notSaved', detail: whole.words, code: whole.code ?? `HTTP_${status}` }
    return { ...base, state: 'saved', detail: `${q} on ${number ?? 'a new transfer'} (draft: nothing moves until it ships)` }
  })
  return { rows, number }
}

// ── Reserve (S02 "Other bulk dialogs") ──────────────────────────────────────────────────────────────────────────────

export const RESERVE_REASONS = [
  { id: 'MANUAL_HOLD', label: 'Manual' },
  { id: 'PENDING_ORDER', label: 'For an order' },
  { id: 'PROMOTION', label: 'Promotion' },
] as const
export type ReserveReason = (typeof RESERVE_REASONS)[number]['id']

export interface ReserveLine { target: BulkTarget; send: boolean; why: string | null }

/** Each row reserves the same units; a row with fewer free units is skipped (with its number), never part-reserved. */
export function reserveLines(targets: readonly BulkTarget[], units: number | null): ReserveLine[] {
  return targets.map((target) => {
    if (units == null || units <= 0) return { target, send: false, why: 'No units' }
    if (target.free <= 0) return { target, send: false, why: 'Nothing free: 0 available' }
    if (target.free < units) return { target, send: false, why: `Only ${target.free} free` }
    return { target, send: true, why: null }
  })
}

export interface ReserveBody { productId: string; locationId: string; quantity: number; reason: ReserveReason; orderId?: string; ttlMs?: number; note?: string }

/** One row's reserve. `until` empty = until released; a past time is refused before sending (null). */
export function reserveBody(t: BulkTarget, units: number, reason: ReserveReason, orderId: string, untilMs: number | null, nowMs: number, note = ''): ReserveBody | null {
  if (untilMs != null && untilMs <= nowMs) return null
  const order = orderId.trim(), words = note.trim()
  return {
    productId: t.productId, locationId: t.locationId, quantity: units, reason,
    ...(order ? { orderId: order } : {}),
    ...(untilMs != null ? { ttlMs: untilMs - nowMs } : {}),
    ...(words ? { note: words } : {}),
  }
}

/** One row's reserve answer (the shared pool's 409 keeps its words). */
export function reserveOutcome(t: BulkTarget, units: number, status: number, body: unknown): ResultRow {
  const base = rowBase(t)
  if (outcomeUnknown(status, body)) return { ...base, state: 'unknown', detail: UNKNOWN_ROW }
  if (status >= 200 && status < 300) return { ...base, state: 'saved', detail: `${units} reserved · ${t.free} → ${t.free - units} available` }
  const { words, code } = wordsOf(body, `The server refused the reserve (${status}). Nothing was reserved.`)
  return { ...base, state: 'notSaved', code: code ?? `HTTP_${status}`, detail: code ? `${words} (${code})` : words }
}

// ── Set reorder point (RULING O4) ───────────────────────────────────────────────────────────────────────────────────

export interface ReorderLine { target: BulkTarget; send: boolean; why: string | null }

/** Why "Set reorder point" waits. An empty field is no answer: "the product's own number" is said with its tick. */
export function reorderHeld(text: string, own: boolean): string | null {
  if (own) return null
  return !text.trim() ? 'Type a number, or tick “Use the product’s own number”.' : parseAmount(text, 'set') == null ? 'A whole number of 0 or more.' : null
}

/** `value` null = use the product's own number. A row already there, or with no stock level, is not sent. */
export function reorderLines(targets: readonly BulkTarget[], value: number | null): ReorderLine[] {
  return targets.map((target) => {
    if (!target.levelId) return { target, send: false, why: 'No stock level yet' }
    if (target.levelReorderAt === value) return { target, send: false, why: value == null ? 'Already uses the product’s number' : `Already at ${value}` }
    return { target, send: true, why: null }
  })
}

export function reorderOutcome(t: BulkTarget, value: number | null, status: number, body: unknown): ResultRow {
  const base = rowBase(t)
  if (outcomeUnknown(status, body)) return { ...base, state: 'unknown', detail: 'No answer from the server. Setting the same number again is safe.' }
  const before = t.levelReorderAt == null ? 'product’s number' : String(t.levelReorderAt)
  const after = value == null ? 'product’s number' : String(value)
  if (status >= 200 && status < 300) return { ...base, state: 'saved', detail: `${before} → ${after}` }
  const { words, code } = wordsOf(body, `The server refused the reorder point (${status}).`)
  return { ...base, state: 'notSaved', code: code ?? `HTTP_${status}`, detail: words }
}

// ── Pause selling (the old bulk bar) ────────────────────────────────────────────────────────────────────────────────

/** POST /stock/pause takes products (a family = its whole family); FBA is never written by it. */
export function pauseProductIds(e: TickExpansion): string[] {
  return [...e.productIds]
}

// ── The result window (S02c) ────────────────────────────────────────────────────────────────────────────────────────

export interface ResultCounts { saved: number; notSaved: number; skipped: number; unknown: number; sent: number; total: number }

export function resultCounts(rows: readonly ResultRow[]): ResultCounts {
  const c = { saved: 0, notSaved: 0, skipped: 0, unknown: 0 }
  for (const r of rows) c[r.state]++
  return { ...c, sent: c.saved + c.notSaved + c.unknown, total: rows.length }
}

/** "Adjust: 3 of 5 saved"; Undo says "Undo: 2 of 3 put back". */
export function resultTitle(action: string, c: ResultCounts, savedWord = 'saved'): string {
  if (c.sent === 0) return `${action}: nothing sent`
  if (c.saved === c.sent) return `${action}: ${c.saved === 1 ? 'the row' : `all ${c.sent}`} ${savedWord}`
  return `${action}: ${c.saved} of ${c.sent} ${savedWord}`
}

/** "3 saved · 2 not saved · 2 skipped of 7 rows" (and "1 not sure"). */
export function resultLine(c: ResultCounts, savedWord = 'saved', notWord = 'not saved'): string {
  const parts = [`${c.saved} ${savedWord}`]
  if (c.notSaved) parts.push(`${c.notSaved} ${notWord}`)
  if (c.unknown) parts.push(`${c.unknown} not sure`)
  if (c.skipped) parts.push(`${c.skipped} skipped`)
  return `${parts.join(' · ')} of ${plural(c.total, 'row')}`
}

/** The rows "Retry" sends again: no known outcome, or a server failure that names no rule. Never a refusal by rule. */
export function retryIds(rows: readonly ResultRow[]): string[] {
  return rows.filter((r) => r.state === 'unknown' || (r.state === 'notSaved' && (r.code === 'FAILED' || r.code === 'HTTP_500'))).map((r) => r.id)
}

/** The rows with their own fix button ("Use 8 → 7", "Move 5 instead"). */
export function fixableIds(rows: readonly ResultRow[]): string[] {
  return rows.filter((r) => r.state === 'notSaved' && r.fix).map((r) => r.id)
}

/** Saved rows Undo can put back. */
export function undoable(rows: readonly ResultRow[]): ResultRow[] {
  return rows.filter((r) => r.state === 'saved' && r.before != null && r.after != null && r.before !== r.after)
}

/** The toast after a bulk change: "3 saved · 2 not saved". */
export function toastWords(c: ResultCounts): string {
  const parts = [`${c.saved} saved`]
  if (c.notSaved) parts.push(`${c.notSaved} not saved`)
  if (c.unknown) parts.push(`${c.unknown} not sure`)
  return parts.join(' · ')
}

/** Row results replaced by the rows of a later send (a Retry or a fix), by id. */
export function mergeResults(rows: readonly ResultRow[], next: readonly ResultRow[]): ResultRow[] {
  const byId = new Map(next.map((r) => [r.id, r]))
  return rows.map((r) => byId.get(r.id) ?? r)
}
