/**
 * The SKUs a nightly run failed on, inside the run's own summary (`CronRun.outputSummary`): the job writes them at its end, the
 * Health page takes them out again ("Show the SKUs"). No table of its own: a run that failed on nothing writes nothing.
 *
 *   "series=412 rows=37080 errors=3 · failed SKUs: GALE-M; GALE-L; and 1 more"
 */
export const FAILED_SKUS_MAX = 50
const MARK = ' · failed SKUs: '
const MORE = /^and (\d+) more$/

/** The end of the summary; '' when nothing failed. A SKU stands once, however many of its rows failed. */
export function failedSkusTail(skus: readonly string[]): string {
  const all = [...new Set(skus)].sort((a, b) => a.localeCompare(b))
  if (!all.length) return ''
  const rest = all.length - FAILED_SKUS_MAX
  return MARK + [...all.slice(0, FAILED_SKUS_MAX), ...(rest > 0 ? [`and ${rest} more`] : [])].join('; ')
}

export interface FailedSkus { skus: string[]; more: number }

/** The summary without its end, and the SKUs of that end (null: the run named none). */
export function readFailedSkus(summary: string | null): { summary: string | null; failed: FailedSkus | null } {
  const at = summary?.lastIndexOf(MARK) ?? -1
  if (!summary || at < 0) return { summary, failed: null }
  const parts = summary.slice(at + MARK.length).split('; ').filter(Boolean)
  const more = MORE.exec(parts.at(-1) ?? '')
  return { summary: summary.slice(0, at), failed: { skus: more ? parts.slice(0, -1) : parts, more: more ? Number(more[1]) : 0 } }
}
