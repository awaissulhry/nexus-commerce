import { quantityText } from '../ledger/moves'
import { Dec, ZERO, type Decimal } from '../../tax/decimal'

/**
 * WHAT A WORK GETS OF ONE MATERIAL WITHOUT A PERSON CHOOSING. Two presses ask it: "Give all to this work" in the office, and "All used?" at
 * Cutting. It takes only what leaves no choice: what is here, free, and of ONE lot, for the lot is what a garment is traced by. Where a person
 * has to look, nothing is taken and the reason is said. Leather kept hide by hide goes in whole hides. Pure.
 */

/** One part of the free stock: a hide, or what is free of a lot (null: kept without lots). */
export interface FreePart {
  readonly lotId: string | null
  readonly hideId: string | null
  readonly quantity: string
  /** Reserved for this very work: somebody chose it. */
  readonly mine?: boolean
  /** The customer of the work gave it: it goes first, and to nobody else. */
  readonly theirs?: boolean
  /** The shade the hide belongs to, where the site asks one shade for an order; null: no question. */
  readonly shade?: string | null
}

export interface WorkLine {
  /** What the work still needs, in the material's base unit. */
  readonly needs: string
  readonly byHide: boolean
  /** The oldest first. */
  readonly free: readonly FreePart[]
  /** What is here and may not be taken now: on hold or waiting for a test; rolls with a tag of their own; reserved for other work. */
  readonly onHold: string
  readonly inRolls: string
  readonly forOthers: string
  /** Hides nobody may put with others (out of shade). */
  readonly outOfShade: string
  /** The lots and the shades this work already holds of the material: it stays with them. */
  readonly atWork: { readonly lots: readonly (string | null)[]; readonly shades: readonly string[] }
}

export interface WorkLineRules {
  /** Several lots and no choice of a person: the oldest first (a material nobody has to trace). Else the line is left out. */
  readonly oldestFirst: boolean
  /** Less is here than needed: what is here all the same (it was used). Else the line is left out. */
  readonly partly: boolean
}

/**
 *   NONE_HERE     nothing of it is in stock
 *   SHORT         something is here, not enough
 *   ON_HOLD       it is here, on hold or waiting for its test
 *   SEVERAL_LOTS  a person says which lot
 *   SHADES        no one shade has enough
 *   IN_ROLLS      it lies in rolls with a tag: given roll by roll
 *   FOR_OTHERS    what is here is reserved for other work
 */
export const LEFT_OUT = ['NONE_HERE', 'SHORT', 'ON_HOLD', 'SEVERAL_LOTS', 'SHADES', 'IN_ROLLS', 'FOR_OTHERS'] as const
export type LeftOutWhy = (typeof LEFT_OUT)[number]

export interface TakenPart {
  readonly lotId: string | null
  readonly hideId: string | null
  readonly quantity: string
}
export type WorkLineChoice = { readonly take: readonly TakenPart[]; /** Not covered by what is taken. */ readonly short: string } | { readonly leftOut: LeftOutWhy; readonly here: string }

const sumOf = (parts: readonly FreePart[]): Decimal => parts.reduce<Decimal>((sum, part) => sum.plus(part.quantity), ZERO)
const groupsOf = <K>(parts: readonly FreePart[], keyOf: (part: FreePart) => K): Map<K, FreePart[]> => {
  const groups = new Map<K, FreePart[]>()
  for (const part of parts) groups.set(keyOf(part), [...(groups.get(keyOf(part)) ?? []), part])
  return groups
}

export function chooseForWork(line: WorkLine, rules: WorkLineRules): WorkLineChoice {
  const needs = new Dec(line.needs)
  if (!needs.gt(0)) return { take: [], short: quantityText(ZERO) }
  const free = line.free.filter((part) => new Dec(part.quantity).gt(0))
  const here = quantityText(sumOf(free))
  const leftOut = (why: LeftOutWhy): WorkLineChoice => ({ leftOut: why, here })
  /** Why there is not enough: what stands in the way of it, else it is simply not here. */
  const lacking = (): WorkLineChoice =>
    new Dec(line.onHold).gt(0) ? leftOut('ON_HOLD') : new Dec(line.inRolls).gt(0) ? leftOut('IN_ROLLS') : new Dec(line.forOthers).gt(0) ? leftOut('FOR_OTHERS') : new Dec(line.outOfShade).gt(0) ? leftOut('SHADES') : leftOut(free.length === 0 ? 'NONE_HERE' : 'SHORT')
  if (free.length === 0) return lacking()

  // Somebody chose already: what is reserved for this work, when it is enough.
  const mine = free.filter((part) => part.mine)
  if (mine.length > 0 && sumOf(mine).gte(needs)) return takeOf(mine, needs, line.byHide)

  const lots = groupsOf(free, (part) => part.lotId)
  const pool = (): readonly FreePart[] | null => {
    if (lots.size === 1) return free
    const theirs = [...lots.values()].filter((parts) => parts.some((part) => part.theirs))
    if (theirs.length === 1 && sumOf(theirs[0]!).gte(needs)) return theirs[0]!
    const going = line.atWork.lots.length === 1 ? lots.get(line.atWork.lots[0]!) : undefined
    if (going && sumOf(going).gte(needs)) return going
    return rules.oldestFirst ? free : null
  }
  const from = pool()
  if (from === null) return leftOut('SEVERAL_LOTS')
  if (sumOf(from).lt(needs) && !rules.partly) return lacking()

  if (line.byHide && from.some((part) => typeof part.shade === 'string')) {
    const shades = groupsOf(from, (part) => part.shade ?? null)
    const allowed = [...shades].filter(([shade]) => line.atWork.shades.length === 0 || (shade !== null && line.atWork.shades.includes(shade)))
    const whole = allowed.find(([, parts]) => sumOf(parts).gte(needs)) ?? (rules.partly ? [...allowed].sort((a, b) => sumOf(b[1]).comparedTo(sumOf(a[1])))[0] : undefined)
    return whole ? takeOf(whole[1], needs, true) : leftOut('SHADES')
  }
  return takeOf(from, needs, line.byHide)
}

function takeOf(parts: readonly FreePart[], needs: Decimal, byHide: boolean): WorkLineChoice {
  const take: TakenPart[] = []
  let left = needs
  for (const part of [...parts].sort((a, b) => Number(b.mine ?? false) - Number(a.mine ?? false))) {
    if (!left.gt(0)) break
    // A hide goes whole: what is left of it after cutting comes back as a piece of its own.
    const quantity = byHide ? new Dec(part.quantity) : Dec.min(left, part.quantity)
    take.push({ lotId: part.lotId, hideId: part.hideId, quantity: quantityText(quantity) })
    left = left.minus(quantity)
  }
  return { take, short: quantityText(left.gt(0) ? left : ZERO) }
}

/** A number this many times the plan is asked once more: a comma that slipped would empty the stock. */
const MUCH_MORE = 2
export const muchMore = (said: string, planned: string): boolean => new Dec(said).gt(new Dec(planned).times(MUCH_MORE))

/**
 * What one basket used of a material by the plan: its share of its size's row, never more than the work still needs (what was given before is
 * not asked again).
 */
export function basketShare(planned: string, cellPieces: number, basketPieces: number, stillNeeds: string): string {
  if (cellPieces <= 0) return quantityText(ZERO)
  const share = new Dec(planned).times(Math.min(basketPieces, cellPieces)).dividedBy(cellPieces).toDecimalPlaces(4)
  const most = new Dec(stillNeeds)
  return quantityText(most.lte(0) ? ZERO : Dec.min(share, most))
}
