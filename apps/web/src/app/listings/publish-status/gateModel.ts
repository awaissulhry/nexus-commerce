/** Listings › Publish history, "Is publishing on?" — the switches, the stops and the last 30 days in words. Pure. */
import { marketName } from '../../settings/terminology/wordsModel'
import { count, plural } from '../../channels/_lib/words'

export interface Activity { channel: string; mode: string; outcome: string; attempts: number; distinct_skus: number }
export interface Rollup { channel: string; attempts: number; succeeded: number; gated: number; failed: number; rate_limited: number; circuit_open: number; timed_out: number; success_pct: number | null }
export interface Gate {
  last24h: Activity[]; last7d: Activity[]; dailyTrend: Record<string, Array<{ day: string; success: number; failed: number; gated: number }>>; rollup30d: Rollup[]
  recentFailures: Array<{ at: string; channel: string; marketplace: string | null; mode: string; outcome: string; sku: string | null; error_excerpt: string | null }>
  trippedCircuits: Array<{ channel: string; marketplace: string | null; sellerId: string | null; sellerName?: string | null; recent_failures: number; last_failure: string }>
  skuCoverage: Array<{ channel: string; mode: string; distinct_skus: number; first_seen: string; last_seen: string }>
  repeatAttempts: Array<{ sku: string | null; channel: string; marketplace: string | null; attempts: number; succeeded: number; unhappy: number }>
  env: { AMAZON_PUBLISH_ENABLED: boolean; AMAZON_PUBLISH_MODE: string; EBAY_PUBLISH_ENABLED: boolean; EBAY_PUBLISH_MODE: string }
}
type Tone = 'success' | 'warning' | 'danger' | 'neutral'
const CHANNEL: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce' }
export const channelWord = (code: string): string => CHANNEL[code.toUpperCase()] ?? code
export const placeWord = (channel: string, market: string | null): string => [channelWord(channel), market ? marketName(market.replace(/^EBAY_/, '')) : ''].filter(Boolean).join(' ')

export function switchWords(on: boolean, mode: string): { label: string; tone: Tone; words: string } {
  if (!on) return { label: 'Off', tone: 'danger', words: 'Nothing leaves Nexus to this channel.' }
  if (mode === 'live') return { label: 'On', tone: 'success', words: 'What you publish goes to the channel.' }
  return mode === 'sandbox' ? { label: 'Only a test shop', tone: 'warning', words: 'It goes to a test shop of the channel. No buyer sees it.' } : { label: 'Only a rehearsal', tone: 'warning', words: 'Nexus makes everything ready, but sends nothing.' }
}
const OUTCOME: Record<string, { label: string; tone: Tone }> = {
  success: { label: 'Arrived', tone: 'success' }, gated: { label: 'Not sent: publishing is off', tone: 'neutral' }, failed: { label: 'Refused', tone: 'danger' }, timeout: { label: 'No answer', tone: 'danger' },
  'rate-limited': { label: 'Too many at once', tone: 'warning' }, 'circuit-open': { label: 'Stopped after many errors', tone: 'danger' },
}
export const outcomeOf = (outcome: string): { label: string; tone: Tone } => OUTCOME[outcome] ?? { label: outcome, tone: 'neutral' }
export const modeWord = (mode: string): string => (mode === 'live' ? 'For real' : mode === 'sandbox' ? 'Test shop' : mode === 'dry-run' ? 'Rehearsal' : mode)

/** How a channel did in 30 days. "Not sent" is no failure of the channel, so it stands apart. */
export function channelState(r: Rollup): { tone: Tone; words: string } {
  if (!r.attempts || r.success_pct === null) return { tone: 'neutral', words: 'Nothing was sent' }
  return { tone: r.circuit_open > 0 ? 'danger' : r.success_pct < 80 || (r.failed > 5 && r.success_pct < 98) ? 'warning' : 'success', words: `${r.success_pct.toFixed(1)} % arrived` }
}
/** One row for each way it ended, 24 hours beside 7 days. */
export interface EndRow { id: string; channel: string; mode: string; outcome: string; day: Activity | null; week: Activity | null }
export function endRows(day: readonly Activity[], week: readonly Activity[]): EndRow[] {
  const key = (a: Activity) => `${a.channel}|${a.mode}|${a.outcome}`
  return [...new Map([...week, ...day].map((a) => [key(a), a]))].map(([id, a]) => ({ id, channel: a.channel, mode: a.mode, outcome: a.outcome, day: day.find((x) => key(x) === id) ?? null, week: week.find((x) => key(x) === id) ?? null })).sort((a, b) => (b.week?.attempts ?? 0) - (a.week?.attempts ?? 0))
}
export const sentWords = (a: Activity | null): string => (a ? `${count(a.attempts)} (${plural(a.distinct_skus, 'SKU')})` : '—')
/** One card for each channel: may it send, and how the last 30 days went. Amazon and eBay have a switch; another channel stands here when something was sent to it. */
export function channelCards(gate: Gate): Array<{ channel: string; may: ReturnType<typeof switchWords> | null; month: Rollup | null }> {
  const may: Record<string, ReturnType<typeof switchWords>> = { AMAZON: switchWords(gate.env.AMAZON_PUBLISH_ENABLED, gate.env.AMAZON_PUBLISH_MODE), EBAY: switchWords(gate.env.EBAY_PUBLISH_ENABLED, gate.env.EBAY_PUBLISH_MODE) }
  return [...new Set([...Object.keys(may), ...gate.rollup30d.map((r) => r.channel)])].map((channel) => ({ channel, may: may[channel] ?? null, month: gate.rollup30d.find((r) => r.channel === channel) ?? null }))
}
