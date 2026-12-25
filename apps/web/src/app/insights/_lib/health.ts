/** Insights › Health of the products and Amazon reports — words, filters and states. Pure. */
export interface HealthRow { id: string; sku: string; name: string; brand: string | null; healthScore: number; qualityScore: number | null; totalUnits30d: number; totalRevenue30d: number; totalAvailable: number; daysOfInventory: number | null; stockoutRisk: 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN'; channelCount: number; actionTags: string[] }
export interface AdRow { sku: string; revenue30d: number; adSpend30d: number; roas: number | null }
export interface Health { products: HealthRow[]; roasTable: AdRow[]; total: number; dataFreshness?: { source: 'live' | 'official'; lastDataAt: string | null; label: string } }

export const GOOD = 60
export type Need = 'needs' | 'all' | 'stock' | 'quality'
/** The same rules for the tile, the chip and the list, so their numbers never disagree. */
const NEEDS: Record<Need, (r: HealthRow) => boolean> = { needs: (r) => r.healthScore < GOOD, all: () => true, stock: (r) => r.stockoutRisk === 'HIGH', quality: (r) => r.qualityScore !== null && r.qualityScore < GOOD }
export const healthShown = (rows: readonly HealthRow[], need: Need): HealthRow[] => rows.filter(NEEDS[need])
export const scoreTone = (score: number): 'complete' | 'partial' | 'missing' => (score >= 70 ? 'complete' : score >= 50 ? 'partial' : 'missing')
const RISK: Record<HealthRow['stockoutRisk'], { label: string; tone: 'danger' | 'warning' | 'success' | 'neutral' }> = { HIGH: { label: 'High', tone: 'danger' }, MEDIUM: { label: 'Medium', tone: 'warning' }, LOW: { label: 'Low', tone: 'success' }, UNKNOWN: { label: 'Not known', tone: 'neutral' } }
export const riskOf = (r: HealthRow) => RISK[r.stockoutRisk] ?? RISK.UNKNOWN
const TODO: Record<string, string> = { low_quality: 'Better texts and photos', stockout_risk: 'Order more', no_recent_sales: 'No sales in 30 days' }
export const todoWords = (tag: string): string => TODO[tag] ?? tag.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())
/** What is left of the sales after the ads; the dearest ads first. */
export const adsShown = (rows: readonly AdRow[]) => [...rows].map((r) => ({ ...r, left: r.revenue30d - r.adSpend30d })).sort((a, b) => (a.roas ?? 0) - (b.roas ?? 0))

// ── Amazon reports ──
export interface Feed { reportType: string; label: string; source: string; cadence: string; status: string; freshAsOf: string | null; lastPulledAt: string | null; rowCount: number | null }
export interface Pull { id: string; marketplace: string | null; status: string; rowCount: number | null; triggeredBy: string | null; errorMessage: string | null; requestedAt: string; completedAt: string | null }
export function pullState(status: string): { label: string; tone: 'success' | 'info' | 'danger' | 'neutral' } {
  if (status === 'DONE') return { label: 'Here', tone: 'success' }
  if (status === 'IN_PROGRESS' || status === 'IN_QUEUE') return { label: 'On its way', tone: 'info' }
  return status === 'FATAL' || status === 'CANCELLED' ? { label: 'Did not work', tone: 'danger' } : { label: 'Not yet', tone: 'neutral' }
}
