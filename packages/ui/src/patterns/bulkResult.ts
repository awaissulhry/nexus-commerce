/**
 * Outbound v2 (P1 §1a) — the words of a bulk result, framework-free so the tests read them in Node.
 * "1 of 2 labels bought · €6.20" (O19b), "61 of 64 shipments were created" (O02d). The failed rows' reasons are the
 * API's own words; Retry sends only the failed ids.
 */

export interface BulkResultRow {
  id: string
  /** What the row is, as the person knows it (an order number). */
  label: string
  ok: boolean
  /** Why it failed, in the API's words. */
  reason?: string
  /** More about the row, after its label ("DHL Paket · €6.20"). */
  detail?: string
}

export interface BulkNoun {
  one: string
  other: string
}

/** "<done> of <total> <noun> <verb>[ · <spent>]" — the noun follows the total. */
export function bulkResultWords(done: number, total: number, noun: BulkNoun, verb: string, spent?: string | null): string {
  const words = `${done} of ${total} ${total === 1 ? noun.one : noun.other} ${verb}`
  return spent ? `${words} · ${spent}` : words
}

/** The ids of the rows that failed, in order. */
export function failedIds(rows: readonly BulkResultRow[]): string[] {
  return rows.filter(row => !row.ok).map(row => row.id)
}

/** A row's line in the full list: its label, its detail, and for a failed row its reason. */
export function bulkResultLine(row: BulkResultRow): string {
  return [row.label, row.detail, row.ok ? undefined : row.reason].filter(Boolean).join(' · ')
}
