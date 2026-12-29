/** `GET /advertising/money-pages/places`: the three places of every Sponsored Products campaign, and what the page makes of them. Pure. */
import { addUsefulKinds, type Sums } from '../_model/sums'
import type { MoverKind } from '../../budget/_data/board'
import type { JustMoved } from '../../../_parts/money/justMoved'
import { euro } from '../../../_parts/money/format'
import { NEEDS_MONEY } from '../../../_shared/whole'
import type { AdsTaxPair } from '@nexus/shared/ads-places'

export type PlaceKey = 'top' | 'rest' | 'page'
export interface PlaceNumbers { pct: number; /** A new percent a person sent that waits or is on its way: `at` gives it as the percent of now, and `old` is the one Amazon still has. */ coming?: number; old?: number; /** Somebody changed it in the last days. */ moved?: JustMoved; /** Money is left out for a person who may not see it. */ spendCents?: number; salesCents?: number; clicks: number; orders: number; views: number; /** Amazon sent a report for it. */ read: boolean }
export interface PlaceCamp {
  id: string; name: string; marketplace: string | null; currency: string | null; portfolioId: string | null; status: string; targeting: string | null
  middleBidCents?: number | null; limitAcosPct?: number | null; limitAcosTax?: AdsTaxPair; noWrite: { kind: 'read' | 'closed'; why: string } | null
  /** The Brain sets the places here: its own sentence. */
  brain: string | null
  lock: { places: boolean; bids: boolean; budget: boolean; at: string | null; by: string | null; note: string | null } | null
  plan: { id: string | null; name: string; range: Partial<Record<PlaceKey, { from: number; to: number }>> } | null
  last: { kind: MoverKind; id: string | null; name: string | null; at: string } | null
  /** "Pay less" lowered these bids in the last days. */
  paidLess?: JustMoved
  /** Amazon's own number: in how many of 100 searches the ad stood at the top. null: not measured, which is not 0. */
  seenPct: number | null
  places: Partial<Record<PlaceKey, PlaceNumbers>>
}
export interface PlacesBoard {
  now: string; test: boolean; days: number; from: string; to: string; dataThrough: string | null; campaigns: PlaceCamp[]
  plans: { changes7d: number; lastAt: string | null }; changes: Array<{ campaignId: string; day: string; kind: MoverKind; week: number; month: number }>
}
export const PLACES: ReadonlyArray<{ key: PlaceKey; name: string; short: string; color: string }> = [
  { key: 'top', name: 'Top of search', short: 'Top', color: 'var(--nds-viz-cat-1)' }, { key: 'rest', name: 'Rest of search', short: 'Rest', color: 'var(--nds-viz-cat-4)' }, { key: 'page', name: 'Product pages', short: 'Pages', color: 'var(--nds-viz-cat-3)' },
]
export const placeName = (k: PlaceKey) => PLACES.find((p) => p.key === k)!.name
/** Amazon takes 900% at most. */
export const MOST = 900
/** Under this many clicks a place says nothing; from FEW on, no sale is a loss. */
const THIN = 10, FEW = 20

const NONE: PlaceNumbers = { pct: 0, clicks: 0, orders: 0, views: 0, read: false }
export const at = (c: PlaceCamp, k: PlaceKey): PlaceNumbers => { const n = c.places[k] ?? NONE; return n.coming == null || n.coming === n.pct ? n : { ...n, pct: n.coming, old: n.pct } }
export const acosAt = (c: PlaceCamp, k: PlaceKey): number | null => { const n = at(c, k); return n.salesCents ? ((n.spendCents ?? 0) / n.salesCents) * 100 : null }
export type Verdict = 'few' | 'none' | 'noSale' | 'loses' | 'fine'
/** What a place brings: too few clicks to say, no sale on many, over the limit of its products, or fine. */
export function verdictOf(c: PlaceCamp, k: PlaceKey): Verdict {
  const n = at(c, k), a = acosAt(c, k)
  if (!n.clicks) return 'none'
  if (n.clicks < THIN) return 'few'
  if (!n.orders && !n.salesCents) return n.clicks > FEW ? 'noSale' : 'few'
  return a != null && c.limitAcosPct != null && a > c.limitAcosPct ? 'loses' : 'fine'
}
/** The place that sells best: the lowest ACoS of those with enough clicks. */
export function bestOf(c: PlaceCamp): PlaceKey | null {
  return PLACES.map((p) => ({ k: p.key, a: acosAt(c, p.key), n: at(c, p.key).clicks })).filter((x): x is { k: PlaceKey; a: number; n: number } => x.a != null && x.n >= THIN).sort((a, b) => a.a - b.a)[0]?.k ?? null
}
/** Is this place set by the hourly plan? A lock comes first: then the plan waits. */
/** An hourly plan writes this place: not under a lock, and not where Nexus may not write. */
export const planned = (c: PlaceCamp, k: PlaceKey) => !!c.plan && !c.noWrite && !c.lock?.places && !!c.plan.range[k]
export type Owner = 'Hourly plan' | 'Rule' | 'Brain' | 'You' | 'Budget Manager' | 'Claude' | 'Nexus' | 'Nobody' | 'Locked' | 'Only read' | 'Closed'
export const OWNERS: readonly Owner[] = ['Hourly plan', 'Rule', 'Brain', 'You', 'Claude', 'Nobody', 'Locked', 'Only read', 'Closed']
export function ownerOf(c: PlaceCamp): Owner {
  if (c.noWrite?.kind === 'read') return 'Only read'
  if (c.lock?.places) return 'Locked'
  if (c.noWrite) return 'Closed'
  if (c.plan && Object.keys(c.plan.range).length) return 'Hourly plan'
  if (c.brain) return 'Brain'
  return !c.last ? 'Nobody' : ({ you: 'You', rule: 'Rule', schedule: 'Nexus', plan: 'Hourly plan', manager: 'Budget Manager', pool: 'Nexus', brain: 'Brain', claude: 'Claude', other: 'Nexus' } as const)[c.last.kind]
}
/** Why a number typed at this place cannot go; null: it can. */
export function shutOf(c: PlaceCamp, k: PlaceKey): string | null {
  if (c.noWrite) return c.noWrite.why
  if (c.lock?.places) return `Locked by ${c.lock.by ?? 'a person'}. Open the lock first`
  if (planned(c, k)) return `The hourly plan “${c.plan!.name}” sets it`
  return c.brain ? 'The Brain sets the places of this campaign' : null
}
/** What a click may cost at a place: the middle bid of the campaign with its %. */
export const clickAt = (c: Pick<PlaceCamp, 'middleBidCents'>, pct: number): number | null => (c.middleBidCents == null ? null : Math.round(c.middleBidCents * (1 + pct / 100)))

// ── the whole account ──
export interface Split { total: Sums; places: Array<Sums & { key: PlaceKey; acos: number | null }>; weak: PlaceKey | null; currency: string | null }
/** All campaigns together, place by place. Two kinds of money: only clicks and orders are added up. */
export function splitOf(cs: readonly PlaceCamp[]): Split {
  const currency = addUsefulKinds(cs), places = PLACES.map((p) => { const s = cs.reduce<Sums>((a, c) => { const n = at(c, p.key); return { spend: a.spend + (n.spendCents ?? 0), sales: a.sales + (n.salesCents ?? 0), orders: a.orders + n.orders, clicks: a.clicks + n.clicks } }, { spend: 0, sales: 0, orders: 0, clicks: 0 }); return { ...s, key: p.key, acos: s.sales ? (s.spend / s.sales) * 100 : null } })
  const total = places.reduce<Sums>((a, s) => ({ spend: a.spend + s.spend, sales: a.sales + s.sales, orders: a.orders + s.orders, clicks: a.clicks + s.clicks }), { spend: 0, sales: 0, orders: 0, clicks: 0 })
  // The weak place takes a bigger part of the money than it brings of the sales, the furthest apart first.
  const gap = (s: Sums) => (total.spend ? s.spend / total.spend : 0) - (total.sales ? s.sales / total.sales : 0), weak = currency && total.sales ? [...places].sort((a, b) => gap(b) - gap(a))[0]! : null
  return { total, places, weak: weak && gap(weak) > 0.01 ? weak.key : null, currency }
}
/** Places with 20 clicks or more and no sale. */
export const deadOf = (cs: readonly PlaceCamp[]) => cs.flatMap((c) => PLACES.filter((p) => verdictOf(c, p.key) === 'noSale').map((p) => ({ c, key: p.key, spend: at(c, p.key).spendCents ?? 0 })))
/** Bids of a campaign that a limit of the person keeps from going down by as much as the others (GET …/money-pages/pay-less). `atCents` null: not all at the same bid. */
export interface LessStay { low: { bids: number; atCents: number | null }; high: { bids: number; atCents: number | null }; moreCents: number }
/** "1 bid stays at €0.10 (your lowest). In the good place it may cost up to €0.02 more." */
export function stayWords(s: LessStay, currency: string | null): string {
  const { low, high, moreCents } = s, one = low.bids + high.bids === 1, bid = (n: number, x: string, y: string) => `${n} ${n === 1 ? `bid ${x}` : `bids ${y}`}`
  const parts = [low.bids > 0 && `${bid(low.bids, 'stays', 'stay')} at ${low.atCents === null ? 'your lowest bids' : `${euro(low.atCents, currency)} (your lowest)`}`, high.bids > 0 && `${bid(high.bids, 'goes', 'go')} down to ${high.atCents === null ? 'your highest bids' : `${euro(high.atCents, currency)} (your highest)`}`].filter(Boolean)
  return `${parts.join(', ')}.${moreCents > 0 ? ` In the good place ${one ? 'it' : 'they'} may cost up to ${euro(moreCents, currency)} more.` : ''}`
}
/** The change of the last days: of its best place, of another one, or bids that went down without a place. */
export const movedOf = (c: PlaceCamp, best: PlaceKey | null): JustMoved | null => (best && c.places[best]?.moved) || (PLACES.flatMap((p) => { const m = c.places[p.key]?.moved; return m ? [{ ...m, ...(best ? { place: p.name } : {}) }] : [] })[0] ?? c.paidLess ?? null)
export interface Weak { c: PlaceCamp; best: PlaceKey; lost: number; /** One of its places was changed in the last days: these numbers are of before that. */ moved: JustMoved | null }
/** Campaigns that sell well at one place and lose money at another: there the bids can go down while the good place keeps its price. */
export function weakOf(cs: readonly PlaceCamp[]): Weak[] {
  return cs.flatMap((c) => {
    const best = bestOf(c), bad = PLACES.filter((p) => p.key !== best && ['loses', 'noSale'].includes(verdictOf(c, p.key)))
    if (!best || !bad.length || shutForAll(c) || verdictOf(c, best) !== 'fine') return []
    return [{ c, best, lost: bad.reduce((a, p) => a + (at(c, p.key).spendCents ?? 0), 0), moved: movedOf(c, best) }]
  }).sort((a, b) => Number(!!a.moved) - Number(!!b.moved) || b.lost - a.lost)
}
/** Why the bids and the places of a campaign cannot change together; null: they can. */
export function shutForAll(c: PlaceCamp): string | null {
  if (c.noWrite) return c.noWrite.why
  if (c.lock?.places || c.lock?.bids) return `Locked by ${c.lock.by ?? 'a person'}`
  if (c.plan && Object.keys(c.plan.range).length) return 'An hourly plan decides there'
  return c.brain ? 'The Brain sets its bids and places' : c.middleBidCents === undefined ? NEEDS_MONEY : c.middleBidCents == null ? 'It has no keyword with a bid' : null
}
/** "Pay less in the weak places", as the server works it out: every bid down, the best place up by as much. null: over 900%. */
export const keepBest = (nowPct: number, lessPct: number): number | null => { const n = Math.round(((1 + nowPct / 100) / (1 - lessPct / 100) - 1) * 100); return n > MOST ? null : n }
export const lowerBid = (cents: number, lessPct: number) => Math.max(2, Math.round(cents * (1 - lessPct / 100)))
