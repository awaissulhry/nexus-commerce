/**
 * Which bid a stop gives back, when the one it remembers was refused. Pure: the lines of one bid in, the next bid out.
 *
 * The rule. After a stop the newest wish that still STANDS comes back. A wish is a bid a person set as the normal one. It stands
 * no longer when
 *   · the person stopped or undid it, or its own line was refused or not sent, and they read why. That also ends the queued ones it
 *     had replaced by then: the person replaced those themselves, and Nexus goes back over all of them without a stop too. One that
 *     still waited at that moment is what Nexus went back to, so it stands, also when a stop's line replaced it later (`ended`);
 *   · Amazon, or a limit in Nexus, said no to that number since;
 *   · Amazon took a newer bid.
 * When none stands: the bid from before the first of them, and after that the one Amazon really had. These two are asked for twice
 * each, hours apart, because Amazon had held them. Then nobody asks any more by himself, and a person is told.
 *
 * Never higher than the higher one of the newest wish and the bid from before the stop: 84 and then 20, and the 20 is refused, does
 * not bring the 84 back (the person had given it up) but the 35 from before. 84 and then 90, and the 90 is refused: 84.
 *
 * "The campaign is closed", "ads are halted", "no connection", "Amazon is busy" say nothing about a number: nothing changes, and
 * the same bid is asked for later. That holds whoever ends the stop: a line is judged by what it IS (`what`), not by who pressed.
 *
 * It cannot go round: the walk only goes to older lines (time, then id), and a line that fell away once stays so, because the
 * refusal that ended it stays newer than it. So a wish is asked for once at most, and the walk ends after as many bids as there
 * are wishes, and two. A price rule's bid that waited for the end of the stop is a wish like a person's.
 */

/** One write (or kept wish) of one bid. `before`: the normal bid it replaced, when known. */
export interface BidLine {
  at: number
  id: string
  /** `wish` a person's own bid. `back` a give-back. `stop` a stop's low bid. `other` an engine's, an hour's, a rule's. */
  what: 'wish' | 'back' | 'stop' | 'other'
  cents: number
  before: number | null
  /** No stop had lowered the bid from before: it was the person's own, however low it is. */
  own?: true
  /** `waits` nobody said anything about it. `taken` by Amazon. `refused` by Amazon for good. `limited` a limit in Nexus said no.
   *  `over` this line ended, and nothing was said about its number. `stopped` by the person. */
  end: 'waits' | 'taken' | 'refused' | 'limited' | 'over' | 'stopped'
  /** It had a place in the queue. False: a wish kept in the log while the stop was on. */
  queued: boolean
  /** When a queued line ended (replaced, refused, stopped). Infinity: it still waits. Not given: not known. */
  ended?: number | null
}

/** So often a bid that Amazon had held is asked for again after it was refused. */
export const TIMES_ASKED = 2

interface Walk { standing: BidLine[]; wished: ReadonlySet<number>; before: number | null; refusals: ReadonlyMap<number, number>; /** Nothing above this comes back. */ most: number | null }

const newestFirst = (a: BidLine, b: BidLine): number => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
/** Here the walk ends: nothing older matters, so nothing older has to be read. */
export const endsTheWalk = (l: BidLine): boolean => l.end === 'taken' && l.what !== 'stop'

function walk(lines: readonly BidLine[]): Walk {
  const standing: BidLine[] = [], wished = new Set<number>(), said = new Set<number>(), refusals = new Map<number, number>()
  let newest: BidLine | null = null, oldest: BidLine | null = null, before: number | null = null
  let gone: number | null = null // when a person's own line ended that takes with it what it had replaced by then
  for (const l of [...lines].sort(newestFirst)) {
    if (l.what !== 'stop' && (l.end === 'refused' || l.end === 'limited')) said.add(l.cents)
    // A person's own press that was refused does not use up the two times of the bid from before.
    if (l.what !== 'stop' && l.what !== 'wish' && l.end === 'refused') refusals.set(l.cents, (refusals.get(l.cents) ?? 0) + 1)
    const replaced: boolean = gone != null && l.queued && l.end === 'waits' && (l.ended ?? -Infinity) <= gone
    if (l.queued && !replaced) gone = l.what === 'wish' && l.end !== 'waits' && l.end !== 'taken' ? l.ended ?? Infinity : null
    if (l.what === 'stop') continue
    // What Amazon took is over with all that is older. An hour's bid is no normal one, so its number is not taken from here.
    if (endsTheWalk(l)) { if (!oldest && l.what === 'wish') before = l.cents; break }
    if (l.what !== 'wish') continue
    oldest = l
    if (!newest && l.end !== 'stopped') newest = l
    wished.add(l.cents)
    if (l.end === 'waits' && !replaced && !said.has(l.cents)) standing.push(l)
  }
  if (oldest) before = oldest.before
  const most = newest && before != null ? Math.max(newest.cents, before) : newest?.cents ?? before
  return { standing: standing.filter((l) => l.cents <= most!), wished, before, refusals, most }
}

/**
 * The bid to remember after `holds`, the remembered one, was refused: `holds` itself while it is to be asked for once more.
 * `atAmazon`: the bid Amazon really had before the stop, where the history knows it. Null: a person must look.
 */
export function afterRefusal(lines: readonly BidLine[], holds: number, atAmazon: number | null = null): number | null {
  const w = walk(lines), again = (cents: number) => (w.refusals.get(cents) ?? 0) < TIMES_ASKED
  // No line says where it came from (older than the lines, or an engine's): as a bid that Amazon had held.
  if (!w.wished.has(holds) && holds !== w.before && holds !== atAmazon && again(holds)) return holds
  if (w.standing.length) return w.standing[0]!.cents
  // No wish explains what is remembered: then that is the bid from before, and nothing higher follows it.
  const known = w.before ?? (w.wished.has(holds) ? null : holds), most = Math.max(w.most ?? 0, known ?? 0)
  const had = atAmazon != null && (known == null || atAmazon <= most) ? atAmazon : null
  return [w.before, had].find((c): c is number => c != null && again(c)) ?? null
}

/** Does the memory still read a wish that fell away already? Then it is not asked for at all (the release before this one left such rows). */
export function fellAway(lines: readonly BidLine[], holds: number): boolean {
  const w = walk(lines)
  // The same number may be the bid from before, too: that one has its turn when no wish stands.
  return w.wished.has(holds) && !w.standing.some((l) => l.cents === holds) && (holds !== w.before || w.standing.length > 0)
}

/** Whose wish it was, for the words to people: as far as the walk goes. */
export function wishOf<L extends BidLine>(lines: readonly L[], cents: number): L | undefined {
  for (const l of [...lines].sort(newestFirst)) {
    if (l.what === 'wish' && l.cents === cents) return l
    if (endsTheWalk(l)) return undefined
  }
  return undefined
}
