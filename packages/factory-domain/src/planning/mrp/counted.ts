/**
 * WHAT IS COUNTED FOR THE ORDERS: which materials an order can be "short" of. Leather, fabric, protectors and what we make ourselves always are;
 * so is every part that is certified (safety: a garment without it is no garment), and every label, however it is kept (the law asks for it). The
 * small things of a garment (zips, buttons, boxes) are when they are kept by the piece, by the box too: one is missing or it is there. By the
 * metre or by weight nobody books what a garment took, so a number would only be a guess, and sewing thread never is counted. Such a thing is on
 * every list of the garment as before; it only holds up no order, asks for no purchase and is short of nothing, and the pages say that it is not
 * counted.
 *
 * A number that somebody wrote on it ("we want 20 always", a safety stock) says that they do count it: then it counts like all others. Pure.
 */
export const SMALL_THINGS = ['THREAD', 'TRIM', 'HARDWARE', 'PACKAGING'] as const
const SMALL: ReadonlySet<string> = new Set(SMALL_THINGS)
export const BY_THE_PIECE = ['PCS', 'PAIR', 'SET', 'BOX'] as const
const PIECES: ReadonlySet<string> = new Set(BY_THE_PIECE)

export interface CountedItem {
  readonly id: string
  readonly kind: string
  readonly baseUom: string
  readonly sourcing: string
  /** A certified part (Item.isPpeComponent). */
  readonly isPpeComponent: boolean
}

/** A rule of the material at the site; `safetyStock` null: none. */
export interface CountedRule {
  readonly itemId: string
  readonly method: string
  readonly safetyStock: { toString(): string } | null
}

/** Somebody wrote a number on it: they count it. */
const wished = (rule: CountedRule): boolean => rule.method !== 'ORDERS' || Number(rule.safetyStock ?? 0) > 0

export const countedForOrders = (item: Omit<CountedItem, 'id'>, isWished: boolean): boolean =>
  isWished || item.isPpeComponent || item.sourcing !== 'BUY' || !SMALL.has(item.kind) || (item.kind !== 'THREAD' && PIECES.has(item.baseUom))

/** The materials among these that are not counted for the orders of a site, by its rules. */
export function uncountedOf(items: readonly CountedItem[], rules: readonly CountedRule[]): Set<string> {
  const written = new Set(rules.filter(wished).map((rule) => rule.itemId))
  return new Set(items.filter((item) => !countedForOrders(item, written.has(item.id))).map((item) => item.id))
}
