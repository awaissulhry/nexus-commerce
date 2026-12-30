/**
 * The listing's OWN title and description of a product that is in the store already: the text a person wrote in the Shopify place of the product
 * sheet, or Claude with set-listing-content (a pin of the content writer, `ChannelListingTranslation`).
 *
 * Until 30 December 2026 nothing sent it. The product sheet's "Review and synchronize" sent the draft's cells only, and the content publication
 * rewrites a whole product, so it takes only products that Nexus made. Now the reviewed synchronization carries these texts as well
 * (`linked-products.service.ts` `previewLinkedWorkspace`): one field, one operation, read back, like every other cell.
 *
 * What it does NOT take: a text the listing only follows (the shared title), the old columns `title` / `titleOverride` of an import (nobody
 * chose them for the store, and they can be older than the store's own title), an AI text that nobody reviewed, a language the store does not have.
 *
 * And, above all, a text whose place in the store somebody has filled since: it would go back over their words with the next send of anything else,
 * and nobody can leave one line out. So a text goes only when a person changed it in Nexus AFTER the last thing that Nexus knows of the store
 * (`TextStanding`): what it sent and when (`OWN_TEXT_SENT`, on the family's listing), the store's own words that an import recorded here
 * (`content-write.ts` `fromChannel`), and for all that is older the text as it stood when this began (`OWN_TEXT_SINCE`). Title and description share one
 * row and one date, so the date of the row says nothing about either: the history of the row does (its audit entries, one for each save).
 */
import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { nativeFieldValueError, nativeTranslationKeys, type NativeEdit } from '@nexus/shared/shopify-information'
import type { ShopifyStoreSchema } from '@nexus/shared/shopify-linked-products'
import { contentListing } from '../pim/content-read.js'
import { normalizeLanguage } from '../pim/content-language.js'
import { contentResolverEnabled, isOperatorContentPin, resolveContent, type ContentProduct } from '../pim/content-resolver.js'
import { marketLanguages } from '../pim/market-languages.js'
import { requireReviewedContent, unreviewedMachineDraft } from '../pim/publish-review-gate.js'
import type { WorkspaceDestination } from '../pim/workspace-destination.js'
import type { ShopifyGraphql } from './admin-client.js'
import { htmlParts, partChanges } from './html-parts.js'
import { readTranslationResources } from './information-translations.js'
import { OWN_TEXT_SINCE } from './own-text-since.js'
import { listingShopifyProductId, shopifyProductOwners } from './product-owner-row.js'
import { sameHtml, sameWords } from './same-html.js'

export type OwnTextField = 'title' | 'descriptionHtml'
export const OWN_TEXT_LABEL: Readonly<Record<OwnTextField, string>> = { title: 'Title', descriptionHtml: 'Description' }
export interface OwnText { listingId: string; nexusProductId: string; sku: string; /** The product of the store. */ productGid: string; field: OwnTextField; language: string; /** The first language of the market. */ main: boolean; value: string; /** An AI text that nobody reviewed. */ unreviewed: boolean; changedAt: Date; standing: TextStanding }
/** `new`: changed in Nexus since, so it goes. `sent`: Nexus sent exactly this. `store`: Nexus read exactly this from the store. `old`: it stood here before anything sent it. */
export type TextStanding = 'new' | 'sent' | 'store' | 'old'

/** On the family's own listing: what Nexus sent of these texts, by its print, and when the store had read it back. */
export const OWN_TEXT_SENT = '_nexusOwnTextSent'
const sentKey = (productGid: string, field: string, language: string) => `${productGid}|${field}|${normalizeLanguage(language)}`
const print = (value: string) => createHash('sha256').update(value.trim()).digest('hex').slice(0, 24)
const bag = (value: unknown): Record<string, any> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {}
/** The patch of the listing's attributes after a verified send that held titles or descriptions; {} when it held none. */
export function ownTextSentPatch(attributes: unknown, edits: ReadonlyArray<Pick<NativeEdit, 'ownerId' | 'field' | 'translation' | 'nextValue'>>, mainLanguage: string | undefined, at = new Date()): Record<string, unknown> {
  const own = edits.flatMap((e) => { const field = e.translation?.fieldId ?? e.field, language = e.translation?.locale ?? mainLanguage; return (field === 'title' || field === 'descriptionHtml') && language && e.nextValue ? [[sentKey(e.ownerId, field, language), { print: print(e.nextValue), at: at.toISOString() }] as const] : [] })
  return own.length ? { [OWN_TEXT_SENT]: { ...bag(bag(attributes)[OWN_TEXT_SENT]), ...Object.fromEntries(own) } } : {}
}

/** What happened to one listing's texts in one language since `OWN_TEXT_SINCE`: the row as it stood then, the store's own words recorded here, and when a field became another text. */
interface PinHistory { before: Record<string, any>; read: Map<string, { print: string; at: number }>; changed: Map<string, number> }
export type OwnTextHistory = ReadonlyMap<string, PinHistory>
const ownValue = (row: Record<string, any>, key: string, column: string): string | null => { const value = bag(row).follows?.includes(key) ? null : bag(row)[column] ?? bag(bag(row).attributes)[key]; return typeof value === 'string' ? value.trim() : null }
export async function readOwnTextHistory(db: Pick<Prisma.TransactionClient, 'auditLog'>, listingIds: readonly string[]): Promise<OwnTextHistory> {
  const out = new Map<string, PinHistory>()
  if (!listingIds.length) return out
  // One entry for each save of the content writer. Others (an undo of AI texts puts the old row back) hold no `values` and change nothing here.
  const saves = await db.auditLog.findMany({ where: { entityType: 'ChannelListing', entityId: { in: [...listingIds] }, createdAt: { gte: OWN_TEXT_SINCE }, metadata: { path: ['layer'], equals: 'pin' } }, select: { entityId: true, before: true, after: true, metadata: true, createdAt: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  for (const save of saves) {
    const { values } = bag(save.after), { language, fromChannel } = bag(save.metadata)
    if (!values || typeof language !== 'string') continue
    const at = `${save.entityId}|${normalizeLanguage(language)}`, history = out.get(at) ?? { before: bag(save.before), read: new Map(), changed: new Map() }
    out.set(at, history)
    for (const [, key, column] of FIELDS) if (typeof values[key] === 'string') {
      if (fromChannel) history.read.set(key, { print: print(values[key]), at: save.createdAt.getTime() })
      else if (ownValue(bag(save.before), key, column) !== values[key].trim()) history.changed.set(key, save.createdAt.getTime())
    }
  }
  return out
}

type Listing = { id: string; productId: string; externalListingId: string | null; platformAttributes: unknown; translations?: Array<{ language: string; name: string | null; description: string | null; attributes: unknown; follows: string[]; updatedAt: Date }> | null; product?: (Record<string, unknown> & { id: string; sku: string; parentId: string | null }) | null }
const FIELDS = [['title', 'title', 'name'], ['descriptionHtml', 'description', 'description']] as const
const own = (row: NonNullable<Listing['translations']>[number], key: string, column: 'name' | 'description') => !row.follows?.includes(key)
  && (row[column] != null || Object.prototype.hasOwnProperty.call(row.attributes && typeof row.attributes === 'object' ? row.attributes : {}, key))
export const OWN_TEXT_INCLUDE = { translations: true, product: { include: { translations: true } } } as const

/** The own texts of ONE family's listings in one store, each with the store's product it belongs to. Pure. A product with several rows takes them from the row that owns its product fields, as the sheet shows them. */
export function ownTextsOf(listings: readonly Listing[], languages: readonly string[], past: OwnTextHistory): OwnText[] {
  if (!contentResolverEnabled() || !listings.some((l) => l.translations?.length)) return []
  const rows = [...listings].sort((a, b) => String(a.product?.sku ?? '').localeCompare(String(b.product?.sku ?? '')) || a.id.localeCompare(b.id))
  const out: OwnText[] = [], sent = bag(bag(rows.find((l) => !l.product?.parentId)?.platformAttributes)[OWN_TEXT_SENT])
  for (const [productGid, listing] of shopifyProductOwners(rows, (l) => listingShopifyProductId(l), (l) => !!l.product?.parentId)) {
    const product = listing.product
    if (!product || !listing.translations?.length) continue
    const hydrated = contentListing(product, listing as Record<string, unknown>, undefined, languages)!
    for (const language of languages) for (const [field, key, column] of FIELDS) {
      const row = listing.translations.find((t) => normalizeLanguage(t.language) === language)
      if (!row || !own(row, key, column)) continue
      const resolved = resolveContent({ product: product as unknown as ContentProduct, parent: null, listing: hydrated, field: key, address: { requested: language, coordinate: hydrated.coordinate } })
      const value = typeof resolved.value === 'string' ? resolved.value.trim() : ''
      // A blank own text is not sent: Shopify refuses a product without a title, and an empty description is an act of its own.
      if (!isOperatorContentPin(resolved) || !value) continue
      out.push({ listingId: listing.id, nexusProductId: product.id, sku: product.sku, productGid, field, language, main: language === languages[0], value, unreviewed: requireReviewedContent() && unreviewedMachineDraft(resolved), changedAt: row.updatedAt, standing: standingOf(value, [key, column], sent[sentKey(productGid, field, language)], past.get(`${listing.id}|${language}`)) })
    }
  }
  return out
}
function standingOf(value: string, [key, column]: readonly [string, string], mark: { print: string; at: string } | undefined, past: PinHistory | undefined): TextStanding {
  const read = past?.read.get(key), sentAt = mark ? Date.parse(mark.at) : 0
  const known = mark && (!read || sentAt >= read.at) ? { print: mark.print, at: sentAt, how: 'sent' as const } : read ? { ...read, how: 'store' as const } : null
  if (known?.print === print(value)) return known.how
  // Nobody saved this field since: it is the text that stood here, whatever else of the row was saved. Put back to that text by an undo, it is the same one.
  if (known && (past?.changed.get(key) ?? 0) > known.at) return 'new'
  return past && ownValue(past.before, key, column) !== value ? 'new' : 'old'
}
export async function readOwnTexts(tx: Prisma.TransactionClient, destination: WorkspaceDestination, productIds: readonly string[]): Promise<OwnText[]> {
  const listings = (await tx.channelListing.findMany({ where: { productId: { in: [...productIds] }, channel: 'SHOPIFY', marketplace: destination.marketplace, channelConnectionId: destination.accountId, aliasKey: destination.aliasKey ?? '' }, include: OWN_TEXT_INCLUDE })) as unknown as Listing[]
  const written = listings.filter((l) => l.translations?.length).map((l) => l.id)
  return written.length ? ownTextsOf(listings, await marketLanguages('SHOPIFY', destination.marketplace), await readOwnTextHistory(tx, written)) : []
}

const languageName = (language: string) => { try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(language) ?? language } catch { return language } }
const sameText = (field: OwnTextField, a: string | null | undefined, b: string | null | undefined) => (field === 'title' ? (a ?? '').trim() === (b ?? '').trim() : sameHtml(a, b))
interface Live { title: string; descriptionHtml: string }
/** The same words, links and pictures: Shopify takes markup out of a description that it accepts, and that is nobody's change. */
const onlyLayout = (field: OwnTextField, store: string | null, own: string) => field === 'descriptionHtml' && sameWords(store, own) && !partChanges(htmlParts(store), htmlParts(own)).some((part) => part.kind !== 'embed')

/** Why texts wait. A family of many colours has the same reason sixty times: it is said once, with how many and the first of them. */
const WAITS: Readonly<Record<'sent' | 'store' | 'old', [one: string, more: string]>> = {
  sent: ['somebody changed it in the store after Nexus sent it. The store keeps its text. To send the one of Nexus again, change it in Nexus first.', 'somebody changed them in the store after Nexus sent them. The store keeps its texts. To send one of Nexus again, change it in Nexus first.'],
  store: ['Nexus read it from the store, and the store has another one now. The store keeps its text. To send the one of Nexus, save it again in Nexus with a change.', 'Nexus read them from the store, and the store has others now. The store keeps its texts. To send one of Nexus, save it again in Nexus with a change.'],
  old: ['saved in Nexus before 30 December 2026; the store has another one. To send it, save it again in Nexus with a change.', 'saved in Nexus before 30 December 2026; the store has others. To send one, save it again in Nexus with a change.'],
}
interface Wait { who: string; key: string; one: string; more: string }
const saidOnce = (waits: readonly Wait[]): string[] => [...new Set(waits.map((w) => w.key))].map((key) => {
  const same = waits.filter((w) => w.key === key), who = same.map((w) => w.who)
  return same.length === 1 ? `${who[0]}${same[0].one}` : `${same.length} titles and descriptions (${who.slice(0, 3).join(', ')}${who.length > 3 ? ` and ${who.length - 3} more` : ''})${same[0].more}`
})

/** A text that the store has already: written down like a sent one, so that a later change in the store is seen as one. */
export type SameText = Pick<NativeEdit, 'ownerId' | 'field' | 'nextValue' | 'translation'>
/**
 * The texts that differ from the store, as edits of the reviewed synchronization, and in words the ones that must wait. `taken`: the edits the
 * draft holds already; an own text never stands beside an older draft cell of the same field.
 */
export async function ownTextEdits(gql: ShopifyGraphql, texts: readonly OwnText[], schema: ShopifyStoreSchema, taken: readonly NativeEdit[] = []): Promise<{ edits: NativeEdit[]; waits: string[]; same: SameText[] }> {
  const edits: NativeEdit[] = [], waits: Wait[] = [], same: SameText[] = []
  if (!texts.length) return { edits, waits: [], same }
  const live = await readStoreTexts(gql, texts.map((t) => t.productGid))
  const primary = schema.locales.find((l) => l.primary)?.locale, main = texts.filter((t) => t.main), others = texts.filter((t) => !t.main)
  const label = (t: OwnText) => `${t.sku}: ${OWN_TEXT_LABEL[t.field].toLowerCase()}${t.main ? '' : ` (${languageName(t.language)})`}`
  /** Why it cannot go as it stands; null = it can. */
  const stop = (t: OwnText) => t.unreviewed ? 'an AI wrote it and nobody reviewed it. Review it in the product sheet' : (nativeFieldValueError(t.field, t.value) ?? '').replace(/\.$/, '') || null
  const stays = (t: OwnText, why: string) => waits.push({ who: label(t), key: why, one: ` stays in Nexus: ${why}.`, more: ` stay in Nexus: ${why}.` })
  /** Nothing of the store to write over: it goes, or it says why not. */
  const goes = (t: OwnText, store: string | null): boolean => {
    if (t.standing === 'new') return true
    if (!onlyLayout(t.field, store, t.value)) waits.push({ who: label(t), key: t.standing, one: `: ${WAITS[t.standing][0]}`, more: `: ${WAITS[t.standing][1]}` })
    return false
  }
  const put = (t: OwnText, edit: Omit<NativeEdit, 'ownerId' | 'productId' | 'ownerLabel'>) => {
    const why = stop(t)
    if (why) stays(t, why)
    else edits.push({ ownerId: t.productGid, productId: t.productGid, ownerLabel: live.get(t.productGid)!.title, ...edit })
  }
  for (const t of main) {
    const now = live.get(t.productGid)
    if (!now || taken.some((e) => e.ownerId === t.productGid && e.field === t.field)) continue
    if (sameText(t.field, now[t.field], t.value)) { if (t.standing === 'new') same.push({ ownerId: t.productGid, field: t.field, nextValue: t.value }); continue }
    if (!goes(t, now[t.field])) continue
    if (primary && normalizeLanguage(primary) !== t.language) { stays(t, `the language here is ${languageName(t.language)}, and the main language of the store is ${languageName(primary)}`); continue }
    put(t, { field: t.field, value: now[t.field], nextValue: t.value })
  }
  for (const language of new Set(others.map((t) => t.language))) {
    const mine = others.filter((t) => t.language === language && live.has(t.productGid)), locale = schema.locales.find((l) => !l.primary && normalizeLanguage(l.locale) === language)?.locale
    if (!mine.length) continue
    if (!locale) { for (const t of mine) if (t.standing === 'new') stays(t, `the store has no ${languageName(language)}`); continue }
    const resources = await readTranslationResources(gql, mine.map((t) => t.productGid), locale)
    for (const t of mine) {
      const key = nativeTranslationKeys[t.field], resource = resources.get(t.productGid)
      const digest = resource?.translatableContent.find((c: { key: string }) => c.key === key)?.digest as string | undefined
      const value = (resource?.translations.find((c: { key: string; market: unknown }) => c.key === key && c.market === null)?.value ?? null) as string | null
      if (taken.some((e) => e.ownerId === t.productGid && e.translation?.fieldId === t.field && e.translation.locale === locale)) continue
      if (sameText(t.field, value, t.value)) { if (t.standing === 'new') same.push({ ownerId: t.productGid, field: 'translation', nextValue: t.value, translation: { resourceId: t.productGid, fieldId: t.field, key, locale, digest: digest ?? '' } }); continue }
      if (!goes(t, value)) continue
      if ([...edits, ...taken].some((e) => e.ownerId === t.productGid && e.field === t.field)) { waits.push({ who: label(t), key: 'next', one: ' goes with the next send: a translation belongs to the text that is in the store, and that one changes now.', more: ' go with the next send: a translation belongs to the text that is in the store, and that one changes now.' }); continue }
      if (!digest) { stays(t, 'Shopify has no text there to translate yet'); continue }
      if (schema.native && !schema.native.scopes.includes('write_translations')) { stays(t, 'Shopify has not given Nexus the right to write translations'); continue }
      put(t, { field: 'translation', value, nextValue: t.value, translation: { resourceId: t.productGid, fieldId: t.field, key, locale, digest } })
    }
  }
  return { edits, waits: saidOnce(waits), same }
}

/** Title and description of these products as they stand in the store. One that is not there any more is left out. */
export async function readStoreTexts(gql: ShopifyGraphql, productGids: readonly string[]): Promise<Map<string, Live>> {
  const ids = [...new Set(productGids)], out = new Map<string, Live>()
  for (let offset = 0; offset < ids.length; offset += 50) {
    const { nodes } = await gql('query NexusStoreTexts($ids:[ID!]!) { nodes(ids:$ids) { ... on Product { id title descriptionHtml } } }', { ids: ids.slice(offset, offset + 50) })
    for (const node of nodes ?? []) if (node?.id) out.set(node.id, { title: node.title, descriptionHtml: node.descriptionHtml ?? '' })
  }
  return out
}
