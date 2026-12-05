import { amountText, costLinesOf, newestFirst, sourceOf, type HistoryRow, type HistorySource } from '../../product/history/rules'

/**
 * owr-s5-f5 (PRODUCTS row 11; design prototype cost.js:84 + :88, cost.js:40 `clog`) — Cost › Standard cost, kept: "The last changes of
 * a price or a rate", pure. The owner's cost log of P (S.costLog) is, in the app, the audit rows of the records it names, one line per
 * change, newest first, the newest COST_LOG_SHOWN:
 *
 *   MATERIAL_COST  a material's price per unit typed (mat.js:66; the app: product.materials.setStandardCost on the Item, every product
 *                  that uses it) — subject the material's name, its price before → after, in the row's currency.
 *   STANDARD_COST  a standard cost kept (cost.js:118): one line per kept version (its yes), the previous kept version's cost of one piece
 *                  in its series → its own (KeptCard's Total); the first one from nothing.
 *   OTHER_COST     another cost of one piece added, changed or taken out (cost.js:122/125/126) — product/history costLinesOf's line.
 *   RATE           a department's cost of one minute (cost.js:135) — subject the department's name; a new rate from nothing.
 *   EFFICIENCY     the planned efficiency (cost.js:135 'Planned efficiency'): the window writes it on the rate of EVERY department — the
 *                  rows of one person with the same new value within FOLD_SECONDS are ONE line.
 *   OVERHEAD       the overhead % (cost.js:135 'Overhead'), only when it changed.
 *
 * Who: the history's ONE allow-list (an office person by name, the floor, the customer, a job). Never a price. The route reads none of
 * this without the cost grain (platform/audit/cost-held seesCostChanges) and sends it as a money.cost field.
 */

export const COST_LOG_CODES = ['MATERIAL_COST', 'STANDARD_COST', 'OTHER_COST', 'RATE', 'EFFICIENCY', 'OVERHEAD'] as const
export type CostLogCode = (typeof COST_LOG_CODES)[number]

/** P cost.js:84 `.slice(-5)`. */
export const COST_LOG_SHOWN = 5
/** The rates window sends one write per department: the efficiency rows of one save fall within this many seconds. */
export const FOLD_SECONDS = 60

export const MATERIAL_COST_ACTION = 'product.materials.setStandardCost'
export const RATE_ACTIONS = ['costing.createRate', 'costing.updateRate'] as const
export const SETTINGS_ACTION = 'costing.saveSettings'

export interface CostLogLine {
  readonly code: CostLogCode
  /** Data: a material's, an other cost's or a department's name; null: none. */
  readonly subject: string | null
  /** Decimal strings: an amount in `currency` (a cost), or a percent (EFFICIENCY, OVERHEAD: `currency` null). */
  readonly from: string | null
  readonly to: string | null
  readonly currency: string | null
  readonly at: string
  readonly source: HistorySource
  readonly by: string | null
}

const record = (value: unknown): Record<string, unknown> | null => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : typeof value === 'number' && Number.isFinite(value) ? String(value) : null)
const has = (value: Record<string, unknown> | null, key: string): boolean => value !== null && Object.hasOwn(value, key)
const same = (a: string | null, b: string | null): boolean => (a === null || b === null ? a === b : Number(a) === Number(b))

const lineOf = (row: HistoryRow, code: CostLogCode, values: { subject?: string | null; from?: string | null; to?: string | null; currency?: string | null }): CostLogLine => {
  const source = sourceOf(row.audience)
  return { code, subject: values.subject ?? null, from: values.from ?? null, to: values.to ?? null, currency: values.currency ?? null, at: row.at, source, by: source === 'OFFICE' ? row.by : null }
}

/** A material's price per unit typed (the Item's audit row): its name, before → after; nothing when the price did not move. */
export function materialCostLines(rows: readonly HistoryRow[], nameOf: (itemId: string) => string | null): CostLogLine[] {
  return rows.flatMap((row) => {
    if (row.action !== MATERIAL_COST_ACTION) return []
    const before = record(row.before)
    const after = record(row.after)
    const from = amountText(before?.['standardCost'])
    const to = amountText(after?.['standardCost'])
    if (same(from, to)) return []
    return [lineOf(row, 'MATERIAL_COST', { subject: row.recordId ? nameOf(row.recordId) : null, from, to, currency: text(after?.['currency']) ?? text(before?.['currency']) })]
  })
}

/** A kept version as the versions list reads it (costing sheet-versions versionRowsOf). */
export interface KeptVersionFacts {
  readonly key: string
  readonly sheetVersion: number
  readonly approvedAt: string
  /** The office person who kept it (the approver); null: not known. */
  readonly by: string | null
  readonly baseCost: string | null
  readonly currency: string
}

/** One line per kept version: the previous kept version of its series → its own cost of one piece. */
export function standardCostLines(versions: readonly KeptVersionFacts[]): CostLogLine[] {
  const sorted = [...versions].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.sheetVersion - b.sheetVersion))
  return sorted.map((version, index) => {
    const previous = index > 0 && sorted[index - 1]!.key === version.key ? sorted[index - 1]! : null
    return { code: 'STANDARD_COST', subject: null, from: previous?.baseCost ?? null, to: version.baseCost, currency: version.currency, at: version.approvedAt, source: version.by ? 'OFFICE' : 'SYSTEM', by: version.by }
  })
}

/** Another cost added, changed or taken out: the product history's own line (product/history costLinesOf), in `currencyOf`. */
export function otherCostLines(rows: readonly HistoryRow[], currencyOf: (row: HistoryRow) => string | null): CostLogLine[] {
  return rows.flatMap((row) =>
    row.recordType !== 'StyleOtherCost'
      ? []
      : costLinesOf(row, () => null)
          .filter((line) => line.code === 'OTHER_COST' && !same(line.from, line.to))
          .map((line): CostLogLine => ({ code: 'OTHER_COST', subject: line.subject, from: line.from, to: line.to, currency: currencyOf(row), at: line.at, source: line.source, by: line.by })),
  )
}

/**
 * A rate's rows (LabourRate): its cost of one minute changed (RATE, the department's name) or made (from nothing); its planned
 * efficiency changed (EFFICIENCY) — the rows of one save folded into ONE line (`foldEfficiency`).
 */
export function rateLines(rows: readonly HistoryRow[], departmentOf: (rateId: string) => string | null, currencyOf: (rateId: string) => string | null): CostLogLine[] {
  const lines: CostLogLine[] = []
  for (const row of rows) {
    if (!(RATE_ACTIONS as readonly string[]).includes(row.action) || !row.recordId) continue
    const before = record(row.before)
    const after = record(row.after)
    const department = departmentOf(row.recordId)
    const currency = text(after?.['currency']) ?? currencyOf(row.recordId)
    if (has(after, 'costPerMinute')) {
      const from = row.action === 'costing.createRate' ? null : amountText(before?.['costPerMinute'])
      const to = amountText(after?.['costPerMinute'])
      if (!same(from, to)) lines.push(lineOf(row, 'RATE', { subject: department, from, to, currency }))
    }
    if (row.action === 'costing.updateRate' && has(after, 'plannedEfficiencyPct')) {
      // owr-b-81/b-82 (the money wall): a percent of the costs may be marked `money.cost` in the audit row — read either way.
      const from = amountText(before?.['plannedEfficiencyPct'])
      const to = amountText(after?.['plannedEfficiencyPct'])
      if (!same(from, to)) lines.push(lineOf(row, 'EFFICIENCY', { from, to }))
    }
  }
  return foldEfficiency(lines)
}

/** The efficiency lines of one person with the same new value within FOLD_SECONDS of each other: ONE line, the newest's moment. */
export function foldEfficiency(lines: readonly CostLogLine[]): CostLogLine[] {
  const ordered = newestFirst(lines)
  const kept: CostLogLine[] = []
  for (const line of ordered) {
    if (line.code === 'EFFICIENCY') {
      const near = kept.find((other) => other.code === 'EFFICIENCY' && other.by === line.by && other.source === line.source && same(other.to, line.to) && Math.abs(Date.parse(other.at) - Date.parse(line.at)) <= FOLD_SECONDS * 1000)
      if (near) continue
    }
    kept.push(line)
  }
  return kept
}

/** The overhead % saved (CostingSettings): a line only when it changed (a new row: from nothing). */
export function overheadLines(rows: readonly HistoryRow[]): CostLogLine[] {
  return rows.flatMap((row) => {
    if (row.action !== SETTINGS_ACTION) return []
    const before = record(row.before)
    const after = record(row.after)
    if (!has(after, 'overheadPct')) return []
    const from = before ? amountText(before['overheadPct']) : null
    const to = amountText(after!['overheadPct'])
    return same(from, to) ? [] : [lineOf(row, 'OVERHEAD', { from, to })]
  })
}

/** The newest COST_LOG_SHOWN lines of every kind, newest first. */
export const costLogOf = (lines: readonly CostLogLine[]): CostLogLine[] => newestFirst(lines).slice(0, COST_LOG_SHOWN)
