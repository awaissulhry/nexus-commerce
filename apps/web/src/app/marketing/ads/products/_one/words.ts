/** What a word tells us. Pure (`words.vitest.test.ts`). A tip is what the numbers show; the change itself is made in the Ad Manager. */
import type { AdsProductWord } from '@nexus/shared/ads-products'

const FEW = 10, LITTLE = 5
/** They buy it more than they see it: showing it more should bring orders. */
const little = (w: AdsProductWord): boolean => w.seenPct !== null && w.seenPct < LITTLE && w.orders >= 2
const empty = (w: AdsProductWord): boolean => w.clicks >= FEW && w.orders === 0
export function wordTiles(words: readonly AdsProductWord[]): { clicked: number; best: number | null; little: number; empty: number; emptyCents: number | null } {
  const orders = words.reduce((n, w) => n + w.orders, 0), none = words.filter(empty), top = [...words].sort((a, b) => b.orders - a.orders).slice(0, 2).reduce((n, w) => n + w.orders, 0)
  return { clicked: words.filter((w) => w.clicks > 0).length, best: orders > 0 ? (top / orders) * 100 : null, little: words.filter(little).length, empty: none.length, emptyCents: none.some((w) => w.spendCents === null) ? null : none.reduce((n, w) => n + (w.spendCents ?? 0), 0) }
}
export function wordTip(w: AdsProductWord): string {
  if (empty(w)) return `${w.clicks} clicks and no sale: block it, or bid less`
  if (little(w)) return 'It sells, but few people see it: a higher bid shows it more'
  if (w.orders >= 2 && !w.hasKeyword) return 'It sells without a keyword of its own'
  if (w.seenPct !== null && w.clickedPct !== null && w.seenPct >= 1 && w.clickedPct < w.seenPct * 0.6) return 'Many see it, few click: look at the photo and the price'
  if (w.clickedPct !== null && w.boughtPct !== null && w.clickedPct >= 1 && w.boughtPct < w.clickedPct * 0.6) return 'Many click, few buy: look at the page, the sizes and the price'
  if (!w.clicks && !w.hasKeyword && w.volume > 0) return 'No ads of ours for it'
  return w.orders > 0 ? 'It works' : 'Too early to say'
}
