/**
 * Puts the cards of a price list on pages: as many as really fit, in the order they came, and never a card in two pieces. Pure.
 *   Two columns. The next card goes where the page is emptier, so its top is never higher than the one before it.
 *   A card that fits in no column goes below them over the whole width (its sizes stand six in a row, so it is lower).
 *   Cards of about one height stand in straight rows: four small families fill a page.
 */
export interface CardSize { /** As one of two columns. */ h: number; /** Over the whole width. */ wide: number }
/** `col` 2 = the whole width. */
export interface Placed { i: number; col: 0 | 1 | 2; y: number; h: number }

const EPS = 0.01
export function packCards(cards: readonly CardSize[], full: number, gap: number): Placed[][] {
  const pages: Placed[][] = []; let now: Placed[] = [], ends = [0, 0]
  const put = (i: number): boolean => {
    const { h, wide } = cards[i], col = ends[1] < ends[0] ? 1 : 0, below = Math.max(...ends)
    if (ends[col] + h <= full + EPS) { now.push({ i, col, y: ends[col], h }); ends[col] += h + gap; return true }
    if (below + wide <= full + EPS) { now.push({ i, col: 2, y: below, h: wide }); ends = [below + wide + gap, below + wide + gap]; return true }
    return false
  }
  /** The last card has nobody beside it: over the whole width it is lower, and the page has no hole. */
  const widen = (): boolean => {
    const last = now[now.length - 1], run = now.length - 1 - now.map((c) => c.col).lastIndexOf(2)
    if (!last || last.col === 2 || run % 2 === 0) return false
    const y = Math.max(0, ...now.slice(0, -1).map((c) => c.y + c.h + gap)), { wide } = cards[last.i]
    if (y + wide > full + EPS) return false
    now[now.length - 1] = { i: last.i, col: 2, y, h: wide }; ends = [y + wide + gap, y + wide + gap]
    return true
  }
  cards.forEach((_, i) => {
    if (put(i) || (widen() && put(i))) return
    if (now.length) pages.push(straight(now, full, gap))
    now = []; ends = [0, 0]
    // Higher than a whole page: the caller cuts such a card before; here it stands alone rather than get lost.
    if (!put(i)) { now = [{ i, col: 2, y: 0, h: Math.min(cards[i].wide, full) }]; ends = [full, full] }
  })
  if (now.length) pages.push(straight(now, full, gap))
  return pages
}
/** The same cards in straight rows, when the page has room for them. Half, a third or a quarter of a page each when that is enough. */
function straight(cards: readonly Placed[], full: number, gap: number): Placed[] {
  const rows: Placed[][] = []
  for (const c of cards) { const row = rows[rows.length - 1]; if (c.col !== 2 && row?.length === 1 && row[0].col !== 2) row.push(c); else rows.push([c]) }
  const high = rows.map((r) => Math.max(...r.map((c) => c.h))), slot = (k: number) => (full - (k - 1) * gap) / k
  if (high.reduce((n, h) => n + h, (rows.length - 1) * gap) > full + EPS) return [...cards]
  const k = cards.some((c) => c.col === 2) ? undefined : [4, 3, 2].find((x) => rows.length <= x && high.every((h) => h <= slot(x) + EPS))
  let y = 0
  return rows.flatMap((r, n) => { const h = k ? slot(k) : high[n], at = y; y += h + gap; return r.map((c, x): Placed => ({ i: c.i, col: c.col === 2 ? 2 : (x as 0 | 1), y: at, h })) })
}
