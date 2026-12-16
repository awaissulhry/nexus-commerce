/**
 * The products the Amazon FBA stock read gave no number to trust, in the words its cron stores on the run
 * (CronRun.outputSummary): written by amazon-inventory-sync.job.ts, read by readFbaSync. Pure.
 *
 *   marketplace=M fetched=176 updated=3 errors=2 unmatched=2 unknown=0 notRead=TWO_SKUS:id,id;PART:id
 *
 * The counts first (summaryCount reads them), the products last in one part without spaces.
 */
import { isFbaNotRead, type FbaNotRead } from '@nexus/shared/fba-send-qty'

export interface FbaReadCounts {
  marketplaceId: string
  rowsFetched: number
  productsUpdated: number
  skusNotFoundInDb: number
  errors: ReadonlyArray<{ sku: string }>
  notRead: ReadonlyMap<string, FbaNotRead>
  unknownErrors: number
}

export function fbaReadSummary(s: FbaReadCounts): string {
  const byReason = new Map<FbaNotRead, string[]>()
  for (const [id, reason] of s.notRead) byReason.set(reason, [...(byReason.get(reason) ?? []), id])
  return [
    `marketplace=${s.marketplaceId} fetched=${s.rowsFetched} updated=${s.productsUpdated} errors=${s.errors.length} unmatched=${s.skusNotFoundInDb}`,
    ...(s.errors.some((e) => e.sku === 'CONFIG') ? ['config=missing'] : []),
    ...(s.errors.length ? [`unknown=${s.unknownErrors}`] : []),
    ...(byReason.size ? [`notRead=${[...byReason].map(([reason, ids]) => `${reason}:${ids.join(',')}`).join(';')}`] : []),
  ].join(' ')
}

/** The products of the summary's `notRead=` part, each with its reason; {} when it has none. */
export function notReadOf(summary: string | null): Record<string, FbaNotRead> {
  const part = /(?:^|\s)notRead=(\S+)/.exec(summary ?? '')?.[1] ?? ''
  return Object.fromEntries(part.split(';').flatMap((group) => {
    const [reason, ids = ''] = group.split(':')
    return isFbaNotRead(reason) ? ids.split(',').filter(Boolean).map((id): [string, FbaNotRead] => [id, reason]) : []
  }))
}
