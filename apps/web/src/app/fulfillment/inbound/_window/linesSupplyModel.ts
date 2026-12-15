/**
 * FBA v3 X08 (ISR v2 Lane S) — the supply status on the Lines of the Inbound window (board I12 + X08), as pure functions.
 * No React, no fetch: the Node tests import it. The read itself is lane F's (`_area/supply/useStockSupply`, the batched
 * GET /api/fulfillment/supply?ids=… and the live `supply.status_changed`); this file only says what the lines show.
 *
 *   lineSupplyRows     the lines as the supply read's rows (one per product; a line with no product is not judged)
 *   urgentView         the Urgent line above the Units bar: only when a line's SKU is Out or Critical — the SKUs by level
 *                      and what receiving them fixes, in one sentence
 *   lineSupplyNext     the pop-over's next step when the line itself holds the fix ("Decide the 3 here first")
 *   pillName           the pill's accessible name (level, cover, what it opens)
 *
 * Read only: nothing here receives or decides, and never an Amazon FBA quantity.
 */
import { isAtRisk, type SupplyLevel, type SupplyStatus, type SupplyWhich } from '@nexus/shared/supply-status'
import { SUPPLY_LABELS } from '@/design-system/viz/supply/SupplyLabels'
import { supplyCoverText } from '@/design-system/viz/supply/supplyModel'
import type { SupplyRow } from '../../_area/supply/stockSupplyModel'
import { lineNext, lineUnits, type WindowLine } from './windowModel'

/** The ladder words that make a line urgent. */
export const URGENT_LEVELS: readonly SupplyLevel[] = ['OUT', 'CRITICAL']
export const isUrgent = (level: SupplyLevel): boolean => URGENT_LEVELS.includes(level)

/** The Supply desk (FW-3, board X19) is not built yet: its link is held with this reason. */
export const SUPPLY_DESK_LATER = 'the Supply desk (Replenishment › Supply desk, board X19) is built next'
/** "Supply story" (the L tab, lane F's fw-2) is not built yet. */
export const SUPPLY_STORY_LATER = "a SKU's supply story (its timeline of POs, receipts and sends) comes with the Supply story tab"

/** The lines as the supply read's rows: one per line with a product (the read takes each product once). */
export function lineSupplyRows(lines: readonly Pick<WindowLine, 'id' | 'sku' | 'productId'>[]): SupplyRow[] {
  return lines.filter((l) => !!l.productId).map((l) => ({ id: l.id, kind: 'single' as const, productId: l.productId as string, sku: l.sku, sizes: 0, shared: null, tags: [] }))
}

const WHERE_SHORT: Record<SupplyWhich, string> = { OWN: 'own', FBA: 'Amazon', BOTH: 'own + Amazon' }

/** "A", "A and B", "A, B and C". */
export function andList(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

export interface UrgentLine {
  line: WindowLine
  status: SupplyStatus
}

/** The lines whose SKU is Out or Critical, once per SKU, Out first, then by SKU. */
export function urgentLines(lines: readonly WindowLine[], statusOf: (line: WindowLine) => SupplyStatus | null): UrgentLine[] {
  const seen = new Map<string, UrgentLine>()
  for (const line of lines) {
    const status = statusOf(line)
    if (!status || !isUrgent(status.level)) continue
    const prev = seen.get(line.sku)
    if (!prev) seen.set(line.sku, { line, status })
  }
  return [...seen.values()].sort((a, b) => URGENT_LEVELS.indexOf(a.status.level) - URGENT_LEVELS.indexOf(b.status.level) || a.line.sku.localeCompare(b.line.sku))
}

export interface UrgentView {
  /** "Urgent · 3 SKUs on this shipment are out or critical" */
  title: string
  /** "GALE-JKT-BLK-M (Out · own + Amazon), … Decide their quality check first: …" */
  sentence: string
  skus: string[]
}

/**
 * The Urgent line, or null when no line's SKU is Out or Critical. The SKUs grouped by level and lane, then what
 * receiving them fixes: the units waiting in Quality check, then the units not here yet; Outbound's re-check when
 * Amazon is short too.
 */
export function urgentView(lines: readonly WindowLine[], statusOf: (line: WindowLine) => SupplyStatus | null, receivable = true): UrgentView | null {
  const urgent = urgentLines(lines, statusOf)
  if (!urgent.length) return null
  const groups = new Map<string, string[]>()
  for (const u of urgent) {
    const key = `${SUPPLY_LABELS.levels[u.status.level]} · ${WHERE_SHORT[u.status.where.which]}`
    groups.set(key, [...(groups.get(key) ?? []), u.line.sku])
  }
  const named = [...groups.entries()].map(([key, skus]) => `${andList(skus)} (${key})`).join(', ')

  // What the urgent lines still hold on this shipment: units waiting in Quality check, units not here yet.
  const urgentSkus = new Set(urgent.map((u) => u.line.sku))
  let decide = 0
  let receive = 0
  for (const line of lines) {
    if (!urgentSkus.has(line.sku)) continue
    const u = lineUnits(line)
    decide += u.held + u.failed
    if (receivable) receive += u.notHere
  }
  const fixes: string[] = []
  if (decide > 0) fixes.push(`Decide their quality check first: the ${plural(decide, 'unit')} waiting there ${decide === 1 ? 'goes' : 'go'} into stock as soon as ${decide === 1 ? 'it passes' : 'they pass'}.`)
  if (receive > 0) fixes.push(`${decide > 0 ? 'Then receive' : 'Receive'} the ${plural(receive, 'unit')} not here yet as soon as ${receive === 1 ? 'it arrives' : 'they arrive'}.`)
  if (!fixes.length) fixes.push('Their units on this shipment are in stock already: the rest must come on another order.')
  if (urgent.some((u) => u.status.where.which !== 'OWN')) fixes.push('Outbound re-checks their sends to Amazon on receipt.')

  const n = urgent.length
  return {
    title: `Urgent · ${plural(n, 'SKU')} on this shipment ${n === 1 ? 'is' : 'are'} out or critical`,
    sentence: `${named}. ${fixes.join(' ')}`,
    skus: urgent.map((u) => u.line.sku),
  }
}

/**
 * The pop-over's next step when the line itself holds the fix and the SKU is at risk (Out, Critical, Low): its units
 * waiting in Quality check, else its units not here yet. null: the card's own next step (the server's).
 */
export function lineSupplyNext(line: WindowLine, status: SupplyStatus, receivable = true): { words: string; detail: string } | null {
  if (!isAtRisk(status.level)) return null
  const next = lineNext(line, receivable)
  const amazon = status.where.which !== 'OWN' ? ' Outbound can then send to Amazon.' : ''
  if (next.kind === 'decide') {
    return { words: `Decide the ${next.n} here first`, detail: `(the line's "Decide ${next.n}"): each unit that passes goes into stock at once.${amazon}` }
  }
  if (next.kind === 'receive') {
    return { words: `Receive the ${next.n} not here yet`, detail: `(the line's "Receive ${next.n}"): they count once they are received and pass.${amazon}` }
  }
  return null
}

/** The pill's words after the level: "own 0 · FBA 4 d". */
export const pillCover = (status: SupplyStatus): string => supplyCoverText(status, SUPPLY_LABELS)

/** The pill's accessible name: "Supply status of GALE-JKT-BLK-M: Out, own 0 · FBA 4 d. Opens its supply card." */
export function pillName(sku: string, status: SupplyStatus): string {
  return `Supply status of ${sku}: ${SUPPLY_LABELS.levels[status.level]}, ${pillCover(status)}. Opens its supply card.`
}
