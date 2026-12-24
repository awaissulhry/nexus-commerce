/**
 * WHICH garment of a kind lies on a hold place, and which is good. The ledger counts pieces; here each piece is followed from the move that brought it
 * among those that Quality has to look at (its origin). A move away may NAME the origin it takes from: then it is known. One that names none (from
 * before, or from a door that does not ask) is known too when only one could be meant, or when all of them left. Else nobody can say which one it was:
 * the first that came is taken for the count, and all that could be meant stay in doubt together until something names them or none of them waits.
 *
 *   to the finished goods      good
 *   out of the stock           gone (scrapped)
 *   to another shelf           not good: second quality; it waits on there
 *   a move that was taken back, and its way back: never were
 *   from the finished goods back to a hold place by hand: it may be any that was called good before, so one less of them is good now
 */
export type HoldArea = 'hold' | 'finished' | 'shelf'

export interface TraceMove {
  readonly id: string
  readonly pieces: number
  /** Null: into the stock, or out of it. */
  readonly from: string | null
  readonly to: string | null
  /** The origin it takes from (the move that brought the piece); null: nobody said. */
  readonly of: string | null
  /** It says itself what it brings: a parcel that came back, or a garment by its number. Only these count as held until they are good. */
  readonly named: boolean
  readonly reversalOfId: string | null
}

const GOOD = 'good'
const GONE = 'gone'

interface Origin {
  readonly id: string
  readonly pieces: number
  /** Where its pieces are: a place, GOOD or GONE. */
  readonly at: Map<string, number>
  /** It lay on a hold place since it came: on another shelf it is not good. */
  held: boolean
  /** Put there by hand, and it may be one that was called good before: naming it says a place, not a garment. */
  readonly byHand: boolean
  /** It counts as held until it is good: it came with a parcel, or with a number (TraceMove.named). */
  readonly counts: boolean
  /** Taken from the good ones by hand, whichever it was. `lenders`: those that count and were good then. */
  readonly offShelf: boolean
  readonly lenders: readonly Origin[]
  /** Those it can be taken for. */
  doubt: Set<Origin>
}

export interface HoldTrace {
  /** Of this origin's pieces, those that Quality moved among the good ones and that are still good (a count: in doubt, the first that came). */
  readonly good: (origin: string) => number
  /** And those that were scrapped (a count, too). The others wait, or are of second quality. */
  readonly scrapped: (origin: string) => number
  /** Whether a piece of this origin may still wait for Quality. */
  readonly waits: (origin: string) => boolean
  /** It is known that all of its pieces are among the good ones: neither it nor one that it can be taken for waits, or was scrapped. */
  readonly surelyGood: (origin: string) => boolean
  /** It is known that all of its pieces were scrapped. */
  readonly surelyScrapped: (origin: string) => boolean
  /** What may lie at this place, the oldest first: how many pieces lie there of all of them, and of each at most. */
  readonly lying: (place: string) => { readonly pieces: number; readonly origins: readonly { readonly id: string; readonly atMost: number }[] }
}

/** `gone`: origins that are not in the house any more, as somebody else knows (their garment was shipped since, or came back once more as another one). */
export function traceHold(moves: readonly TraceMove[], areaOf: (place: string) => HoldArea, gone: ReadonlySet<string> = new Set()): HoldTrace {
  const ids = new Set(moves.map((move) => move.id))
  const undone = new Set(moves.flatMap((move) => (move.reversalOfId && ids.has(move.reversalOfId) ? [move.id, move.reversalOfId] : [])))
  const origins: Origin[] = []
  const spotOf = (place: string | null): string => (place === null ? GONE : areaOf(place) === 'finished' ? GOOD : place)
  const count = (origin: Origin, spot: string): number => origin.at.get(spot) ?? 0
  const put = (origin: Origin, spot: string, pieces: number): void => {
    const now = count(origin, spot) + pieces
    if (now > 0) origin.at.set(spot, now)
    else origin.at.delete(spot)
    if (pieces > 0 && spot !== GOOD && spot !== GONE && areaOf(spot) === 'hold') origin.held = true
  }
  const shift = (origin: Origin, from: string, to: string, pieces: number): void => {
    put(origin, from, -pieces)
    put(origin, to, pieces)
  }
  const together = (some: readonly Origin[]): void => {
    const all = new Set(some.flatMap((origin) => [...origin.doubt]))
    for (const origin of all) origin.doubt = all
  }
  const waitsNow = (origin: Origin): boolean => [...origin.at].some(([spot, pieces]) => pieces > 0 && spot !== GOOD && spot !== GONE && (origin.held || areaOf(spot) === 'hold'))
  const isHere = (origin: Origin): boolean => origin.counts && !gone.has(origin.id)
  /** Known: it leaves the doubt, and one that is left alone is known, too. */
  const settle = (origin: Origin): void => {
    if (origin.doubt.size === 1) return
    const rest = new Set([...origin.doubt].filter((other) => other !== origin))
    for (const other of rest) other.doubt = rest
    origin.doubt = new Set([origin])
  }
  /** The origin is said to have pieces there: those in doubt with it take its other places. */
  const bring = (origin: Origin, spot: string, wanted: number): number => {
    for (const other of origin.doubt) {
      while (count(origin, spot) < wanted && other !== origin && count(other, spot) > 0) {
        const elsewhere = [...origin.at.keys()].find((entry) => entry !== spot)
        if (elsewhere === undefined) return count(origin, spot)
        const pieces = Math.min(wanted - count(origin, spot), count(other, spot), count(origin, elsewhere))
        shift(other, spot, elsewhere, pieces)
        shift(origin, elsewhere, spot, pieces)
      }
    }
    return count(origin, spot)
  }

  for (const move of moves) {
    if (undone.has(move.id)) continue
    const from = move.from === null ? null : spotOf(move.from)
    const to = spotOf(move.to)
    if (from === to) continue
    if (from === null || from === GOOD) {
      if (to === GOOD || to === GONE) continue
      const before = from === GOOD && !move.named && areaOf(to) === 'hold' ? origins.filter((other) => count(other, GOOD) > 0 && !gone.has(other.id)) : []
      const origin: Origin = {
        id: move.id,
        pieces: move.pieces,
        at: new Map(),
        held: false,
        byHand: before.length > 0,
        counts: move.named,
        offShelf: from === GOOD && !move.named && areaOf(to) === 'hold',
        lenders: [...new Set(before.flatMap((other) => (other.offShelf ? other.lenders : [other])))],
        doubt: new Set(),
      }
      origin.doubt.add(origin)
      put(origin, to, move.pieces)
      origins.push(origin)
      if (before.length > 0) together([origin, ...before])
      continue
    }
    let left = move.pieces
    const said = move.of === null ? undefined : origins.find((origin) => origin.id === move.of)
    if (said) {
      const pieces = Math.min(left, bring(said, from, left))
      if (pieces > 0) shift(said, from, to, pieces)
      left -= pieces
      if (said.pieces === 1 && !said.byHand) settle(said)
    }
    if (left <= 0) continue
    const there = origins.filter((origin) => count(origin, from) > 0)
    const lying = there.reduce((sum, origin) => sum + count(origin, from), 0)
    // All of them left, or only one was there and nobody else can be meant: it is known.
    if (left < lying && (there.length > 1 || there.some((origin) => origin.doubt.size > 1))) together(there)
    for (const origin of there) {
      const pieces = Math.min(left, count(origin, from))
      if (pieces > 0) shift(origin, from, to, pieces)
      left -= pieces
    }
  }

  // A good garment that a hand put on a hold place, and that is not good again: so many less of those that count are good, first of those that were good
  // then. One that came later is not the one that the hand took, except when they are in doubt together since.
  const since = new Map(origins.map((origin, index) => [origin, index]))
  const lent = new Map(origins.map((origin) => [origin, { waits: 0, scrapped: 0 }]))
  const lentOf = (origin: Origin): number => lent.get(origin)!.waits + lent.get(origin)!.scrapped
  for (const hand of origins.filter((origin) => origin.offShelf)) {
    const scrapped = count(hand, GONE)
    for (const [way, wanted] of [['scrapped', scrapped], ['waits', hand.pieces - count(hand, GOOD) - scrapped]] as const) {
      let left = wanted
      for (const lender of [...hand.lenders, ...origins.filter((other) => since.get(other)! < since.get(hand)! || hand.doubt.has(other))].filter(isHere)) {
        const pieces = Math.min(left, count(lender, GOOD) - lentOf(lender))
        if (pieces <= 0) continue
        lent.get(lender)![way] += pieces
        left -= pieces
      }
    }
  }
  const byId = new Map(origins.map((origin) => [origin.id, origin]))
  const ofId = <T>(id: string, none: T, say: (origin: Origin) => T): T => (byId.has(id) ? say(byId.get(id)!) : none)
  const allAt = (origin: Origin, spot: string): boolean => count(origin, spot) === origin.pieces
  // Doubt about garments that are all decided is none.
  return {
    good: (id) => ofId(id, 0, (origin) => count(origin, GOOD) - lentOf(origin)),
    scrapped: (id) => ofId(id, 0, (origin) => count(origin, GONE) + lent.get(origin)!.scrapped),
    surelyGood: (id) => ofId(id, false, (origin) => [...origin.doubt].every((other) => allAt(other, GOOD))),
    surelyScrapped: (id) => ofId(id, false, (origin) => [...origin.doubt].every((other) => allAt(other, GONE))),
    waits: (id) => [...(byId.get(id)?.doubt ?? [])].some(waitsNow),
    lying: (place) => {
      const there = origins.filter((origin) => count(origin, place) > 0)
      const pieces = there.reduce((sum, origin) => sum + count(origin, place), 0)
      const may = new Set(there.flatMap((origin) => [...origin.doubt]))
      return { pieces, origins: origins.filter((origin) => may.has(origin)).map((origin) => ({ id: origin.id, atMost: Math.min(pieces, origin.doubt.size > 1 ? origin.pieces : count(origin, place)) })) }
    },
  }
}
