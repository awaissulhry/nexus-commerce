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
/** Amazon's name of a report in simple words; its own name stands under it, because Seller Central uses that one. */
const REPORT: Record<string, string> = {
  'Sales & Traffic': 'Sales and visits', 'Merchant Listings — All': 'All listings', 'Listing Defects / Suppression': 'Listings with a problem', 'FBM Returns': 'Returns to your warehouse', 'FBA Returns': 'Returns to Amazon’s warehouse',
  'FBA Reimbursements': 'Money back from Amazon (FBA)', 'FBA Inventory Adjustments': 'FBA stock lost, found or damaged', 'FBA Inventory Planning (aged + storage)': 'FBA stock: its age and what storing costs', 'FBA Estimated Fees': 'FBA fees, as Amazon expects them',
  'FBA Restock Inventory': 'What to send to FBA again', 'Settlement (V2)': 'Payouts', 'All Orders (delivery status)': 'All orders and their delivery', 'Finances — Events': 'Every movement of money',
}
export const reportName = (label: string): string => REPORT[label] ?? label
const OFTEN: Record<string, string> = { Hourly: 'Each hour', Daily: 'Each day', Weekly: 'Each week', 'On-demand': 'When it is needed' }
/** "Daily (T+1)" → "Each day, up to the day before". "(gated)" is a switch on the server and tells a person nothing. */
export function oftenWords(cadence: string): string {
  const [, often = cadence, more = ''] = /^([^(]+?)(?: \((.+)\))?$/.exec(cadence) ?? [], first = OFTEN[often] ?? often
  if (!more || more === 'gated') return first
  const late = /^T\+(\d)(?:\D(\d))?$/.exec(more)
  return !late ? `${first} (${more})` : late[2] ? `${first}, ${late[1]} to ${late[2]} days late` : `${first}, up to the day before`
}
