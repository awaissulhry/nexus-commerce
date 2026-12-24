/**
 * Which numbers wait for Quality. The ledger counts pieces, and Quality says how many are good, not which number. So the garments of one kind on the
 * hold places are looked at as stays: from the first piece that came until none of them waits any more.
 *
 *   to the finished goods, or out of the stock (scrapped)   the piece is decided
 *   to another shelf (second quality)                       it is not good: it waits on as part of its stay, until it goes to the finished goods or out
 *   a move that was taken back, and its way back            never were
 *   from the finished goods back to a hold place, by hand   it may be any that was called good before: the last stay goes on
 *
 * A number waits as long as the stay in which it came is not over. A stay that is over stays over: another garment of the kind that comes later
 * waits alone.
 */
export type HoldArea = 'hold' | 'finished' | 'shelf'

export interface HoldMove {
  readonly id: string
  readonly at: Date
  readonly pieces: number
  /** Null: into the stock, or out of it. */
  readonly from: HoldArea | null
  readonly to: HoldArea | null
  /** A garment of a return's row: a stay of its own begins with it, or it joins the one that is open. */
  readonly ofReturn: boolean
  readonly reversalOfId: string | null
}

interface Stay {
  readonly from: Date
  until: Date | null
  /** Its pieces that Quality put on another shelf. */
  apart: number
}

/** `moves`: the garment's moves at the site, the oldest first. The answer says if a number that came at that time still waits. */
export function waitsSince(moves: readonly HoldMove[]): (came: Date) => boolean {
  const ids = new Set(moves.map((move) => move.id))
  const undone = new Set(moves.flatMap((move) => (move.reversalOfId && ids.has(move.reversalOfId) ? [move.id, move.reversalOfId] : [])))
  const stays: Stay[] = []
  let lies = 0
  for (const move of moves) {
    if (undone.has(move.id) || move.from === move.to) continue
    const last = stays[stays.length - 1]
    if (move.to === 'hold') {
      lies += move.pieces
      const apart = move.from === 'shelf' ? stays.find((stay) => stay.apart > 0) : undefined
      if (apart) apart.apart = Math.max(0, apart.apart - move.pieces)
      const again = apart ?? (move.from === 'finished' && !move.ofReturn ? last : undefined)
      if (again) for (const stay of stays.slice(stays.indexOf(again))) stay.until = null
      else if (!last || last.until) stays.push({ from: move.at, until: null, apart: 0 })
    } else if (move.from === 'hold') {
      lies = Math.max(0, lies - move.pieces)
      if (last && move.to === 'shelf') last.apart += move.pieces
      if (lies === 0) for (const stay of stays) stay.until ??= move.at
    } else if (move.from === 'shelf') {
      let left = move.pieces
      for (const stay of stays) {
        const taken = Math.min(left, stay.apart)
        stay.apart -= taken
        left -= taken
      }
    }
  }
  return (came) => {
    const stay = [...stays].reverse().find((entry) => entry.from <= came)
    return stay !== undefined && (stay.until === null || stay.apart > 0)
  }
}
