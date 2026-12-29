/**
 * ISR v2 FW-4 — the page badges for supply on the app rail (board design/fba-v3/X14AlertsBell "Page badges"), as pure
 * functions. No React: the tests import it in Node.
 *
 * "How many SKUs need THAT page now. Red when an Out SKU is inside, amber otherwise."
 *
 * ONE read of its own, GET /api/fulfillment/supply/badges (supply-status.service.ts supplyBadgeCounts): the server counts the
 * level each SKU was last checked with. The list (`?pageSize=1`, until 25 December 2026) worked the whole shop out for these
 * few numbers, each minute, in every open tab.
 *   countsByPage   at-risk SKUs (Out, Critical, Low) per page that acts: the badge number.
 *   outByPage      the Out SKUs among them per page: a page with one is red.
 */
import type { SupplyPage } from '@nexus/shared/supply-status'
import { SUPPLY_PATH } from '@/app/fulfillment/_area/supply/stockSupplyModel'

export const SUPPLY_BADGES_URL = `${SUPPLY_PATH}/badges`

export type SupplyBadgeTone = 'danger' | 'warning'

export interface SupplyPageBadge {
  count: number
  tone: SupplyBadgeTone
}

export interface SupplyBadges {
  pages: Partial<Record<SupplyPage, SupplyPageBadge>>
}

export const NO_SUPPLY_BADGES: SupplyBadges = { pages: {} }

/** The badges of one answer; null when the answer is not the supply list (a failed read keeps the last badges). */
export function supplyBadgesOf(answer: unknown): SupplyBadges | null {
  const a = (answer && typeof answer === 'object' ? answer : {}) as { countsByPage?: unknown; outByPage?: unknown }
  if (!a.countsByPage || typeof a.countsByPage !== 'object' || !a.outByPage || typeof a.outByPage !== 'object') return null
  const out = a.outByPage as Record<string, unknown>
  const pages: SupplyBadges['pages'] = {}
  for (const [page, n] of Object.entries(a.countsByPage as Record<string, unknown>)) {
    const count = whole(n)
    if (count > 0) pages[page as SupplyPage] = { count, tone: whole(out[page]) > 0 ? 'danger' : 'warning' }
  }
  return { pages }
}

const whole = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0)

/** A rail row's badge: the count and its tone, or nothing at 0 / unknown. */
export function railBadge(badges: SupplyBadges, page: SupplyPage): { badge?: number; badgeTone?: SupplyBadgeTone } {
  const b = badges.pages[page]
  return b && b.count > 0 ? { badge: b.count, badgeTone: b.tone } : {}
}
