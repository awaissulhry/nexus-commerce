/** "Why did it change?": which of the things that Nexus sees fits the days and the direction. Pure (`why.vitest.test.ts`). */
import type { AdsCause, AdsCauseKind, AdsCauseRole } from '@nexus/shared/ads-products'

export interface WhyIn {
  /** Percent of pieces a day against the days before. */
  changePct: number
  /** Each part is null when it could not be read. */
  prices: ReadonlyArray<{ at: string; before: number | null; after: number | null; currency: string }> | null
  /** Sizes that were gone in the days of now and not before: their part of the pieces of a year, 0 to 100. `backPct`: gone before, here again. */
  stock: { gonePct: number; names: string[]; since: string | null; backPct: number } | null
  photos: ReadonlyArray<{ at: string }> | null
  /** Campaigns whose bids are held low now, of all that are on; how many bids and budgets went up and down in these days. */
  bids: { low: number; of: number; since: string | null; up: number; down: number } | null
  /** Percent of the looks at the buy box that were ours. */
  buybox: { before: number; now: number } | null
  /** How often the ads were shown a day. */
  views: { before: number; now: number } | null
  /** The same two spans one year ago, pieces a day. */
  season: { before: number; now: number } | null
}
const LEAST = 5, ROLE: Record<AdsCauseRole, number> = { main: 0, also: 1, no: 2, blind: 3 }
const cause = (kind: AdsCauseKind, role: AdsCauseRole, o: Partial<AdsCause> = {}): AdsCause => ({ kind, role, n: null, from: null, to: null, what: null, since: null, currency: null, ...o })
const moved = (a: number, b: number): number | null => (a > 0 ? ((b - a) / a) * 100 : null)

/** Everything that was looked at. At most one of them is "main": the one that can explain a good part of the change. */
export function causesOf(x: WhyIn): AdsCause[] {
  const down = x.changePct < 0, out: Array<{ c: AdsCause; weight: number }> = [], add = (c: AdsCause, weight = 0): void => { out.push({ c, weight }) }
  if (!x.stock) add(cause('stock', 'blind')); else { const n = down ? x.stock.gonePct : x.stock.backPct; if (n >= LEAST) add(cause('stock', 'also', { n: Math.round(n), what: down ? x.stock.names.slice(0, 3).join(', ') || null : 'back', since: down ? x.stock.since : null }), n); else add(cause('stock', 'no')) }
  if (!x.bids) add(cause('bids', 'blind')); else {
    const n = x.bids.up + x.bids.down, fits = n >= 3 && (down ? x.bids.down > x.bids.up : x.bids.up > x.bids.down)
    if (down && x.bids.low) add(cause('bids', 'also', { n: x.bids.low, to: x.bids.of, what: 'low', since: x.bids.since }), (x.bids.low / Math.max(1, x.bids.of)) * 100)
    else add(cause('bids', fits ? 'also' : 'no', { n, from: x.bids.down, to: x.bids.up, what: 'moved' }), fits ? LEAST : 0)
  }
  if (!x.prices) add(cause('price', 'blind')); else {
    const all = [...x.prices].sort((a, b) => a.at.localeCompare(b.at)), first = all[0], last = all.at(-1), pct = first?.before && last?.after ? moved(first.before, last.after) : null, fits = pct !== null && Math.abs(pct) >= 3 && pct > 0 === down
    add(cause('price', fits ? 'also' : 'no', first && last ? { from: first.before, to: last.after, since: first.at, currency: last.currency } : {}), fits ? Math.min(100, Math.abs(pct!) * 3) : 0)
  }
  if (!x.buybox) add(cause('buybox', 'blind')); else { const lost = x.buybox.before - x.buybox.now, fits = down ? lost >= 20 : lost <= -20; add(cause('buybox', fits ? 'also' : 'no', { from: Math.round(x.buybox.before), to: Math.round(x.buybox.now) }), fits ? Math.abs(lost) : 0) }
  for (const [kind, two, least] of [['visits', x.views, 25], ['season', x.season, 10]] as const) {
    const pct = two && moved(two.before, two.now)
    if (pct === null) { add(cause(kind, 'blind')); continue }
    const fits = Math.abs(pct) >= least && pct < 0 === down; add(cause(kind, fits ? 'also' : 'no', { n: Math.round(pct) }), fits ? Math.min(Math.abs(pct), Math.abs(x.changePct)) / 2 : 0)
  }
  // Nobody can say what a photo does: it stands beside the others and never on top.
  add(!x.photos ? cause('photo', 'blind') : x.photos.length ? cause('photo', 'also', { n: x.photos.length, since: x.photos[0]!.at }) : cause('photo', 'no'))
  const top = [...out].sort((a, b) => b.weight - a.weight)[0]!, main = top.weight >= Math.max(8, Math.abs(x.changePct) * 0.3)
  return out.map((o) => (main && o === top ? { ...o, c: { ...o.c, role: 'main' as const } } : o)).sort((a, b) => ROLE[a.c.role] - ROLE[b.c.role] || b.weight - a.weight).map((o) => o.c)
}
