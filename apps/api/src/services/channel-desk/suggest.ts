/**
 * Channels › "Fix 9": what Nexus knows about a missing field, and the value it would put in, from this business's own data.
 *
 * Nothing is guessed. A value comes from, in this order:
 *   1. the other sizes of the same family on the same channel and market, when they all say the same;
 *   2. the same listing on another market of the channel that speaks the same language;
 *   3. our own field of the same meaning ("Fabric type: 100% cowhide"): through the value list of this channel when it has the
 *      word, else as it stands, when the market speaks our language or the value is a name (a brand is the same everywhere).
 * What is known but must be translated is shown as "what we know" without a suggestion.
 */
import { conceptForChannelField } from '@nexus/shared/attribute-concepts'
import type { AttributeChannel } from '@nexus/shared/attributes'
import prisma from '../../db.js'
import { PRIMARY_CONTENT_LOCALE } from '../pim/content-locale.js'
import { marketLanguages } from '../pim/market-languages.js'
import { loadValueMapLookup } from '../pim/value-map.service.js'
import { fieldWords } from './cause.js'

export interface Suggestion {
  /** The value to put in; null = Nexus knows something, but not the word for this place. */
  value: string | null
  /** Where it comes from, in words: "our field “Fabric type”", "the other sizes". */
  from: string
  /** What our data says, as it is stored. */
  known: string
  /** Our own field and word, when the value comes from them: what "fill it in like this for new products too" keeps. */
  own: { attribute: string; word: string } | null
}
export interface SuggestFor { listingId: string | null; productId: string | null; market: string | null }

const NAMES = new Set(['brand', 'manufacturer', 'model_name', 'model_number', 'mpn'])
const plain = (value: unknown): string | null => {
  const one = (v: unknown): string | null => (typeof v === 'string' ? v.trim() || null : typeof v === 'number' ? String(v) : v && typeof v === 'object' && !Array.isArray(v) ? one((v as { value?: unknown }).value) : null)
  if (Array.isArray(value)) return value.map(one).filter(Boolean).join(', ') || null
  return one(value)
}
/** A field of a listing, as the channel's own message names it: the value the sheet saved on it, else the one from the channel. */
function listingField(channel: string, { overrideData, platformAttributes }: { overrideData: unknown; platformAttributes: unknown }, keys: readonly string[]): string | null {
  const [field] = keys
  const own = (overrideData && typeof overrideData === 'object' ? overrideData : {}) as Record<string, unknown>
  for (const key of keys) { const value = plain(own[key]); if (value) return value }
  const bag = (platformAttributes && typeof platformAttributes === 'object' ? platformAttributes : {}) as Record<string, unknown>
  const part = (channel === 'AMAZON' ? bag.attributes : channel === 'EBAY' ? bag.itemSpecifics : bag) as Record<string, unknown> | undefined
  return part && typeof part === 'object' ? plain(part[field]) : null
}

export async function suggestValues(channel: string, field: string, rows: readonly SuggestFor[]): Promise<Map<string, Suggestion>> {
  const ids = [...new Set(rows.map((r) => r.productId).filter((id): id is string => !!id))]
  if (ids.length === 0) return new Map()
  const products = await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, parentId: true, brand: true, manufacturer: true, categoryAttributes: true, parent: { select: { brand: true, manufacturer: true, categoryAttributes: true } } } })
  const families = [...new Set(products.map((p) => p.parentId ?? p.id))]
  const [siblings, languages, maps] = await Promise.all([
    prisma.channelListing.findMany({ where: { channel, product: { deletedAt: null, OR: [{ id: { in: families } }, { parentId: { in: families } }] } }, select: { id: true, productId: true, marketplace: true, overrideData: true, platformAttributes: true, product: { select: { parentId: true, id: true } } } }),
    Promise.all([...new Set(rows.map((r) => r.market).filter((m): m is string => !!m))].map(async (m) => [m, await marketLanguages(channel, m).then((l) => l[0] ?? null, () => null)] as const)).then((all) => new Map(all)),
    Promise.all([...new Set(rows.map((r) => r.market))].map(async (m) => [m, await loadValueMapLookup(channel, m)] as const)).then((all) => new Map(all)),
  ])
  const languageOf = (market: string | null) => (market ? languages.get(market) ?? null : null)
  const byFamily = new Map<string, typeof siblings>()
  for (const s of siblings) { const key = s.product.parentId ?? s.product.id; byFamily.set(key, [...(byFamily.get(key) ?? []), s]) }
  const concept = conceptForChannelField(channel as AttributeChannel, field, field)
  const words = fieldWords(channel, field)
  const ownKeys = [...new Set([field, ...(concept ? [concept.key] : [])])]

  const out = new Map<string, Suggestion>()
  for (const row of rows) {
    const product = products.find((p) => p.id === row.productId)
    if (!product || !row.listingId) continue
    const family = byFamily.get(product.parentId ?? product.id) ?? []
    const here = new Set(family.filter((l) => l.marketplace === row.market && l.id !== row.listingId).map((l) => listingField(channel, l, ownKeys)).filter((v): v is string => !!v))
    if (here.size === 1) { const value = [...here][0]; out.set(row.listingId, { value, from: 'the other sizes', known: `${words}: ${value}`, own: null }); continue }
    const abroad = family.find((l) => l.productId === row.productId && l.marketplace !== row.market && !!languageOf(row.market) && languageOf(l.marketplace) === languageOf(row.market) && listingField(channel, l, ownKeys))
    if (abroad) { const value = listingField(channel, abroad, ownKeys)!; out.set(row.listingId, { value, from: `the listing in ${abroad.marketplace}`, known: `${words}: ${value}`, own: null }); continue }
    for (const key of ownKeys) {
      const bagOf = (p: { brand: string | null; manufacturer: string | null; categoryAttributes: unknown } | null) => (p ? plain((p.categoryAttributes as Record<string, unknown> | null)?.[key]) ?? (key === 'brand' ? plain(p.brand) : key === 'manufacturer' ? plain(p.manufacturer) : null) : null)
      const word = bagOf(product) ?? bagOf(product.parent)
      if (!word) continue
      const mapped = maps.get(row.market)?.(key, word) ?? null
      const same = NAMES.has(key) || languageOf(row.market) === PRIMARY_CONTENT_LOCALE.split('-')[0]
      out.set(row.listingId, { value: mapped ?? (same ? word : null), from: mapped ? 'your value list' : `our field “${words}”`, known: `${words}: ${word}`, own: { attribute: key, word } })
      break
    }
  }
  return out
}
