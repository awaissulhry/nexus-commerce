/**
 * What Publish says about ONE resolved cell of ONE row — one rule, for Publish (`studio-publication-plan.ts`) and for the
 * readiness dot (`studio-sheet-verdict.ts`). The dot was harder than Publish because it judged the same cells by a rule of
 * its own; both call this now, so they cannot drift apart (`readiness-dot.vitest.test.ts`). Pure: no database.
 *
 * The severity of each problem is `publishVerdict` (value-verdict.ts); this file adds WHICH rows are judged for a field:
 *  - a live Amazon, eBay or Etsy listing's price and stock are not part of a content send;
 *  - eBay takes one value per listing for an item specific that is not an axis: only the row it comes from is judged;
 *  - eBay takes Condition, policies, location, package… once, from the main row: only it is judged;
 *  - an axis of the family (Size, Colour) has no single value on the family's row, and the sheet locks it there: it is asked on
 *    each variation, never on that row;
 *  - a live eBay listing whose Condition is empty in Nexus sends none, so eBay keeps its own: a warning.
 */
import { withFieldName } from '@nexus/shared/off-list-message'
import { canonicalVariantAxis } from './variant-attribute-keys.js'
import { cellFindings, publishVerdict, type FindingRule, type ValueFinding } from './value-verdict.js'
import { ebayListingLevelValues, isEbayItemLevel, isEbayListingLevel, type ListingLevelField } from './ebay-listing-level.js'

/** E1 — what the review says for a live eBay listing whose Condition is empty in Nexus. */
export const EBAY_CONDITION_KEPT = 'Condition is empty in Nexus; eBay keeps the listing\'s current condition.'

export interface JudgedCell { label?: string; value: unknown; errors: string[]; findings?: ValueFinding[]; sourceOwner?: { label: string } | null }
export interface CellProblem { rule: FindingRule; severity: 'error' | 'warning'; message: string }
/** Why Publish does not judge a cell on this row: its value is not sent from here, or not with the content. */
export type NotJudged = 'otherRow' | 'notContent'

export interface CellJudgeInput {
  channel: string
  familyId: string
  /** The rows the listing sends (the main row and its included variations). */
  rows: ReadonlyArray<{ productId: string; sku: string; isParent: boolean }>
  /** eBay: the category's fields, and the listing's variation axes (null = a single listing: every row judges its own). */
  fields: readonly ListingLevelField[]
  axes: Set<string> | null
  /** The family's own variation axes, as the product stores them. */
  familyAxes?: readonly unknown[]
  valueOf: (productId: string, field: string) => unknown
  /** The row is on the channel already. */
  live: (productId: string) => boolean
}

/** The one judge: a cell's problems for Publish, or why this row's cell is not judged. */
export function publishCellJudge(input: CellJudgeInput): (productId: string, field: string, cell: JudgedCell) => CellProblem[] | NotJudged {
  const { channel, familyId, axes } = input
  const listingLevel = new Set(axes ? input.fields.filter(field => isEbayListingLevel(field, axes)).map(field => field.key) : [])
  const supplier = new Map((axes ? ebayListingLevelValues({ rows: [...input.rows], fields: [...input.fields], axes, valueOf: (row, field) => input.valueOf(row.productId, field.key) }) : [])
    .map(level => [level.field.key, level.supplier.productId]))
  const itemLevel = new Set(axes ? input.fields.filter(field => isEbayItemLevel(field.store)).map(field => field.key) : [])
  const familyAxes = new Set(input.rows.length > 1 ? (input.familyAxes ?? []).map(axis => canonicalVariantAxis(String(axis))) : [])
  const blank = (value: unknown) => value == null || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && !value.length)
  return (productId, field, cell) => {
    const live = input.live(productId)
    if (live && ['AMAZON', 'EBAY', 'ETSY'].includes(channel) && ['Pricing', 'Inventory'].includes(cell.sourceOwner?.label ?? '')) return 'notContent'
    // A variation's own value of a listing-level field is not sent: only the row eBay's value comes from is judged.
    if (listingLevel.has(field) && productId !== (supplier.get(field) ?? familyId)) return 'otherRow'
    if (itemLevel.has(field) && productId !== familyId) return 'otherRow'
    if (productId === familyId && blank(cell.value) && [field, cell.label].some(name => !!name && familyAxes.has(canonicalVariantAxis(name)))) return 'otherRow'
    // E1 (Owner decision 7, 2026-10-04) — a live eBay listing whose Condition is empty in Nexus sends none, so eBay keeps
    // its own: a warning, not a block. A new listing still needs one (its "required" blocks below).
    if (live && channel === 'EBAY' && field === 'conditionId' && (cell.value == null || (typeof cell.value === 'string' && !cell.value.trim())))
      return [{ rule: 'required', severity: 'warning', message: EBAY_CONDITION_KEPT }]
    // P1 — block only what the channel itself would reject (`value-verdict.ts`); every other problem warns.
    return cellFindings(cell).map(found => ({ rule: found.rule, severity: publishVerdict(channel, found) === 'block' ? 'error' as const : 'warning' as const,
      message: withFieldName(cell.label ?? field, found.message) }))
  }
}
