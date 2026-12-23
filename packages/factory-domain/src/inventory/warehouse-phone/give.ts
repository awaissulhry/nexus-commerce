import { quantityText } from '../ledger/moves'
import { Dec, ZERO, type Decimal } from '../../tax/decimal'

/**
 * The warehouse phone's "Give": which open work still needs material, and what of it is not here. Pure.
 *
 * The work comes in the order it is given to (the most urgent first). The stock is shared out in that order, so two orders never read the
 * same roll as theirs: the first gets it, the next one reads what is missing for it. What is reserved for a work is kept for it first, also
 * when another work is more urgent: the give refuses it to anybody else.
 */

/** One material in one colour; `ownerPartyId`: what a customer sent for their own orders, which no other work may take. */
export const materialKey = (itemId: string, itemColourId: string | null, ownerPartyId: string | null = null): string => `${itemId}|${itemColourId ?? '-'}${ownerPartyId === null ? '' : `|${ownerPartyId}`}`

export interface WorkNeeds {
  readonly workOrderId: string
  /** `ownKey`: the customer's own stock of it, taken before ours. */
  readonly needs: readonly { readonly key: string; readonly ownKey?: string | null | undefined; readonly planned: string; readonly given: string; /** What of it is reserved for this work. */ readonly reserved?: string | undefined }[]
}

export interface ShortThing {
  readonly key: string
  /** What cannot be given now. */
  readonly missing: string
  /** What of it can be given now. */
  readonly there: string
}

export interface GiveRow {
  readonly workOrderId: string
  /** The materials that still wait to be given. */
  readonly things: number
  readonly short: readonly ShortThing[]
}

export function giveRows(work: readonly WorkNeeds[], stock: ReadonlyMap<string, string>): GiveRow[] {
  const left = new Map<string, Decimal>([...stock].map(([key, quantity]) => [key, new Dec(quantity)]))
  const take = (key: string, most: Decimal): Decimal => {
    const got = Dec.min(Dec.max(left.get(key) ?? ZERO, ZERO), Dec.max(most, ZERO))
    left.set(key, (left.get(key) ?? ZERO).minus(got))
    return got
  }
  // Reserved first, for whom it is reserved: from the customer's own stock, then from ours.
  const kept = work.map((entry) =>
    entry.needs.map((need) => {
      const wanted = Dec.min(new Dec(need.reserved ?? '0'), new Dec(need.planned).minus(need.given))
      const own = need.ownKey ? take(need.ownKey, wanted) : ZERO
      return own.plus(take(need.key, wanted.minus(own)))
    }),
  )
  return work.flatMap((entry, at): GiveRow[] => {
    let things = 0
    const short: ShortThing[] = []
    for (const [index, need] of entry.needs.entries()) {
      const open = new Dec(need.planned).minus(need.given)
      if (!open.gt(0)) continue
      things += 1
      let there = kept[at]![index]!
      for (const key of need.ownKey ? [need.ownKey, need.key] : [need.key]) {
        there = there.plus(take(key, open.minus(there)))
      }
      if (there.lt(open)) short.push({ key: need.key, missing: quantityText(open.minus(there)), there: quantityText(there) })
    }
    return things === 0 ? [] : [{ workOrderId: entry.workOrderId, things, short }]
  })
}

/** Nothing of it can be given now. */
export const nothingHere = (row: Pick<GiveRow, 'things' | 'short'>): boolean => row.short.length === row.things && row.short.every((entry) => new Dec(entry.there).isZero())

/** Work that can get something now first, each part in the order it came. */
export const urgentFirst = <Row extends Pick<GiveRow, 'things' | 'short'>>(rows: readonly Row[]): Row[] => [...rows.filter((row) => !nothingHere(row)), ...rows.filter(nothingHere)]
