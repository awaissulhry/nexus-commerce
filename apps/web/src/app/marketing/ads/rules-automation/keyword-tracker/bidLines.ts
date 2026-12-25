/**
 * "Set all bids to…": what one number does to every line of a search, before it is sent. A line that cannot take the number is
 * left out, with the reason; it is never lowered for the person. The server decides (`BidLook`); two things it says only while
 * it sends stand here already: a campaign that is held low now, and one whose bids somebody locked. Pure.
 */
import { cash } from '../_searches/words'
import type { BidLook, LeftOut, LineState, RankLine } from './rankTypes'

export interface Why { words: string; /** A way that helps, in words. */ fix?: 'open' | 'limit' }
export interface BidLine { line: RankLine; why: Why | null }
const WHY = (l: RankLine, market: string, floor: number): Readonly<Record<LeftOut, Why>> => ({
  not_write_enabled: { words: 'Nexus may not change this campaign', fix: 'open' }, suppressed_flag: { words: 'It sleeps, and stays asleep' }, suppressed_by_bid: { words: 'It sleeps, and stays asleep' },
  over_campaign_ceiling: { words: `Your highest bid here is ${cash({ market }, l.maxCents)}`, fix: 'limit' }, below_floor: { words: `The lowest bid is ${cash({ market }, Math.max(l.minCents ?? 0, floor))}` }, no_change: { words: 'It has this bid already' },
})
const STATE: Partial<Record<LineState, string>> = { archived: 'It is archived', heldLow: 'Its campaign is held low now. When that ends, the old bid comes back, over yours' }
/** `look` null: not known yet, or no number is typed. */
export function linesFor(lines: readonly RankLine[], look: BidLook | null, market: string): BidLine[] {
  const of = new Map((look?.lines ?? []).map((l) => [l.id, l.why]))
  return lines.map((line) => {
    if (STATE[line.state]) return { line, why: { words: STATE[line.state]! } }
    const code = look ? of.get(line.id) : null
    if (look && code === undefined) return { line, why: { words: 'It is new since you opened this window. Open it again' } }
    if (code) return { line, why: WHY(line, market, look!.floorCents)[code] }
    return { line, why: line.open ? null : { words: 'Somebody locked the bids of this campaign', fix: 'open' } }
  })
}
/** About how much more (or less) a day: the money of 30 days moves with the bid. Null: nobody may see it. */
export function perDay(lines: readonly BidLine[], cents: number): number | null {
  let sum = 0
  for (const { line, why } of lines) if (!why) { if (line.spendCents === undefined || line.bidCents === undefined) return null; if (line.bidCents > 0) sum += ((cents - line.bidCents) / line.bidCents) * (line.spendCents / 30) }
  return sum
}
/** The highest number that every open line takes; null when none has a limit. */
export function highest(lines: readonly RankLine[]): number | null {
  const caps = lines.filter((l) => l.open && l.state === 'runs' && l.maxCents != null).map((l) => l.maxCents!)
  return caps.length ? Math.min(...caps) : null
}
/** The bid in the middle of the lines that run: "most bids are near €0.72". */
export function usual(lines: readonly RankLine[]): number | null {
  const bids = lines.filter((l) => l.state === 'runs' && l.normalCents).map((l) => l.normalCents!).sort((a, b) => a - b)
  return bids.length ? bids[(bids.length - 1) >> 1]! : null
}
/** "0,72" → 72 cents; null: that is no price. */
export function centsOf(text: string): number | null {
  const t = text.trim().replace(',', '.')
  return /^\d{1,4}(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : null
}
export const MATCH: Readonly<Record<string, string>> = { EXACT: 'Exact', PHRASE: 'Phrase', BROAD: 'Broad' }
export const matchWord = (m: string): string => MATCH[m.toUpperCase()] ?? m.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
