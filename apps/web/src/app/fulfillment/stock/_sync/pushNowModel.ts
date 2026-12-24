/**
 * "Push now": the question before stock numbers go out, and what became of each listing. Pure (the tests import it in Node).
 *
 * The server says both: `POST /api/listings/bulk-action` `{ action: 'resync', dryRun: true }` answers which listing sends
 * which number and why the others do not; the press answers a job (`GET /api/listings/bulk-action/:jobId`) that counts the
 * queued ones and names each other one with its reason. "Queued" is said only of what was queued, and never "sent": the
 * channel may still refuse it.
 */
import { placeWord } from '../../../sync-logs/_shared/sendAgainModel'

export interface PushNowLine {
  channelListingId: string
  sku: string
  channel: string
  marketplace: string
  account?: string | null
  stock: { sends: boolean; value: number | null; reason: string | null }
  /** The number the listing holds, when another one goes. */
  stockWas: number | null
}
export interface PushNowPlan { lines: PushNowLine[]; totals: { stock: number }; missing: string[] }
export interface PushNowJob {
  status: string
  total: number
  processed: number
  succeeded: number
  failed: number
  errors: Array<{ listingId: string; reason: string }>
}

const num = (n: number) => n.toLocaleString('en-GB')
const numbers = (n: number) => `${num(n)} stock ${n === 1 ? 'number' : 'numbers'}`
type Named = Pick<PushNowLine, 'sku' | 'channel' | 'marketplace' | 'account'>
const plainName = (l: Named) => `${l.sku} on ${placeWord(l.channel, l.marketplace)}`
/** "RV-1 on eBay IT", with the account when two of them sell the SKU there: "RV-1 on eBay IT (Outlet)". */
function namer(lines: readonly Named[]): (l: Named) => string {
  const seen = new Map<string, number>()
  for (const l of lines) seen.set(plainName(l), (seen.get(plainName(l)) ?? 0) + 1)
  return (l) => (l.account && (seen.get(plainName(l)) ?? 0) > 1 ? `${plainName(l)} (${l.account})` : plainName(l))
}

export const pushNowTitle = (plan: PushNowPlan | null): string =>
  !plan ? 'Push now' : plan.totals.stock === 0 ? 'No stock number can go' : `Send ${numbers(plan.totals.stock)} again?`
export const pushNowButton = (plan: PushNowPlan): string => `Send ${num(plan.totals.stock)} again`

/** The numbers that go, the changed ones first: "RV-1 on eBay IT", "6", "Nexus showed 2". */
export function going(plan: PushNowPlan, max: number): { rows: Array<{ id: string; name: string; value: number; was: string | null }>; more: number } {
  const lineName = namer(plan.lines)
  const lines = plan.lines.filter((l) => l.stock.sends).sort((a, b) => Number(b.stockWas !== null) - Number(a.stockWas !== null))
  return { rows: lines.slice(0, max).map((l) => ({ id: l.channelListingId, name: lineName(l), value: l.stock.value ?? 0, was: l.stockWas === null ? null : `Nexus showed ${num(l.stockWas)}` })), more: Math.max(0, lines.length - max) }
}

export interface Stay { reason: string; names: string[] }
const GONE = 'This listing is not here any more.'
function grouped(rows: ReadonlyArray<{ reason: string; name: string }>): Stay[] {
  const groups = new Map<string, string[]>()
  for (const { reason, name } of rows) groups.set(reason, [...(groups.get(reason) ?? []), name])
  return [...groups].map(([reason, names]) => ({ reason, names })).sort((a, b) => b.names.length - a.names.length)
}
/** The listings that send nothing, by their reason, the largest group first. */
export function staying(plan: PushNowPlan): Stay[] {
  const lineName = namer(plan.lines)
  return grouped([
    ...plan.lines.filter((l) => !l.stock.sends).map((l) => ({ reason: l.stock.reason ?? 'The stock number cannot go now.', name: lineName(l) })),
    ...plan.missing.map((id) => ({ reason: GONE, name: id })),
  ])
}
export const stayCount = (stays: readonly Stay[]): number => stays.reduce((n, s) => n + s.names.length, 0)
/** "RV-1 on eBay IT, RV-2 on eBay IT and 7 more" */
export const stayNames = (stay: Stay, max = 4): string =>
  stay.names.length <= max ? stay.names.join(', ') : `${stay.names.slice(0, max).join(', ')} and ${num(stay.names.length - max)} more`

export const jobDone = (job: PushNowJob): boolean => ['COMPLETED', 'FAILED', 'PARTIALLY_COMPLETED'].includes(job.status)
export const progressWords = (job: PushNowJob | null): string => (job && job.processed > 0 ? `${num(job.processed)} of ${num(job.total)}` : 'Starting')

/** What the job did not queue, by reason, with the names the question knew. */
export function notQueued(plan: PushNowPlan, job: PushNowJob): Stay[] {
  const lineName = namer(plan.lines)
  const names = new Map(plan.lines.map((l) => [l.channelListingId, lineName(l)]))
  return grouped(job.errors.map((e) => ({ reason: e.reason, name: names.get(e.listingId) ?? e.listingId })))
}

/** Listings the question said would go and that did not: what the window must still tell. */
export function newlyLeft(plan: PushNowPlan, job: PushNowJob): number {
  const promised = new Set(plan.lines.filter((l) => l.stock.sends).map((l) => l.channelListingId))
  return job.errors.filter((e) => promised.has(e.listingId)).length
}

/** The head of the answer and the page's line: only what was queued is called so. */
export function resultWords(plan: PushNowPlan, job: PushNowJob): string {
  const only = job.succeeded === 1 ? plan.lines.find((l) => l.stock.sends && !job.errors.some((e) => e.listingId === l.channelListingId)) : undefined
  const lineName = namer(plan.lines)
  const base = job.succeeded === 0 ? 'No stock number was queued.'
    : only ? `${lineName(only)}: ${num(only.stock.value ?? 0)} is queued and goes out now.`
    : `${numbers(job.succeeded)} queued. They go out now.`
  return job.failed > 0 ? `${base} ${num(job.failed)} not sent.` : base
}
