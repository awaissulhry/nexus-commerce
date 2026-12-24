import type { StudioPublishIssue } from '@nexus/shared/studio-publication'
import { aspectCanonicalName } from '../ebay-theme-axes.js'
import { EBAY_ASPECT_VALUE_MAX, ebayAspectValues } from '../ebay-aspect-values.js'
import { ebayListingLevelValues, type ListingLevelField } from './ebay-listing-level.js'

/**
 * P1 (report 3 I-3.4/I-3.9) — the stored item specifics no column serves still ship: `buildEbayListingInput` starts from
 * the stored bag. The review blocks a value over eBay's 65 characters on the row eBay's one value comes from. (Column
 * values are judged per cell by the verdict.) A variation's own different value is not named: eBay takes one value per
 * listing, the sheet shows that value on every row, and the note blocked nothing (Owner, 2026-10-01: noise).
 */
export function ebayStoredSpecificIssues(input: {
  parentId: string
  rows: Array<{ productId: string; sku: string; isParent: boolean }>
  listings: Array<{ productId: string; platformAttributes?: unknown }>
  fields: ListingLevelField[]
  axes: Set<string>
}): StudioPublishIssue[] {
  const issues: StudioPublishIssue[] = []
  const covered = new Set(input.fields.flatMap(f => f.store?.kind === 'platformAttributes' && f.store.path?.[0] === 'itemSpecifics' && f.store.path[1] ? [aspectCanonicalName(f.store.path[1])] : []))
  const bagOf = (productId: string) => {
    const bag = input.listings.find(l => l.productId === productId)?.platformAttributes as { itemSpecifics?: Record<string, unknown> } | null | undefined
    return bag?.itemSpecifics && typeof bag.itemSpecifics === 'object' ? bag.itemSpecifics : {}
  }
  const names = new Map<string, string>()
  for (const row of input.rows) for (const name of Object.keys(bagOf(row.productId))) {
    const key = aspectCanonicalName(name)
    if (key && key !== 'condizione' && !covered.has(key) && !names.has(key)) names.set(key, name)
  }
  const fields: ListingLevelField[] = [...names].map(([key, name]) => ({ key, label: name, store: { kind: 'platformAttributes', path: ['itemSpecifics', name] } }))
  const levels = ebayListingLevelValues({ rows: input.rows, fields, axes: input.axes,
    valueOf: (row, field) => Object.entries(bagOf(row.productId)).find(([stored]) => aspectCanonicalName(stored) === field.key)?.[1] })
  for (const level of levels) {
    const field = `itemSpecifics.${level.field.label}`
    const long = ebayAspectValues(level.value).find(value => value.length > EBAY_ASPECT_VALUE_MAX)
    if (long) issues.push({ productId: level.supplier.productId, sku: level.supplier.sku, field, severity: 'error',
      message: `${level.field.label}: eBay takes at most ${EBAY_ASPECT_VALUE_MAX} characters per value; ${JSON.stringify(long.slice(0, 40) + '…')} has ${long.length}.` })
  }
  return issues
}
