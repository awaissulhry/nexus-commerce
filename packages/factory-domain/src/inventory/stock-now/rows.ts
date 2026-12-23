/**
 * THE ROWS OF THE STOCK as a person looks for them: where first. Three kinds of material and the finished pieces; what waits for a test or a
 * decision stands in a row of its own ("on hold"), never inside a number somebody could give out. Pure.
 */

export const STOCK_GROUPS = ['TRIMS', 'LEATHER', 'FABRIC', 'FINISHED'] as const
export type StockGroup = (typeof STOCK_GROUPS)[number]

const GROUP_OF: Readonly<Record<string, StockGroup>> = Object.freeze({ LEATHER: 'LEATHER', TEXTILE: 'FABRIC', LINING: 'FABRIC', MEMBRANE: 'FABRIC', PADDING: 'FABRIC', FINISHED: 'FINISHED' })
export const stockGroupOf = (kind: string): StockGroup => GROUP_OF[kind] ?? 'TRIMS'

/** Places outside the house: at a workshop, at a customer, on a lorry between two plants. What lies there is ours, but nobody can take it from a shelf. */
export const AWAY_PLACES: readonly string[] = Object.freeze(['SUBCONTRACTOR', 'CUSTOMER', 'TRANSIT'])
export const isAway = (placeKind: string): boolean => AWAY_PLACES.includes(placeKind)

export const STOCK_SHOWS = ['all', 'missing', 'hold', 'leather', 'fabric', 'trims', 'finished'] as const
export type StockShow = (typeof STOCK_SHOWS)[number]

/** Why stock is on hold, the first that is true: its test is not good or not here, somebody put it aside, it lies on the hold shelf. */
export const HOLD_WHYS = ['TEST_FAILED', 'TEST_WAITS', 'REJECTED', 'HOLD', 'NOT_GOOD', 'CHECK'] as const
export type HoldWhy = (typeof HOLD_WHYS)[number]
/** On hold and still expected to be good: only its test or its check is missing. What is bad, or was put aside, helps no order. */
export const onlyWaits = (why: HoldWhy | null): boolean => why === 'TEST_WAITS' || why === 'CHECK'

export interface LotState {
  readonly qualityStatus: string
  readonly requiresCrViTest: boolean
  readonly crViStatus: string
  /** Somebody wrote what is wrong with it. */
  readonly noted: boolean
}
export function holdWhyOf(lot: LotState | null, held: { readonly byHold: boolean; readonly atHoldPlace: boolean }): HoldWhy | null {
  if (lot === null) return held.atHoldPlace ? 'NOT_GOOD' : null
  if (lot.requiresCrViTest && lot.crViStatus === 'FAIL') return 'TEST_FAILED'
  if (lot.qualityStatus === 'REJECTED') return 'REJECTED'
  if (held.byHold) return 'HOLD'
  if (lot.qualityStatus !== 'RELEASED' && lot.noted) return 'NOT_GOOD'
  // Somebody stopped it and wrote no word: it does not wait for a test, it was decided.
  if (lot.qualityStatus === 'BLOCKED') return 'HOLD'
  // A released lot whose test is not here is no stock either (planning/usable says the same).
  if (lot.requiresCrViTest && lot.crViStatus !== 'PASS') return 'TEST_WAITS'
  return lot.qualityStatus === 'RELEASED' ? null : 'CHECK'
}
