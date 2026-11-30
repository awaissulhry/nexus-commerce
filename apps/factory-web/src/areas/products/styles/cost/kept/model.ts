import { costOfOne, kindWord, type Kept, type Rough, type Words } from '../now/model'
import type { VersionRecord, VersionRow } from '../versions/api'

/**
 * owb-pd-lm6 (S4 look match; prototype cost.js prodCostTab › kept, vrow) — "Standard cost, kept": each kept version of the product's
 * cost (a cost sheet version with its yes: approved, then perhaps frozen) as ONE row — Version · Kept · By · Materials · Work +
 * overhead · Other · Total · Why —, newest first, the one the orders count with marked "in use"; and the card's answer. The parts come
 * from the version's own figures in its base size (read per version: GET /costing/cost-sheets/:id); until read they are "—". No React.
 */

/** How many kept versions the table reads and shows (the newest). */
export const KEPT_SHOWN = 5

export interface KeptRow {
  readonly id: string
  readonly version: number
  /** The day of its yes (ISO instant). */
  readonly keptAt: string | null
  readonly by: string | null
  /** null: not read yet (or not known). */
  readonly materials: string | null
  readonly workOverhead: string | null
  readonly other: string | null
  readonly total: string | null
  readonly why: string | null
  readonly inUse: boolean
}

/** The kept versions (with their yes), newest first, at most KEPT_SHOWN. */
export function keptVersionsOf(rows: readonly VersionRow[]): VersionRow[] {
  return rows.filter((row) => row.approvedAt !== null).sort((a, b) => b.sheetVersion - a.sheetVersion || String(b.approvedAt).localeCompare(String(a.approvedAt))).slice(0, KEPT_SHOWN)
}

const sum = (...values: readonly string[]): string => (Math.round(values.reduce((total, value) => total + Number(value), 0) * 100) / 100).toFixed(2)

/** The table's rows: a version's parts from its record (when read), the row in use = the standard cost the orders count with. */
export function keptRowsOf(rows: readonly VersionRow[], records: Readonly<Record<string, VersionRecord>>, kept: Kept | null): KeptRow[] {
  const shown = keptVersionsOf(rows)
  // The one in use: the version the standard in force names (the price against cost's `kept`; CostPage passes the newest kept one when
  // that is not read). owr-s4-11 (bug): none in force → NO row is "in use" (it marked the newest one, beside "No version is kept yet."
  // and the rough standard's own "in use").
  const inUseId = kept ? (shown.find((row) => row.sheetVersion === kept.version)?.id ?? null) : null
  return shown.map((row): KeptRow => {
    const record = records[row.id]
    const parts = record ? costOfOne(record, record.sheet.baseSize) : null
    const part = (name: string) => parts?.parts.find((entry) => entry.part === name)?.amount ?? null
    const work = part('work')
    const overhead = part('overhead')
    return {
      id: row.id,
      version: row.sheetVersion,
      keptAt: row.approvedAt,
      by: row.approvedBy?.name ?? null,
      materials: part('materials'),
      workOverhead: work !== null && overhead !== null ? sum(work, overhead) : null,
      other: part('other'),
      total: row.baseCost ?? null,
      why: record?.sheet.note ?? null,
      inUse: row.id === inUseId,
    }
  })
}

/**
 * The card's answer: "The orders count with version n: € x, kept <day>." / none kept (owr-s4-6 C11; prototype cost.js:87): "No version
 * is kept yet. The orders count with the rough standard of a <kind>: € x." / no rough standard either: it says so.
 * owr-s4-11 (bug): versions with their yes in the table but none in force today (`shownKept` > 0, `kept` null) → "No kept version counts
 * today. …" — never "No version is kept yet." above a table of kept versions.
 */
export function keptAnswerOf(kept: Kept | null, money: (amount: string) => string, day: (iso: string) => string, rough: Rough | null = null, shownKept = 0): Words {
  if (kept) return { key: 'kept.answer', params: { version: kept.version, amount: money(kept.amount), day: day(kept.keptAt) } }
  const none = shownKept > 0 ? 'kept.notInForce' : 'kept.none'
  return rough ? { key: `${none}Rough`, params: { kind: kindWord(rough.kind), amount: money(rough.amount) } } : { key: none }
}

/** owr-s4-6 (C11; prototype cost.js:85 vrow '—'): the table's last row "Rough standard" — "in use" while no version is kept. */
export interface RoughRow {
  readonly amount: string
  readonly kind: string
  readonly inUse: boolean
}
export const roughRowOf = (rough: Rough | null, kept: Kept | null): RoughRow | null => (rough ? { amount: rough.amount, kind: kindWord(rough.kind), inUse: kept === null } : null)

/** Versions sent for approval that wait for their yes (Keep with four eyes): their numbers. */
export function waitingOf(rows: readonly VersionRow[]): number[] {
  return rows.filter((row) => row.approvedAt === null && row.approval !== null && row.approval.status === 'PENDING').map((row) => row.sheetVersion)
}
