/**
 * ISR v2 FW-4 — the page badges for supply on the app rail (board design/fba-v3/X14AlertsBell "Page badges"), as pure
 * functions. No React: the tests import it in Node.
 *
 * "How many SKUs need THAT page now. Red when an Out SKU is inside, amber otherwise."
 *
 * ONE read, the route lane F's Stock page already uses (GET /api/fulfillment/supply, supply-status.service.ts
 * listSupplyStatuses), asked for the Out rows: `?level=OUT&pageSize=200`.
 *   countsByPage   at-risk SKUs (Out, Critical, Low) per page that acts — every judged SKU; the level filter never
 *                  touches it, so it is the badge number.
 *   rows           the Out SKUs (worst first, at most 200): a page with an Out row's `next.page` is red.
 * When more Out SKUs exist than one read returns, a page none of the returned rows names cannot be told apart: it stays
 * amber, and `outCut` says so (the API has no per-page Out count; the board's GET /fulfillment/supply/counts-by-page
 * does not exist).
 */
import type { SupplyPage, SupplyStatus } from '@nexus/shared/supply-status'
import { SUPPLY_IDS_MAX, SUPPLY_PATH } from '@/app/fulfillment/_area/supply/stockSupplyModel'

export const SUPPLY_BADGES_URL = `${SUPPLY_PATH}?level=OUT&pageSize=${SUPPLY_IDS_MAX}`

export type SupplyBadgeTone = 'danger' | 'warning'

export interface SupplyPageBadge {
  count: number
  tone: SupplyBadgeTone
}

export interface SupplyBadges {
  pages: Partial<Record<SupplyPage, SupplyPageBadge>>
  /** More Out SKUs than the read returned: a page drawn amber may hold an Out SKU too. */
  outCut: boolean
}

export const NO_SUPPLY_BADGES: SupplyBadges = { pages: {}, outCut: false }

/** The badges of one answer; null when the answer is not the supply list (a failed read keeps the last badges). */
export function supplyBadgesOf(answer: unknown): SupplyBadges | null {
  const a = (answer && typeof answer === 'object' ? answer : {}) as { countsByPage?: unknown; rows?: unknown; total?: unknown }
  if (!a.countsByPage || typeof a.countsByPage !== 'object' || !Array.isArray(a.rows)) return null
  const rows = a.rows as Array<Pick<SupplyStatus, 'level'> & { next?: { page?: SupplyPage | null } | null }>
  const outPages = new Set(rows.filter((r) => r.level === 'OUT').map((r) => r.next?.page).filter(Boolean))
  const pages: SupplyBadges['pages'] = {}
  for (const [page, n] of Object.entries(a.countsByPage as Record<string, unknown>)) {
    const count = typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0
    if (count > 0) pages[page as SupplyPage] = { count, tone: outPages.has(page as SupplyPage) ? 'danger' : 'warning' }
  }
  const total = typeof a.total === 'number' ? a.total : rows.length
  return { pages, outCut: total > rows.length }
}

/** A rail row's badge: the count and its tone, or nothing at 0 / unknown. */
export function railBadge(badges: SupplyBadges, page: SupplyPage): { badge?: number; badgeTone?: SupplyBadgeTone } {
  const b = badges.pages[page]
  return b && b.count > 0 ? { badge: b.count, badgeTone: b.tone } : {}
}
