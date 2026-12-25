/**
 * ads-settings.ts — the reads of the page Ads settings (GET /api/advertising/ads-settings/…): the limits of every market in one table,
 * and what is not the same in Nexus and at the shops. The API answers with these types and the web reads them.
 *
 * Money is in cents of the line's currency; a money key is absent when this person may not see it. Percent is in points.
 */

// ── limits ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export type AdsLimitLevel = 'MARKET' | 'CATEGORY' | 'PRODUCT'
/** A number in force at a line: the number, and the line it comes from; `from` null: its own. */
export interface AdsLimitValue { value: number; from: string | null }
export interface AdsLimitRow {
  /** `IT`, or the id of the stored line. */
  id: string
  market: string
  currency: string
  level: AdsLimitLevel
  /** The category or the product; the market code for a market. */
  scopeId: string
  name: string
  imageUrl: string | null
  /** 0: nothing is stored for this line yet. */
  version: number
  updatedAt: string | null
  updatedBy: string | null
  /** launch, grow, … as stored in capitals; it is the stage of a product, and is changed on the page of the product. */
  stage: string | null
  /** The target, the bids and the step in force; null: nothing sets it. */
  targetAcosPct: AdsLimitValue | null
  minBidCents?: AdsLimitValue | null
  maxBidCents?: AdsLimitValue | null
  maxChangePct: AdsLimitValue | null
  /** The older limits of a market, which also hold: the lower one of two highest bids wins. */
  older: { minBidCents?: number | null; maxBidCents?: number | null } | null
  /** Its own month limit, and what its ads cost this month; null: no own limit. */
  month: { capCents?: number; spentCents?: number; reached: boolean } | null
  /** What a market cost this month, with or without a limit. */
  spentCents?: number
  /** Its category or product is gone: it holds nothing. */
  gone: string | null
}
/** How much the daily budgets of a part may go UP in one day, all together. It says nothing about the budgets that run. */
export interface AdsRaiseLimit { id: string; grain: 'CAMPAIGN' | 'LINE' | 'PORTFOLIO' | 'MARKET'; scopeId: string; label: string; market: string | null; currency: string; capCents?: number | null; usedCents?: number; enabled: boolean; note: string | null }
export interface AdsStopped { id: string; at: string; /** The gate that stopped it. */ by: string; reason: string; market: string | null; campaign: { id: string; name: string } | null; entityType: string | null }
export interface AdsLimitsAnswer {
  markets: Array<{ code: string; currency: string; write: boolean }>
  rows: AdsLimitRow[]
  month: { name: string; day: number; days: number; /** The last day whose cost came in. */ through: string | null }
  raises: AdsRaiseLimit[]
  stopped: { days: number; total: number; byGate: Array<{ by: string; count: number }>; lines: AdsStopped[] }
  /** The parts that could not be read. */
  unread: string[]
}
