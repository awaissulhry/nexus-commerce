/** Ads settings › Start here: the five steps, each with its true state. Pure (`startWords.vitest.test.ts`). */
import type { AdsConnectionsAnswer, AdsLimitsAnswer } from '@nexus/shared/ads-settings'
import { adsMarketName } from '@nexus/shared/ads-places'
import { listOf, plural } from '../_today/values'
import { count, money, percent } from '../campaigns/_manager/format'
import type { MarketRow } from './connectWords'
import { bidOf } from './limitWords'
import { NEEDS_MONEY } from '../_shared/whole'

export interface StepState { n: 1 | 2 | 3 | 4 | 5; title: string; /** null: it could not be read, which is not "to do". */ done: boolean | null; sum: string; /** Its numbers are not for this person: it is neither done nor to do. */ hidden?: true }
export interface Known { markets: readonly MarketRow[] | null; more: AdsConnectionsAnswer | null; limits: AdsLimitsAnswer | null; /** OFF, SUGGEST or AUTO; null: not read. */ autonomy: string | null; halted: boolean }
const NOT = 'Could not be read now. What is saved holds as before.'

export function stepsOf(k: Known): StepState[] {
  const read = k.markets?.filter((r) => r.account.isActive) ?? [], open = read.filter((r) => r.open), ebay = k.more?.places.filter((p) => p.channel === 'EBAY') ?? [], ebayOpen = ebay.filter((p) => p.write), shops = [read.length || k.markets?.length ? 'Amazon' : null, k.more?.ebay.length ? 'eBay' : null].filter((x): x is string => !!x)
  const lines = k.limits?.rows.filter((r) => r.level === 'MARKET') ?? [], names = (codes: string[]) => listOf(codes.map(adsMarketName)), noAim = lines.filter((r) => !r.targetAcosPct).map((r) => r.market), openLines = lines.filter((r) => k.limits!.markets.find((m) => m.code === r.market)?.write)
  const range = (xs: number[], say: (n: number) => string) => { const lo = Math.min(...xs), hi = Math.max(...xs); return lo === hi ? say(lo) : `${say(lo)} to ${say(hi)}` }, aims = lines.flatMap((r) => (r.targetAcosPct ? [r.targetAcosPct.value] : [])), unsafe = openLines.filter((r) => !r.month || bidOf(r, 'hi') === null).map((r) => r.market), caps = openLines.flatMap((r) => (r.month?.capCents ? [money(r.month.capCents, r.currency, true)] : []))
  const total = read.length + ebay.length, may = open.length + ebayOpen.length, only = read.filter((r) => !r.open).map((r) => r.market)
  // A number that was taken out is no missing number.
  const aimHidden = lines.some((r) => r.targetAcosPct === undefined), capHidden = lines.some((r) => r.maxBidCents === undefined), HIDDEN = { done: null, sum: `${NEEDS_MONEY}.`, hidden: true } as const
  return [
    { n: 1, title: 'Connect your shops', done: !k.markets ? null : shops.length > 0, sum: !k.markets ? NOT : shops.length ? `${listOf(shops)} ${shops.length === 1 ? 'is' : 'are'} connected.` : 'No shop is connected yet.' },
    { n: 2, title: 'Choose your markets', done: !k.markets || !k.more ? null : may > 0, sum: !k.markets || !k.more ? NOT : `Nexus reads ${plural(total, 'market')} and may change ads in ${count(may)}.${only.length ? ` ${names(only)}: only read.` : ''}` },
    aimHidden ? { n: 3, title: 'Say what the ads may cost', ...HIDDEN } : { n: 3, title: 'Say what the ads may cost', done: !k.limits ? null : lines.length > 0 && !noAim.length, sum: !k.limits ? NOT : aims.length ? `Ads may cost up to ${range(aims, (n) => percent(n, 0))} of the sales they bring.${noAim.length ? ` No number yet: ${names(noAim)}.` : ''}` : 'No number yet. Without it Nexus works with 30%.' },
    capHidden ? { n: 4, title: 'Set the limits', ...HIDDEN } : { n: 4, title: 'Set the limits', done: !k.limits ? null : lines.length > 0 && !unsafe.length, sum: !k.limits ? NOT : unsafe.length ? `A limit is missing: ${names(unsafe)}.` : caps.length ? `At most ${listOf(caps)} a month, and a highest price for a click in each market.` : 'No market is open for changes yet, so nothing can cost more.' },
    { n: 5, title: 'How much may Nexus do alone?', done: k.autonomy === null ? null : k.autonomy !== 'OFF', sum: k.autonomy === null ? NOT : k.halted ? 'Everything is stopped now.' : k.autonomy === 'OFF' ? 'Off: Nexus only shows numbers.' : k.autonomy === 'AUTO' ? 'Auto is allowed: each rule has its own step, inside your limits.' : 'Ask me: Nexus shows you each change, you say yes or no.' },
  ]
}
/** What a person should look at: markets that are only read, campaigns that are closed. */
export function lookAt(k: Known): Array<{ id: string; words: string; market: string | null }> {
  if (!k.markets) return []
  const read = k.markets.filter((r) => r.account.isActive && r.place && r.place.campaigns > 0)
  return [...read.filter((r) => !r.open).map((r) => ({ id: `r:${r.market}`, words: `${adsMarketName(r.market)} is only read: ${plural(r.place!.campaigns, 'campaign')} without help.`, market: r.market })), ...read.filter((r) => r.open && r.place!.letIn < r.place!.campaigns).map((r) => ({ id: `c:${r.market}`, words: `${plural(r.place!.campaigns - r.place!.letIn, 'campaign')} of ${adsMarketName(r.market)} ${r.place!.campaigns - r.place!.letIn === 1 ? 'is' : 'are'} closed for Nexus.`, market: null }))]
}
