/**
 * The bulk sheet's words and small rules, pure (no React), so they are tested in Node. Every number comes from the server
 * (`totals`, `page`, `sends`); a failed read never shows a zero (plan §3.1, board Grid-states).
 */
import type { AbsentControl } from '@/design-system/grid/sheet/SheetToolbar'
import type { CatalogueSends } from './catalogueBulkPost'

/** The catalog status in words (board: "Active"); the value saved stays the server's. */
export const STATUS_WORDS: Record<string, string> = { ACTIVE: 'Active', DRAFT: 'Draft', INACTIVE: 'Inactive' }

/** What the Shared product scope is called on screen (the studio's word, P1 §10.7). */
export const SHARED_SCOPE_LABEL = 'Shared product'

const n = (value: number) => value.toLocaleString('en')
const plural = (value: number, one: string, many: string) => `${n(value)} ${value === 1 ? one : many}`

export interface SubtitleInput {
  loading: boolean
  failed: boolean
  /** The read's `totals` (every page of the current filters); `null` when the read had none. */
  totals: { families: number; variants: number } | null
}

/** The PageHeader subtitle: "340 products · 2,104 variants · Shared product", "Loading…", never a zero on a failed read. */
export function subtitleWords({ loading, failed, totals }: SubtitleInput): string {
  if (failed) return `${SHARED_SCOPE_LABEL} · the counts could not be read`
  if (loading || !totals) return 'Loading…'
  return `${plural(totals.families, 'product', 'products')} · ${plural(totals.variants, 'variant', 'variants')} · ${SHARED_SCOPE_LABEL}`
}

/** How long the send note stays: the 30 s hold before a queued channel send leaves (`follower-price.ts`), when ⌘Z still stops it. */
export const SEND_NOTE_MS = 30_000

/** The footer's send note after a save that queued channel sends; `null` when it queued none (nothing to stop). */
export function sendNoteWords(sends: CatalogueSends): string | null {
  if (sends.queued <= 0) return null
  const listings = sends.listings > 0 ? sends.listings : sends.queued
  return `Saved. Sends to ${plural(listings, 'listing', 'listings')} in about 30 seconds — ⌘Z stops it.`
}

/** The columns the read left out because this person may not see them (`meta.withheldColumns`): said once, never drawn blank. */
export function withheldWords(withheld: ReadonlyArray<{ label: string }>): string | null {
  if (!withheld.length) return null
  const names = withheld.map((column) => column.label)
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `${list} ${names.length === 1 ? 'is' : 'are'} not shown: your role may not see ${names.length === 1 ? 'it' : 'them'}.`
}

/** The toolbar's controls this page does not offer, each with its reason (`SheetToolbar.absent`, plan §3.7). */
export const CATALOGUE_ABSENT: readonly AbsentControl[] = [
  { control: 'import', reason: 'Import a file on Catalog transfer' },
]

/** Why the family verbs are not here (add variations, classification, delete): they are the studio's. */
export const FAMILY_VERBS_ELSEWHERE = 'Open the product in the studio'

/** A cell that follows a formula: formulas are kept in the product's studio. */
export const FORMULA_HELD = 'This cell follows a formula. Open the product in the studio to change it.'

/** The pager's page count for a read: at least 1, so "page 1 of 1" holds on an empty result. */
export function pageCountOf(families: number, limit: number): number {
  return Math.max(1, Math.ceil(Math.max(0, families) / Math.max(1, limit)))
}

/**
 * What the empty sheet says (board Grid-states): the page's own search or filters matched nothing ("No products match
 * these filters" · Clear filters), or there is nothing at all ("No products yet" · the Products list and Import a file).
 * When rows were read but the sheet's own row filter hides them all, the studio's words stay (`sheetEmptyState`).
 */
export type CatalogueEmpty =
  | { kind: 'filtered'; title: string; message: string; action: string }
  | { kind: 'nothing'; title: string; message: string }

export function catalogueEmptyWords(filtersOn: boolean): CatalogueEmpty {
  return filtersOn
    ? { kind: 'filtered', title: 'No products match these filters', message: 'Try a different search or clear the filters to show all products.', action: 'Clear filters' }
    : { kind: 'nothing', title: 'No products yet', message: 'Add products in the Products list, or import a file.' }
}
