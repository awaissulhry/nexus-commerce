/**
 * What one Edit… change reaches before it is saved (SAFE-3) and the big-change confirm (board Win-confirm; plan §5 Reach
 * guard). Asked ONCE per Apply, never per keystroke: the count runs every door of the save and shares its rate limit.
 *
 *   - The units are the change's cells as the save sends them: one unit per product (its write field, the value, the
 *     field stamp of the cell the page read), the page's market and language, the row's version. The real save still
 *     counts its own exact body (the page's sender, `catalogueBulkPost.ts`), so the 2,000 cap holds even if they differ.
 *   - Whole families, ≤ 25 products per request (`familyParts`, the page sender's own cutting; SAFE-4 refuses bigger
 *     parts), the parts' counts added (`addSends`).
 *   - Above `CONFIRM_ABOVE` live listings the window asks first (`useActionConfirm`); above the cap it refuses, with the
 *     save's own words.
 *
 * Pure apart from the `reach` sender it is given.
 */
import { sheetCellStamp } from '@nexus/shared/sheet-stamp'
import type { ActionImpact } from '@/design-system/grid'
import type { BulkSavePost, BulkSaveUnitWire } from '@/design-system/grid/sheet/sheetOperation'
import type { SheetCellChange } from '@/design-system/grid/sheet/sheetUndo'
import type { SheetColumn, StudioRow } from '@/app/products/[id]/edit/_studio/sheet/master/types'
import type { ChannelSheetRow, SheetColumn as ChannelColumn } from '@/app/products/[id]/edit/_studio/sheet/channel/types'
import { wireAliasKey } from '@/app/products/[id]/edit/_studio/sheet/channel/types'
import { changeTarget } from '@/app/products/[id]/edit/_studio/sheet/channel/useChannelSheet'
import type { BulkFieldId } from '@/app/products/[id]/edit/_studio/matrix/bulk/types'
import { LIVE_PUSH_CAP, NO_SENDS, PRODUCTS_PER_REQUEST, REACH_UNREAD, addSends, familyParts, livePushCapWords, readSends, type CatalogueSends } from '../_sheet/catalogueBulkPost'

/** A change that reaches more live listings than this asks first (plan §5). */
export const CONFIRM_ABOVE = 200

export interface ReachAnswer { sends: CatalogueSends; cap: number; overCap: boolean }
/** Why the change cannot go: over the cap, or the count could not be read (nothing was saved either way). */
export class ReachRefused extends Error {}

/** The change as bulk-save units: one product per unit, the page's market and language, the version the page read. */
export function reachUnits(changes: readonly SheetCellChange[], rows: readonly StudioRow[], columns: readonly SheetColumn[], market: string, locale: string): BulkSaveUnitWire[] {
  const byRow = new Map(rows.map((r) => [r.id, r]))
  const byKey = new Map(columns.map((c) => [c.key, c]))
  const units = new Map<string, BulkSaveUnitWire & { changes: Array<Record<string, unknown>> }>()
  for (const change of changes) {
    const row = byRow.get(change.rowId)
    const column = byKey.get(change.colId)
    if (!row || !column) continue
    const cell = row.values?.[change.colId]
    const stamp = sheetCellStamp(cell as never)
    const unit = units.get(row.id) ?? { key: `reach:${row.id}`, changes: [], marketplaceContexts: [{ marketplace: market, locale }], expectedVersion: row.version }
    unit.changes.push({ id: row.id, field: column.writeField, value: change.after, column: change.colId, ...(stamp ? { expected: stamp } : {}) })
    units.set(row.id, unit)
  }
  return [...units.values()]
}

/** The error words of a refused answer (CASCADE_PART_TOO_BIG, LIVE_PUSH_CAP, a 4xx), else null. */
/** The channel view's coordinate, as its save names it. */
export interface ChannelCoord { channel: string; market: string; accountId?: string | null; locale?: string | null }

/**
 * BULK-1b — the units a channel view's save would send for these cells, by grid row (each listing its own unit): the
 * marketplace context the channel writer names ({channel, marketplace, accountId, locale, aliasKey}), the cell's write
 * target, its field stamp and the listing's version. A reset (`after` null with `reset`) is the cell's own reset.
 */
export function channelReachUnits(changes: readonly SheetCellChange[], rows: readonly ChannelSheetRow[], columns: readonly ChannelColumn[], coord: ChannelCoord,
  reset = false): BulkSaveUnitWire[] {
  const byRow = new Map(rows.map((r) => [r.rowId, r]))
  const known = new Set(columns.map((c) => c.key))
  const units = new Map<string, BulkSaveUnitWire & { changes: Array<Record<string, unknown>> }>()
  for (const change of changes) {
    const row = byRow.get(change.rowId)
    const cell = row?.values?.[change.colId]
    if (!row || !cell || !known.has(change.colId)) continue
    const stamp = sheetCellStamp(cell as never)
    const listing = row.listing as { id?: string; version?: number } | null | undefined
    const context = { channel: coord.channel, marketplace: coord.market, ...(coord.accountId ? { accountId: coord.accountId } : {}), ...(coord.locale ? { locale: coord.locale } : {}), aliasKey: wireAliasKey(row.aliasId ?? null) }
    const unit = units.get(row.rowId) ?? { key: `reach:${row.rowId}`, changes: [], marketplaceContexts: [context], expectedVersion: listing?.version ?? 0, ...(listing?.id ? { expectedListingId: listing.id } : {}) }
    unit.changes.push({ id: row.id, field: cell.writeField, value: reset ? null : change.after, column: change.colId, target: changeTarget(cell, reset ? 'reset' : undefined),
      ...(reset ? { intent: 'reset' } : {}), ...(stamp ? { expected: stamp } : {}) })
    units.set(row.rowId, unit)
  }
  return [...units.values()]
}

const errorOf = (body: unknown): string | null => {
  const error = (body as { error?: unknown } | null)?.error
  return typeof error === 'string' && error.trim() ? error : null
}

/**
 * Counts what the units reach: each part of whole families through `reach`, the counts added. Throws `ReachRefused` with
 * the words to show when the count cannot be read or a part is refused; answers `overCap` with the cap otherwise.
 */
export async function countChange(
  units: BulkSaveUnitWire[], rows: ReadonlyArray<{ id: string; parentId: string | null }>, reach: BulkSavePost, operationId: string, max = PRODUCTS_PER_REQUEST,
): Promise<ReachAnswer> {
  const familyOf = (id: string) => { const row = rows.find((r) => r.id === id); return row ? row.parentId ?? row.id : null }
  const familySize = (family: string) => rows.filter((r) => r.id === family || r.parentId === family).length
  let sends = NO_SENDS
  let cap = LIVE_PUSH_CAP
  let overCap = false
  for (const [index, part] of familyParts(units, familyOf, max, familySize).entries()) {
    const answer = await reach(`${operationId}:p${index + 1}`, part).catch(() => null)
    const body = answer ? await answer.json().catch(() => null) : null
    if (!answer?.ok || !body) throw new ReachRefused(errorOf(body) ?? REACH_UNREAD)
    const payload = body as { livePushCap?: unknown; overCap?: unknown }
    if (typeof payload.livePushCap === 'number') cap = payload.livePushCap
    if (payload.overCap === true) overCap = true
    sends = addSends(sends, readSends(body))
  }
  return { sends, cap, overCap: overCap || sends.queued > cap }
}

const num = (n: number) => n.toLocaleString('en')
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`

/** `Reaches 312 live listings on 4 markets · 6 held · 2 refused` (board Win-edit). */
export function reachWords(sends: CatalogueSends): string {
  const where = sends.markets ? ` on ${plural(sends.markets, 'market')}` : ''
  return `Reaches ${plural(sends.listings, 'live listing')}${where} · ${num(sends.held)} held · ${num(sends.refused)} refused`
}

/** Does this change ask first? Above `CONFIRM_ABOVE` live listings. */
export const needsConfirm = (sends: CatalogueSends): boolean => sends.listings > CONFIRM_ABOVE

const FIELD_WORDS: Partial<Record<BulkFieldId, { noun: string; verb: (n: number) => string; follows: string }>> = {
  basePrice: { noun: 'base price', verb: (n) => `Change ${plural(n, 'price')}`, follows: 'follow it and get the new price' },
  status: { noun: 'status', verb: (n) => `Change ${plural(n, 'status', 'statuses')}`, follows: 'get the change' },
  brand: { noun: 'brand', verb: (n) => `Change ${plural(n, 'brand')}`, follows: 'get the change' },
  price: { noun: 'price', verb: (n) => `Change ${plural(n, 'price')}`, follows: 'get the new price' },
}

/**
 * The big-change confirm, in the board's words (Win-confirm): the question, when it was checked, what it changes, the
 * undo, what the count found, and that stock goes first. `products` = the products that change.
 */
export function confirmImpact(field: BulkFieldId, products: number, answer: ReachAnswer, checkedAt: string): ActionImpact {
  const words = FIELD_WORDS[field] ?? { noun: 'value', verb: (n: number) => `Change ${plural(n, 'value')}`, follows: 'get the change' }
  const { sends } = answer
  const where = sends.markets ? ` on ${plural(sends.markets, 'market')}` : ''
  return {
    level: 'confirm',
    reach: 'channel',
    reversal: { verb: 'Undo (⌘Z)', fidelity: 'exact' },
    title: `Change the ${words.noun} of ${plural(products, 'product')}?`,
    confirmLabel: words.verb(products),
    asOf: checkedAt,
    consequences: [`${plural(sends.listings, 'live listing')}${where} ${words.follows} in about 30 seconds.`],
    findings: [
      { label: `${num(sends.held)} held (paused or draft) · ${num(sends.refused)} refused (min/max, other currency)`, severity: sends.refused > 0 ? 'warn' : 'info' },
      { label: `Up to ${num(answer.cap)} live listings per change. Split bigger changes.`, severity: 'info' },
    ],
    sideEffects: ['Stock updates are sent first.'],
  }
}

/** The words for a change over the cap: the save's own sentence (nothing is saved). */
export const overCapWords = (answer: Pick<ReachAnswer, 'cap'>): string => livePushCapWords(answer.cap)
