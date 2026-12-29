/**
 * These authorable listing facts have a draft store independent of Amazon's update permission.
 * This is deliberately an allow-list of attribute drafts, not Product/Offer/listing identities
 * or the shared parent relationship. Observations and unknown fields keep their locks.
 * Column/row rules still apply, and publication uses the schema for the whole attribute root.
 * Item 12 (2026-10-05): the relationship type and parent SKU are no longer drafts — they are read-only system values
 * from the family (`sheet-columns.service.ts`), so a direct write is refused and nothing is stored.
 */
const DRAFT_FACTS = new Set(['brand', 'condition_type', 'externally_assigned_product_identifier',
  'externally_assigned_product_identifier__type'])

export function amazonImmutableDraftWarning(input: {
  channel?: string
  externalListingId?: string | null
  fieldKey?: string
  editableOnExisting?: boolean
  rootImmutable?: boolean
}): string | null {
  const key = input.fieldKey ?? ''
  if (input.channel !== 'AMAZON' || !input.externalListingId || (input.editableOnExisting !== false && !input.rootImmutable) || !DRAFT_FACTS.has(key)) return null
  return `${key.split('__')[0]} cannot be edited on an existing Amazon listing. You can save a draft here, but cannot publish this change.`
}

const plain = (value: unknown): string => (Array.isArray(value) ? value.length === 1 ? plain(value[0]) : value.map(plain).join('|')
  : value && typeof value === 'object' ? plain((value as { value?: unknown }).value) : String(value ?? '')).trim().toLowerCase()

/**
 * PURE. Does this listing hold a CHANGE of such a field, so that a person must know it cannot be published? Every live
 * Amazon listing warned "brand cannot be edited" although nobody had touched it, so its dot could never be Ready
 * (2026-12-24). The cell keeps its hint; the listing's readiness warns only for a value of its own that differs from the
 * product's. The identifier's type follows the identifier, so it never warns alone; "new" is the normal condition.
 */
export function amazonDraftChanged(input: { fieldKey?: string; ownValue: boolean; value: unknown; shared: readonly unknown[] }): boolean {
  if (!input.ownValue || input.fieldKey === 'externally_assigned_product_identifier__type') return false
  const own = plain(input.value)
  if (!own || (input.fieldKey === 'condition_type' && own === 'new_new')) return false
  return !input.shared.some((value) => plain(value) === own)
}
