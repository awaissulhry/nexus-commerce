/** The part of `GET /ebay-ads/dashboard` the Overview reads. */
export interface EbayDashboard { pacing: { cpc: { campaigns: number; dailyBudgetCents: number; ydayFeesCents: number; utilizationPct: number | null; limitedCount: number } } }
