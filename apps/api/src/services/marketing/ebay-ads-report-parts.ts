/**
 * One stored row for a listing and a day, whatever number of rows eBay's report has for it.
 *
 * eBay's report has a row for each campaign, and with Priority for each ad group, that a listing stands in. `EbayAdsDailyPerformance` has
 * one row for a listing, a day and a kind of campaign, and everything that asks "how does this listing do" adds those up. Written one
 * after the other, the last row of the report took the place of the ones before it. So they are added up first.
 *
 * The parts stay in the row, under `extra.by`. Who asks about ONE campaign or ONE ad group reads the parts (PARTS_JOIN below), never the
 * sum. A row that stands alone has no parts and is stored as ever: its columns name its campaign.
 *
 * A report speaks for the campaigns it was asked about, and for no other. It takes the place of their parts, also when a listing or a
 * campaign is no longer in it (eBay corrects a day for 72 hours); the parts of other campaigns stay, and the sum is made again from all.
 * An old row whose campaign the report speaks for goes the same way, so nothing is ever added on top of it. A report that does not name
 * the campaign of every row takes nothing back: nobody can say which campaign is missing in it. Pure
 * (`ebay-ads-two-rows.vitest.test.ts`).
 */
import type { ParsedReportRow } from './ebay-ads-reports.service.js'

const COUNTS = ['impressions', 'clicks', 'adFeesCents', 'salesCents', 'soldQty'] as const
export type Counts = Record<(typeof COUNTS)[number], number>
/** What one campaign (and ad group) had of it. The keys are eBay's words for the first two, and our columns for the numbers. */
export type ReportPart = { campaign_id?: string; ad_group_id?: string } & Counts
/** A row as it is written: `extra` holds the columns of the report without a place of their own, and the parts. */
export interface RowToWrite extends Omit<ParsedReportRow, 'extra'> { marketplace: string; extra: Record<string, unknown> | null }
export interface StoredRow extends Counts { marketplace: string; entityId: string; date: Date; currency: string; extra: unknown }

const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined)
const part = (from: Record<string, unknown> | null, n: Counts): ReportPart => {
  const campaign = text(from?.campaign_id), group = text(from?.ad_group_id)
  return { ...(campaign ? { campaign_id: campaign } : {}), ...(group ? { ad_group_id: group } : {}), impressions: n.impressions, clicks: n.clicks, adFeesCents: n.adFeesCents, salesCents: n.salesCents, soldQty: n.soldQty }
}
export const totalOf = (parts: readonly Counts[]): Counts => Object.fromEntries(COUNTS.map((c) => [c, parts.reduce((n, p) => n + p[c], 0)])) as Counts
/** The parts of a stored row; one that was written before there were parts, or that stood alone, is one part. */
export function partsOf(row: StoredRow): ReportPart[] {
  const extra = row.extra && typeof row.extra === 'object' && !Array.isArray(row.extra) ? (row.extra as Record<string, unknown>) : null
  return Array.isArray(extra?.by) ? (extra.by as ReportPart[]) : [part(extra, row)]
}
/** The columns that all rows have in common: a listing in two campaigns has no `campaign_id`. */
const common = (rows: ReadonlyArray<object | null>): Record<string, unknown> => Object.fromEntries(Object.entries(rows[0] ?? {}).filter(([k, v]) => rows.every((r) => (r as Record<string, unknown> | null)?.[k] === v)))
/** Which campaign and ad group all parts have in common, and the parts themselves when there is more than one. */
const lineage = (parts: readonly ReportPart[]): Record<string, unknown> => ({ ...common(parts.map(({ campaign_id, ad_group_id }) => ({ ...(campaign_id ? { campaign_id } : {}), ...(ad_group_id ? { ad_group_id } : {}) }))), ...(parts.length > 1 ? { by: parts } : {}) })
/** These two are no sums. eBay counts its own from the same numbers: clicks out of 100 views, and the fees by the click. */
const rates = (n: Counts, paidByClick: boolean) => ({ ctr: n.impressions > 0 ? (n.clicks / n.impressions) * 100 : null, avgCpcCents: paidByClick && n.clicks > 0 ? Math.round(n.adFeesCents / n.clicks) : null })

/** Does every row say which campaign it is of? Only then a campaign or a listing that is not there is really gone. */
export const namesAll = (rows: readonly ParsedReportRow[]): boolean => rows.every((r) => !!r.extra?.campaign_id)

/** The rows of a report that nothing else shares (a keyword, a search): added up when the report has more than one for the same thing. */
export function onePerKey(rows: readonly ParsedReportRow[], marketOf: (r: ParsedReportRow) => string): RowToWrite[] {
  const groups = new Map<string, ParsedReportRow[]>()
  for (const r of rows) { const k = [marketOf(r), r.entityType, r.entityId, r.date].join('|'), g = groups.get(k); if (g) g.push(r); else groups.set(k, [r]) }
  return [...groups.values()].map((g) => {
    const first = g[0]!, marketplace = marketOf(first)
    if (g.length === 1) return { ...first, marketplace }
    const parts = g.map((r) => part(r.extra, r)), sum = totalOf(parts)
    return { ...first, ...sum, ...rates(sum, g.some((r) => r.avgCpcCents !== null)), marketplace, currency: g.find((r) => r.currency)?.currency ?? null, extra: { ...common(g.map((r) => r.extra)), ...lineage(parts) } }
  })
}

/**
 * The listings of a report, together with what stands there of campaigns the report does not speak for (`speaksFor`), and the listings
 * that a corrected report no longer has. `stored`: the listing rows of the same days, market and kind of campaign. A campaign that is in
 * the report must be one it speaks for, else its old part would stay beside the new one.
 */
export function listingRows(rows: readonly ParsedReportRow[], stored: readonly StoredRow[], marketOf: (r: ParsedReportRow) => string, speaksFor: (campaign: string) => boolean): RowToWrite[] {
  const keyOf = (r: { marketplace: string; entityId: string; date: string }) => [r.marketplace, r.entityId, r.date].join('|')
  const before = new Map(stored.map((s) => [keyOf({ ...s, date: s.date.toISOString().slice(0, 10) }), s]))
  /** What stays of a stored row. A part that names no campaign may be any of them: it never stays beside a new number. */
  const others = (s: StoredRow | undefined) => (s ? partsOf(s).filter((p) => p.campaign_id && !speaksFor(p.campaign_id)) : [])
  const out = onePerKey(rows, marketOf).map((r): RowToWrite => {
    const now = (r.extra?.by as ReportPart[] | undefined) ?? [part(r.extra, r)], old = before.get(keyOf(r)); before.delete(keyOf(r))
    // A new part without a name may be any of the old ones: they never stand beside each other.
    const kept = now.every((p) => p.campaign_id) ? others(old) : []
    if (!kept.length) return r
    const parts = [...now, ...kept], sum = totalOf(parts)
    const { campaign_id: _campaign, ad_group_id: _group, ...columns } = r.extra ?? {}
    return { ...r, ...sum, ...rates(sum, r.avgCpcCents !== null), extra: { ...columns, ...lineage(parts) } }
  })
  if (!namesAll(rows)) return out
  for (const s of before.values()) {
    const all = partsOf(s), kept = others(s)
    // Nothing of it is this report's to say, or nobody can tell whose it is: it stays.
    if (kept.length === all.length || all.some((p) => !p.campaign_id)) continue
    const sum = totalOf(kept)
    // Only Priority has ad groups, and only Priority pays by the click.
    out.push({ entityId: s.entityId, entityType: 'LISTING', date: s.date.toISOString().slice(0, 10), marketplace: s.marketplace, ...sum, ...rates(sum, all.some((p) => p.ad_group_id)), currency: s.currency, extra: lineage(kept.length ? kept : [{ ...all[0]!, ...sum }]) })
  }
  return out
}

const WORDS: Record<keyof Counts, string> = { impressions: 'views', clicks: 'clicks', adFeesCents: 'fees', salesCents: 'sales', soldQty: 'sold items' }
/**
 * What would get lower if `after` were written over `before`, in words, or null. Each campaign and each listing by itself and all five
 * numbers: the sum of a day that lost a row is too low already, so a loss inside it does not show there.
 */
export function getsLower(before: ReadonlyArray<Counts & { marketplace: string; entityType: string; entityId: string }>, after: ReadonlyArray<Counts & { marketplace: string; entityType: string; entityId: string }>): string | null {
  const keyOf = (r: { marketplace: string; entityType: string; entityId: string }) => [r.marketplace, r.entityType, r.entityId].join('|'), then = new Map(after.map((r) => [keyOf(r), r]))
  for (const b of before) {
    const a = then.get(keyOf(b)), low = a && COUNTS.find((c) => a[c] < b[c])
    if (low) return `the ${WORDS[low]} of ${b.entityType.toLowerCase()} ${b.entityId}`
  }
  return null
}

// ── For who reads one campaign or one ad group ──────────────────────────────────────────────────────────────────────

/** Joined to a row `p` of EbayAdsDailyPerformance: one line for each of its parts, or one without a part for a row that stands alone. */
export const PARTS_JOIN = ` LEFT JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(p.extra -> 'by') = 'array' THEN p.extra -> 'by' ELSE '[]'::jsonb END) b(part) ON true`
/** A number of the part, else of the row. */
export const partSql = (column: keyof Counts): string => `COALESCE((b.part ->> '${column}')::float8, p."${column}")`
/** eBay's campaign or ad group of the part, else of the row; null when the row does not name one. */
export const partOfSql = (column: 'campaign_id' | 'ad_group_id'): string => `CASE WHEN b.part IS NULL THEN p.extra ->> '${column}' ELSE b.part ->> '${column}' END`
