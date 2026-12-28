import { createHash } from 'node:crypto'
import type { StudioPublishIssue, StudioPublishScope } from '@nexus/shared/studio-publication'
import { assertPublishAllowed } from '@nexus/shared/push-lock'
import prisma from '../../db.js'
import { resolveConnection } from '../connection-resolver.service.js'
import { etsyShopLabel } from '../etsy/shop-label.js'
import { resolveWorkspaceDestination, WorkspaceScopeError } from './workspace-destination.js'
import { readExcludedListingIds } from './variation-excluded.js'
import { resolveBatch } from './mapping/resolve-batch.service.js'
import { marketLanguages } from './market-languages.js'
import { rowTextProblems } from './publish-review-gate.js'
import { closedMarketSet } from '../amazon-market-offer.service.js'
import { ebayStoredSpecificIssues } from './ebay-stored-specifics.js'
import { publishCellJudge } from './publish-cell-verdict.js'
import { existingRowRule, familyMemberIssues, publicationMembers, unsentRows, WHOLE_LISTING_CHANNELS } from './publication-members.js'
import { familyPublicationOrder } from './family-publication-order.js'
import { isEbayListingLevel, loadEbayListingAxes, type ListingLevelField } from './ebay-listing-level.js'
import { readListingDeletions } from '../listings/listing-deletions.js'
import { nativeListingValue } from '../shopify/native-listing-value.js'
import { ebayAspectKey } from '../channel-drift/ebay-content-compare.js'

// JSONB can return object keys in a different order from the preview request.
// Preserve semantic array order and JSON/toJSON values while hashing objects canonically.
export const publicationDigest = (value: unknown) => createHash('sha256').update(JSON.stringify(value, (_key, entry) =>
  entry && typeof entry === 'object' && !Array.isArray(entry)
    ? Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]])) : entry)).digest('hex')
// Which rows are in a listing and what Publish says about one cell live in two leaves the readiness dot reads too.
export { EBAY_CONDITION_KEPT } from './publish-cell-verdict.js'
export { existingRowRule, unsentRows } from './publication-members.js'
export { ebayStoredSpecificIssues } from './ebay-stored-specifics.js'
export const object = (value: unknown): Record<string, any> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {}

export function publicationScope(body: unknown): StudioPublishScope {
  const input = object(body)
  for (const key of ['channel', 'marketplace', 'accountId']) if (typeof input[key] !== 'string' || !input[key].trim() || input[key].length > 200)
    throw new WorkspaceScopeError(`Choose the publication ${key}.`, 400)
  if (input.listingId !== undefined && (typeof input.listingId !== 'string' || !input.listingId.trim() || input.listingId.length > 200))
    throw new WorkspaceScopeError('Choose a valid listing.', 400)
  return { channel: input.channel.toUpperCase(), marketplace: input.marketplace.toUpperCase(), accountId: input.accountId, ...(input.listingId ? { listingId: input.listingId } : {}) }
}

/**
 * Load the same resolver and account/alias stores as Information. No writes or provider sends. `heldProductIds`: the rows
 * the mixed-plan Publish holds here (`PreviewOptions.heldProductIds`); with the rows New listings holds they are `unsent`,
 * and not judged.
 */
export async function readPublicationFacts(productId: string, scope: StudioPublishScope, options: { heldProductIds?: readonly string[] } = {}) {
  const destination = await resolveWorkspaceDestination({ productId, ...scope })
  const account = await resolveConnection({ accountId: destination.accountId })
  const products = await prisma.product.findMany({ where: { deletedAt: null, OR: [{ id: destination.familyId }, { parentId: destination.familyId }] },
    include: { translations: true, images: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] } }, orderBy: { sku: 'asc' } })
  const parent = products.find(p => p.id === destination.familyId)
  if (!parent) throw new WorkspaceScopeError('The product family is unavailable.', 404)
  const listings = await prisma.channelListing.findMany({ where: { productId: { in: products.map(p => p.id) }, channel: scope.channel,
    marketplace: scope.marketplace, channelConnectionId: scope.accountId, aliasKey: destination.aliasKey ?? '' }, include: { translations: true, offers: true } })
  const excludedIds = await readExcludedListingIds(listings.map(l => l.id))
  // Delete and relist (simplify, Owner 2026-10-04) — the rows Nexus deleted and that are not listed again: rows not on the
  // channel, default Not listed (`readListingDeletions`; the sheet reads the same). Product id → its delete.
  const deletionsByListing = await readListingDeletions(listings.map(listing => ({ ...listing, channel: scope.channel, marketplace: scope.marketplace })))
  const deletions = new Map([...deletionsByListing].map(([listingId, deletion]) => [listings.find(l => l.id === listingId)!.productId, deletion]))
  // New listings (Owner 2026-10-04) — what Publish does with each row not on the channel (deleted ones included): its own
  // Status choice, the main row's, else today's default — Not listed for a deleted row (`newListingChoices`, the sheet
  // reads the same). A variation set Not listed is left out, as an excluded one; a main row set Not listed holds the
  // family (studio-publication.service.ts `newRowsOf`).
  // VTR step 0 — the one "included" rule Information, the dock and the dot use (`publicationMembers`): a VARIANT is in this
  // listing only with its own row here that is not excluded. A variant with no row is not sent. Audit P4 (2026-10-01): an
  // eBay family never started here (`unstarted`) publishes all its variants — "no included variants" was a dead end, and
  // the send starts their draft rows itself (`ensureDraftListings`, `family: false`). The review says why.
  const members = publicationMembers({ channel: scope.channel, aliasKey: destination.aliasKey ?? '', familyId: parent.id,
    products, listings, excludedIds, deletions: deletionsByListing,
    shopifyActive: scope.channel === 'SHOPIFY' && String(nativeListingValue(listings.find(l => l.productId === parent.id) ?? null, 'status', 'DRAFT') ?? '').toUpperCase() === 'ACTIVE' })
  const { unstarted, choices: createChoices } = members
  const selected = products.filter(p => members.selected.has(p.id)).sort(familyPublicationOrder(p => p.id === parent.id))
  // D10 (build shape v2, Owner 2026-10-04) — row rules, not one lock for the family. A row ON the channel receives its
  // content (Partial and Full update) while it is paused, its offer closed or its stock sync held: content never carries
  // stock or the offer. A row the channel ENDED is skipped (relist it first); a discontinued or released identity is
  // skipped with the lock's own sentence. eBay, Shopify and Etsy change a whole listing, so one skipped row skips the family.
  // A row NOT on the channel yet is created whole, with its stock and offer: the create keeps the old locks (a closed
  // Amazon offer is skipped; any other lock refuses the family).
  const onChannel = (productId: string) => !!listings.find(l => l.productId === productId)?.externalListingId
  const closed = scope.channel === 'AMAZON' ? await closedMarketSet(selected.map(p => p.id)) : new Set<string>()
  const rowSkips = new Map<string, string>()
  for (const p of selected) {
    const rule = existingRowRule(listings.find(l => l.productId === p.id))
    if (rule) rowSkips.set(p.id, rule)
    else if (!onChannel(p.id) && closed.has(`${p.id}|${scope.marketplace}`)) rowSkips.set(p.id, 'Offer closed — not sent')
  }
  const wholeListing = WHOLE_LISTING_CHANNELS.includes(scope.channel) ? [...rowSkips.values()][0] : undefined
  const skipped = selected.filter(p => wholeListing || rowSkips.has(p.id))
    .map(p => ({ productId: p.id, sku: p.sku, reason: rowSkips.get(p.id) ?? wholeListing! }))
  const included = selected.filter(p => !skipped.some(skip => skip.productId === p.id))
  // Owner 2026-10-19 — a row this Publish sends nothing for here stays in the review (it says why) but is never judged
  // for content: a deleted row left Not listed, or one being deleted, no longer blocks its family on an empty field.
  const unsent = unsentRows({ channel: scope.channel, familyId: parent.id, products: included, listings, choices: createChoices, deletions }, options.heldProductIds)
  const issues: StudioPublishIssue[] = []
  const error = (message: string) => issues.push({ message, severity: 'error' })
  for (const message of familyMemberIssues({ isFamily: parent.isParent || parent.isMaster, familyId: parent.id, members })) error(message)
  for (const skip of skipped) issues.push({ ...skip, message: skip.reason, severity: 'warning' })
  if (selected.length && !included.length) error(`Nothing of this family can be sent here: ${skipped[0].reason}`)
  if (unstarted) issues.push({ severity: 'warning', message: `No variant had an eBay row here yet, so all ${selected.length - 1} variants are included. Publishing starts their eBay rows.` })
  if (included.length > 200) error('This family exceeds the publication limit of 200 products.')
  // Audit P12 — say WHICH account and where (the studio footer says the same). An Etsy account by its shop's name: its
  // displayName is the login name, a code (`etsyShopLabel`).
  const accountName = scope.channel === 'ETSY' ? etsyShopLabel(account) : account.displayName?.trim() || 'this account'
  if (['disconnected', 'revoked', 'needs_reauth'].includes(account.authStatus)) error(`Reconnect ${accountName} in Settings → Channels before publishing.`)
  // Publish's lock for a CREATE: a paused still-draft may be sent (Publish is what makes it live); any other lock refuses.
  for (const listing of listings.filter(l => !l.externalListingId && included.some(p => p.id === l.productId))) {
    const refusal = assertPublishAllowed(listing)
    if (refusal) error(refusal.sentence)
  }
  const languages = await marketLanguages(scope.channel, scope.marketplace)
  // P1 (report 5 I-1/I-2/I-3) — eBay takes one value per listing for an item specific that is not an axis: its problems
  // are the supplying row's (the parent, else the first variation that holds one), named once; the axes are the ones
  // the publisher sends (the listing's variation projection).
  const ebayAxes = scope.channel === 'EBAY' && included.length > 1 && included.some(p => p.id === parent.id)
    ? await loadEbayListingAxes({ parentId: parent.id, market: scope.marketplace, accountId: scope.accountId, aliasKey: destination.aliasKey ?? '', familyAxes: parent.variationAxes })
    : null
  const familyRows = included.map(p => ({ productId: p.id, sku: p.sku, isParent: p.id === parent.id }))
  const resolved = []
  for (const locale of languages) {
    // `catalogues`: an Amazon family can mix product types, and each row is judged against its own (studio-publication-amazon.ts).
    const result = await resolveBatch({ channel: scope.channel, marketplace: scope.marketplace, channelConnectionId: scope.accountId,
      aliasKey: destination.aliasKey ?? '', productIds: included.map(p => p.id), locale, includeCatalogue: true, includeCatalogues: true })
    // One judge for Publish and for the dot (`publish-cell-verdict.ts`): which rows are judged for a field, and how hard.
    const judge = publishCellJudge({ channel: scope.channel, familyId: parent.id, rows: familyRows, axes: ebayAxes, familyAxes: Array.isArray(parent.variationAxes) ? parent.variationAxes : [],
      fields: ebayAxes ? ebayFields(result.catalogue?.fields) : [],
      valueOf: (productId, field) => result.products.find(p => p.productId === productId)?.cells[field]?.value,
      live: productId => listings.some(listing => listing.productId === productId && listing.externalListingId) })
    // Owner 2026-10-19 (option A) — an eBay item specific's problem names the change it blocks (`aspect:<key>`, the change
    // review's field): every live item specific is sent again with a changed one, so it blocks them all (`sendUnit`). A
    // variation axis stays its own column: a narrow revise never sends a variation's values.
    const issueField = scope.channel === 'EBAY' ? ebayAspectIssueFields(ebayFields(result.catalogue?.fields), ebayAxes) : new Map<string, string>()
    for (const row of result.products) for (const [field, cell] of Object.entries(row.cells)) {
      if (unsent.has(row.productId)) continue
      const found = judge(row.productId, field, cell)
      if (typeof found === 'string') continue
      for (const problem of found) issues.push({ productId: row.productId, sku: row.sku, field: issueField.get(field) ?? field, severity: problem.severity, message: problem.message })
    }
    if (result.missingProductIds.length) error('Some products could not be read. Refresh the product before publishing.')
    resolved.push(result)
  }
  if (!languages.length) error('Configure a content language for this destination before publishing.')
  if (ebayAxes && resolved[0]) issues.push(...ebayStoredSpecificIssues({ parentId: parent.id, rows: familyRows, listings, fields: ebayFields(resolved[0].catalogue?.fields), axes: ebayAxes })
    .filter(issue => !unsent.has(issue.productId ?? '')))
  for (const product of included) {
    if (unsent.has(product.id)) continue
    const listing = listings.find(l => l.productId === product.id)
    // One rule for Publish and for the dot (`rowTextProblems`): AI drafts to review, missing translations, a foreign own text.
    for (const problem of rowTextProblems({ product: product as any, parent: product.id === parent.id ? null : parent as any, listing,
      channel: scope.channel, marketplace: scope.marketplace, languages,
      cells: resolved.flatMap(r => Object.values(r.products.find(p => p.productId === product.id)?.cells ?? {})), variationText: !!ebayAxes && product.id !== parent.id }))
      issues.push({ productId: product.id, sku: product.sku, field: problem.field, message: problem.message, severity: problem.severity })
  }
  const alias = destination.aliasKey ? await prisma.productListingAlias.findUnique({ where: { id: destination.aliasKey }, select: { label: true } }) : null
  const revision = publicationDigest({ scope, products, listings, excluded: [...excludedIds].sort(), skipped,
    resolved: resolved.map(r => ({ products: r.products, catalogue: r.catalogue })) })
  return { scope, destination, account, parent, products: included, listings, resolved, languages, issues, revision, skipped,
    excluded: products.length - selected.length, aliasLabel: alias?.label ?? 'Primary listing', createChoices, deletions, unsent }
}
export type PublicationFacts = Awaited<ReturnType<typeof readPublicationFacts>>

/**
 * PURE. Owner 2026-10-19 — the issue field of each eBay item-specific column that is not a variation axis: the change
 * review's own field (`aspect:<key>`, `ebayAspectKey` of its eBay name), so its problem blocks the item specifics it is
 * sent with. Without axes (a single listing) every item specific is one.
 */
export function ebayAspectIssueFields(fields: readonly ListingLevelField[], axes: Set<string> | null): Map<string, string> {
  const out = new Map<string, string>()
  for (const field of fields) {
    const store = field.store as { kind?: string; path?: string[] } | null | undefined
    if (store?.kind !== 'platformAttributes' || store.path?.[0] !== 'itemSpecifics' || !store.path[1]) continue
    if (axes && !isEbayListingLevel(field, axes)) continue
    out.set(field.key, `aspect:${ebayAspectKey(store.path[1])}`)
  }
  return out
}

/** The eBay catalogue fields as listing-level candidates (key, label, store, the names they go by). */
function ebayFields(fields: ReadonlyArray<{ fieldKey: string; sheetKey?: string; label: string; channelStore?: unknown }> | undefined): ListingLevelField[] {
  return (fields ?? []).map(f => ({ key: f.fieldKey, label: f.label, store: f.channelStore as ListingLevelField['store'], names: [f.fieldKey, f.sheetKey, f.label] }))
}
