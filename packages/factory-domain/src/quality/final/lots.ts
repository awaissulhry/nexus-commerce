import type { ScanRefusal } from '../../production/scans/rules'

/** A basket that an inspection of a lot looks at, as it is kept when the inspection is opened: with the garments it held then, and when that was. */
export interface LotBasket {
  readonly bundleId: string
  readonly garments: number
  readonly at: string
}

/** The baskets a stored inspection names (Inspection.lotBaskets); none: opened before they were kept (the column is null), or no basket was there. */
export const lotBasketsOf = (value: unknown): readonly LotBasket[] =>
  Array.isArray(value) ? value.filter((entry): entry is LotBasket => entry !== null && typeof entry === 'object' && typeof (entry as LotBasket).bundleId === 'string' && typeof (entry as LotBasket).garments === 'number' && typeof (entry as LotBasket).at === 'string') : []

type AtQuality = { readonly bundleId: string; readonly garments: number }

/** A basket as a look at it is judged. `from`: the baskets its garments were in before they were split off, the nearest first, each with when that was. */
export interface LookedBasket {
  readonly bundleId: string
  readonly from?: readonly { readonly bundleId: string; readonly at: Date }[] | undefined
}

/** The entry of a lot that speaks of this basket: its own, or the one of the basket it was split off after somebody looked at that. */
export function entryOf(lot: readonly LotBasket[], basket: LookedBasket): LotBasket | undefined {
  const own = lot.find((entry) => entry.bundleId === basket.bundleId)
  if (own) return own
  for (const before of basket.from ?? []) {
    const entry = lot.find((one) => one.bundleId === before.bundleId && before.at.getTime() > Date.parse(one.at))
    if (entry) return entry
  }
  return undefined
}

/**
 * Whether somebody looked at the garment that has this number. A number keeps the basket it was given in, and garments that were split off from that
 * basket later took some of its numbers along: nobody wrote which. YES: every basket its garment can lie in now was looked at. SOME: one of them was,
 * or the number knows no basket: a person reads it on the garment. NO: none was, and the garment is not released.
 */
export function numberLookedAt(number: { readonly bundleId: string | null; readonly at: Date }, baskets: readonly LookedBasket[], looked: ReadonlySet<string>): 'YES' | 'SOME' | 'NO' {
  if (number.bundleId === null) return 'SOME'
  const holds = baskets.filter((basket) => basket.bundleId === number.bundleId || (basket.from ?? []).some((before) => before.bundleId === number.bundleId && before.at.getTime() >= number.at.getTime()))
  const seen = holds.filter((basket) => looked.has(basket.bundleId)).length
  return seen === 0 ? 'NO' : seen === holds.length ? 'YES' : 'SOME'
}

export type LotChoice<Basket> = { readonly ok: true; readonly baskets: readonly Basket[] } | { readonly ok: false; readonly why: 'NOT_HERE' | 'TAKEN' | 'MORE_THAN_LOT' | 'LESS_THAN_LOT' | 'NAME_THEM' }

/**
 * Which baskets a lot is, when the inspection is opened: every inspection of a lot names them. `here` are the ones an inspection can look at now: they
 * wait at the quality step, or went past it with no inspection. The inspector names them (`named`), and then they are the lot, no more and no less.
 * Nobody named any: they are all of them; a smaller lot is asked which ones. (A larger one is asked for its reason: garments made and not scanned as
 * finished. They stand in no basket that is here, so nothing of them is released.) `taken`: the baskets that another open inspection looks at: two people
 * never look at the same garments for two releases.
 */
export function basketsOfLot<Basket extends AtQuality>(input: { readonly lotSize: number; readonly here: readonly Basket[]; readonly named?: readonly string[] | undefined; readonly taken?: ReadonlySet<string> | undefined }): LotChoice<Basket> {
  const free = input.here.filter((basket) => !input.taken?.has(basket.bundleId))
  const garments = (baskets: readonly Basket[]) => baskets.reduce((sum, basket) => sum + basket.garments, 0)
  if (input.named === undefined) {
    if (free.length === 0 && input.here.length > 0) return { ok: false, why: 'TAKEN' }
    return garments(free) <= input.lotSize ? { ok: true, baskets: free } : { ok: false, why: 'NAME_THEM' }
  }
  if (input.named.some((id) => input.taken?.has(id))) return { ok: false, why: 'TAKEN' }
  const chosen = free.filter((basket) => input.named!.includes(basket.bundleId))
  if (chosen.length !== new Set(input.named).size) return { ok: false, why: 'NOT_HERE' }
  const sum = garments(chosen)
  return sum === input.lotSize ? { ok: true, baskets: chosen } : { ok: false, why: sum > input.lotSize ? 'MORE_THAN_LOT' : 'LESS_THAN_LOT' }
}

/**
 * Is this basket, as it stands now, one that the inspection looked at? It names it, with as many garments or more, and the basket did not go back to be
 * mended since (`since`): what came later into it, or was changed in it, nobody saw.
 */
export function lookedAt(lot: readonly LotBasket[], basket: AtQuality & LookedBasket & { readonly since: Date | null }): boolean {
  const entry = entryOf(lot, basket)
  return entry !== undefined && basket.garments <= entry.garments && (basket.since === null || Date.parse(entry.at) > basket.since.getTime())
}

/**
 * The garments of these baskets that somebody looked at, each garment once, whatever number of inspections named it: of each basket as many as it holds
 * now, and never more than it held when it was looked at. No release of their colour and size goes above this number.
 */
export function garmentsLookedAt(baskets: readonly (AtQuality & LookedBasket)[], lots: readonly (readonly LotBasket[])[]): number {
  return baskets.reduce((sum, basket) => sum + Math.min(basket.garments, Math.max(0, ...lots.map((lot) => entryOf(lot, basket)?.garments ?? 0))), 0)
}

/**
 * What became of the baskets of one colour and size that a passed inspection looked at (the oldest first): RELEASED; AGAIN, their release was taken back, so
 * somebody looks at them again; RELEASE, still to come. A release names no basket, only how many: the number is taken off the baskets that came first.
 */
export function afterPass(baskets: readonly AtQuality[], sums: { readonly released: number; readonly takenBack: number }): Map<string, 'RELEASED' | 'AGAIN' | 'RELEASE'> {
  let gone = sums.released - sums.takenBack
  let back = sums.takenBack
  return new Map(
    baskets.map((basket) => {
      if (gone >= basket.garments) {
        gone -= basket.garments
        return [basket.bundleId, 'RELEASED'] as const
      }
      gone = 0
      if (back <= 0) return [basket.bundleId, 'RELEASE'] as const
      back -= basket.garments
      return [basket.bundleId, 'AGAIN'] as const
    }),
  )
}

/** The name an inspection gives the Done that it writes for one of its baskets: its own id, and the basket's last letters. */
export const reportOfInspection = (inspectionId: string, bundleId: string): string => `${inspectionId}.${bundleId.slice(-12)}`

/** The inspection that wrote this report of the basket, by its name; null: a person did. */
export function inspectionOfReport(clientScanId: string, bundleId: string): string | null {
  const id = clientScanId.slice(0, -13)
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) && clientScanId === reportOfInspection(id, bundleId) ? id : null
}

const refused = (code: ScanRefusal['code'], message: string, fix: string): ScanRefusal => ({ code, message, fix, final: false })

/** Done at the quality step of a product with a final inspection, before that inspection passed. */
export const waitsForInspectionRefusal = (basket: string): ScanRefusal => refused('WAITS_INSPECTION', `Basket ${basket} waits for the final inspection of its order.`, 'Open Final inspection: when it passes, the basket goes on by itself.')

/** A plain Done at the quality step of a basket that came back there: its old check speaks of the garments as they were. */
export const signAgainRefusal = (basket: string): ScanRefusal => refused('SIGN_AGAIN', `Basket ${basket} came back to Quality: it is checked and signed again.`, 'Who checks opens its page, ticks the points and signs.')

/** Packing a basket whose quality step nobody did, however its product is checked. */
export const notCheckedRefusal = (basket: string): ScanRefusal => refused('NOT_CHECKED', `Basket ${basket} is not checked yet.`, 'Take it to Quality first. It is packed after its check.')
