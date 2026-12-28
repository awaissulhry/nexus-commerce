/**
 * Which rows of a family are IN one listing (channel + market + account + alias) — one rule, for Publish
 * (`studio-publication-plan.ts`) and for the readiness dot (`studio-sheet-verdict.ts`). They read the same facts with
 * this one function, so the dot never counts a row that Publish leaves out. Pure: no database.
 */
import { assertPushAllowed, type PushLockListing } from '@nexus/shared/push-lock'
import { ENDED_FIRST } from '@nexus/shared/publish-actions'
import type { ListingDeletion } from '@nexus/shared/listing-actions'
import type { ListingStanding } from '@nexus/shared/listing-readiness'
import { newListingChoices, newListingHolds, type ChoiceListing, type ChoiceProduct, type NewListingRowChoice, type NewRowFacts } from '../listings/new-listing-choices.js'

/** eBay, Shopify and Etsy change a whole listing in one send; Amazon sends each row (seller SKU) on its own. */
export const WHOLE_LISTING_CHANNELS = ['EBAY', 'SHOPIFY', 'ETSY']

/**
 * PURE. The rows this Publish sends NOTHING for on this destination — they are not judged for content (Owner 2026-10-19:
 * "if I'm deleting a product on the market, it doesn't let me publish because a field is empty"): the rows New listings
 * holds (`newListingHolds`: a family left out by its Not listed main row, a deleted row left Not listed, an unlinked
 * row) and the rows the mixed-plan Publish holds (`heldProductIds`: a row being deleted or ended, `heldOnDestination`).
 * Amazon sends each row on its own, so each held row is left out. eBay, Shopify and Etsy send a whole listing: a held row
 * of it still goes out with the rest (a variation removed by a Full update is part of that send), so there only a listing
 * held whole sends nothing. Only included products count.
 */
export function unsentRows(facts: NewRowFacts, heldProductIds: Iterable<string> = []): Set<string> {
  const included = new Set(facts.products.map(product => product.id))
  const held = new Set([...newListingHolds(facts).keys(), ...heldProductIds].filter(id => included.has(id)))
  return WHOLE_LISTING_CHANNELS.includes(facts.channel) && held.size < included.size ? new Set() : held
}

/**
 * D10 — the one rule for a row already on the channel: null = its content is sent (paused, offer closed and stock-sync
 * held included); else the reason it is skipped. Ended (the listing's status, `endedAt`, or the ENDED intent) says
 * "relist it first"; a discontinued or released identity keeps the push lock's sentence. A row not on the channel is
 * not judged here (its create keeps the publish lock).
 */
export function existingRowRule(listing: (PushLockListing & { externalListingId?: string | null }) | null | undefined): string | null {
  if (!listing?.externalListingId) return null
  if (listing.endedAt || String(listing.listingStatus ?? '').trim().toUpperCase() === 'ENDED' || listing.presenceIntent === 'ENDED') return ENDED_FIRST
  if (listing.presenceIntent === 'DISCONTINUED' || listing.presenceIntent === 'RELEASED') return assertPushAllowed({ presenceIntent: listing.presenceIntent })?.sentence ?? null
  return null
}

export interface PublicationMembersInput {
  channel: string
  /** '' = the primary listing. */
  aliasKey: string
  familyId: string
  /** The family: its main row and its variations. */
  products: readonly ChoiceProduct[]
  /** The family's rows on this destination only. */
  listings: readonly ChoiceListing[]
  /** Variation rows left out of this listing, by listing id. */
  excludedIds: ReadonlySet<string>
  /** Rows Nexus deleted and not listed again, by listing id. */
  deletions: ReadonlyMap<string, ListingDeletion>
  shopifyActive?: boolean
}

export interface PublicationMembers {
  /**
   * An eBay family never started here (its main listing, no variant has a row at this destination and nothing of it is
   * live): Publish includes all its variants and starts their rows itself.
   */
  unstarted: boolean
  /** What Publish does with each row not on the channel (`newListingChoices`). */
  choices: Map<string, NewListingRowChoice>
  /**
   * The rows of the listing: the main row; a VARIANT only with its own row here that is not left out; a variation set
   * Not listed is left out, as an excluded one.
   */
  selected: Set<string>
  /** Variations left out by their own Status Not listed. */
  notListedCount: number
}

export function publicationMembers(input: PublicationMembersInput): PublicationMembers {
  const { channel, aliasKey, familyId, products, listings, excludedIds, deletions } = input
  const unstarted = channel === 'EBAY' && !aliasKey && products.length > 1
    && !listings.some(l => l.externalListingId) && !listings.some(l => l.productId !== familyId)
  const choices = newListingChoices({ channel, aliasKey, familyId, products: products.map(p => ({ id: p.id, parentId: p.parentId })),
    listings, excludedListingIds: excludedIds, deletions, ...(input.shopifyActive === undefined ? {} : { shopifyActive: input.shopifyActive }) })
  const notListedVariation = (productId: string) => productId !== familyId && choices.get(productId)?.own === 'not_listed'
  const selected = new Set(products.filter(p => {
    const rows = listings.filter(l => l.productId === p.id)
    return (p.id === familyId || rows.length > 0 || unstarted) && !rows.some(l => excludedIds.has(l.id)) && !notListedVariation(p.id)
  }).map(p => p.id))
  return { unstarted, choices, selected, notListedCount: products.filter(p => notListedVariation(p.id)).length }
}

/** Publish's own sentences about a family that cannot be sent as it stands: who is in it, never a value. */
export function familyMemberIssues(input: { isFamily: boolean; familyId: string; members: Pick<PublicationMembers, 'selected' | 'notListedCount'> }): string[] {
  const { selected, notListedCount } = input.members
  const out: string[] = []
  if (!selected.size) out.push('Every product is excluded from this destination. Include a product in Information first.')
  if (!selected.has(input.familyId)) out.push('The parent listing is excluded. Include it before publishing this family.')
  if (input.isFamily && selected.size < 2) out.push(notListedCount
    ? 'Every variation of this family is Not listed here, so there is nothing to create. Set a variation Active or Inactive.'
    : 'No variant is ticked for this place. Tick them on Variants, then check again.')
  return out
}

/** How one row of a family stands on one destination, for its readiness: only a `listed` row can block a dot. */
export interface RowStanding { standing: ListingStanding; reason: string | null }

/** The words of a variant that is not in a listing its family has here. */
export const LEFT_OUT_REASON = 'This variant is not in this listing.'

/**
 * PURE. Where each row stands on ONE destination, by the rules Publish sends with:
 *  - `notListed`  nothing of the family is listed here (no row at all), or Publish sends nothing for this row (a Status
 *                 Not listed, a listing Nexus deleted);
 *  - `ended`      the listing is ended (or its identity is retired): Publish skips it until it is listed again;
 *  - `leftOut`    the family is listed here and this variant is not part of it;
 *  - `listed`     everything else, a started draft included: Publish judges this row, and so does the dot.
 */
export function listingStandings(input: PublicationMembersInput & {
  /** A row not on the channel whose Amazon offer is closed here: Publish does not send it. */
  closedOffer?: (productId: string) => boolean
  rowOf: (productId: string) => (PushLockListing & { externalListingId?: string | null }) | null | undefined
}): { rows: Map<string, RowStanding>; members: PublicationMembers; included: Set<string>; unsent: Set<string>; started: boolean } {
  const { channel, familyId, products, listings } = input
  const members = publicationMembers(input)
  const rows = new Map<string, RowStanding>()
  const started = listings.length > 0
  if (!started) {
    for (const p of products) rows.set(p.id, { standing: 'notListed', reason: null })
    return { rows, members, included: new Set(products.map(p => p.id)), unsent: new Set(), started }
  }
  const skips = new Map<string, string>()
  for (const id of members.selected) {
    const rule = existingRowRule(input.rowOf(id))
    if (rule) skips.set(id, rule)
    else if (!input.rowOf(id)?.externalListingId && input.closedOffer?.(id)) skips.set(id, 'Offer closed — not sent')
  }
  const whole = WHOLE_LISTING_CHANNELS.includes(channel) ? [...skips.values()][0] : undefined
  const included = new Set([...members.selected].filter(id => !whole && !skips.has(id)))
  const byProduct = new Map([...input.deletions].flatMap(([listingId, deletion]) => {
    const row = listings.find(l => l.id === listingId)
    return row ? [[row.productId, deletion] as const] : []
  }))
  const unsent = unsentRows({ channel, familyId, products: products.filter(p => included.has(p.id)), listings, choices: members.choices, deletions: byProduct })
  for (const p of products) {
    if (!members.selected.has(p.id)) rows.set(p.id, { standing: 'leftOut', reason: LEFT_OUT_REASON })
    else if (whole || skips.has(p.id)) rows.set(p.id, { standing: 'ended', reason: skips.get(p.id) ?? whole ?? null })
    else if (unsent.has(p.id)) rows.set(p.id, { standing: 'notListed', reason: null })
    else rows.set(p.id, { standing: 'listed', reason: null })
  }
  return { rows, members, included, unsent, started }
}
