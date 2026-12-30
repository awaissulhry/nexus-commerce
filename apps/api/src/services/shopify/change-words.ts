/**
 * What a reviewed synchronization changes in the store, as lines that a person understands: "Title: A → B", "Sales channels: Online Store →
 * Online Store, Shop", "Photos: 6 → 5". No ids and no code words; a name that cannot be read is said to be unknown, never guessed. Reads only
 * (names of entries, files, products and categories that a field points at).
 *
 * The words of a description do not tell where its links lead and which pictures it shows: these have their own lines (`html-parts.ts`).
 */
import { informationRegistry, shopifyInventoryPolicyLabel, shopifyStatusLabel, shopifyUnitPriceLabel, shopifyWeightSymbol, type InformationField, type NativeEdit } from '@nexus/shared/shopify-information'
import { shopifyJson, type ShopifyFieldEdit, type ShopifyLinkedPlan, type ShopifyStoreSchema } from '@nexus/shared/shopify-linked-products'
import type { ShopifyGraphql } from './admin-client.js'
import { htmlParts, partChanges, richParts, type PartKind } from './html-parts.js'
import { resolveLinkedReferenceNames } from './linked-products-gateway.js'
import { htmlWords } from './same-html.js'

export type ShopChangeKind = 'text' | 'fact' | 'channels' | 'price' | 'cost' | 'stock' | 'status' | 'photos' | 'link'
export interface ShopChange {
  /** The SKU of a size, or the name of one of several store products; null = the product itself. */
  of: string | null
  what: string
  /** The store language of the value, when it is a text. */
  language: string | null
  kind: ShopChangeKind
  from: string | null
  to: string | null
  /** What a buyer reads or sees elsewhere changes too. */
  also?: string
  /** `link`: a link, picture or embedded part inside a text; the text itself has its own line. */
  part?: true
  /** A text whose words stay the same. */
  sameWords?: true
}
export type PlanParts = Pick<ShopifyLinkedPlan, 'changes' | 'nativeEdits' | 'mediaEdits' | 'sheetGalleries'>
export const planSize = (plan: PlanParts): number => plan.changes.length + (plan.nativeEdits?.length ?? 0) + (plan.mediaEdits?.length ?? 0) + (plan.sheetGalleries?.length ?? 0)

const KIND: Readonly<Record<string, ShopChangeKind>> = { salesChannels: 'channels', price: 'price', compareAtPrice: 'price', unitPriceMeasurement: 'price', taxable: 'price', cost: 'cost', inventory: 'stock', inventoryPolicy: 'stock', tracked: 'stock', status: 'status' }
/** Texts that a buyer reads; everything else is a value, a choice or a list of names. */
const TEXT_TYPES = new Set(['single_line_text_field', 'multi_line_text_field', 'rich_text_field', 'list.single_line_text_field'])
const NOT_WORDS = new Set(['handle', 'sku', 'barcode', 'vendor', 'productType', 'templateSuffix', 'harmonizedSystemCode', 'countryCodeOfOrigin'])

type Names = ReadonlyMap<string, string>
const pointedAt = (field: InformationField | undefined, raw: string | null | undefined): string[] => {
  if (!raw || !field) return []
  if (field.type === 'category') return [raw]
  if (!field.type.includes('_reference')) return []
  if (!field.type.startsWith('list.')) return [raw]
  try { return (JSON.parse(raw) as unknown[]).filter((id): id is string => typeof id === 'string') } catch { return [] }
}

/** One value in words. `null` = nothing stands there. */
export function valueWords(field: InformationField | undefined, raw: string | null | undefined, names: Names): string | null {
  if (raw === null || raw === undefined || raw === '') return null
  const type = field?.type ?? '', name = (id: string) => names.get(id) ?? 'an entry whose name Nexus cannot read'
  if (field?.id === 'descriptionHtml') return htmlWords(raw) || null
  if (type === 'status') return shopifyStatusLabel(raw)
  if (type === 'inventory_policy') return shopifyInventoryPolicyLabel(raw)
  if (type === 'boolean') return raw === 'true' ? 'Yes' : 'No'
  if (type === 'category' || type.includes('_reference') && !type.startsWith('list.')) return name(raw)
  try {
    if (type === 'publication') return (JSON.parse(raw) as Array<{ publicationId: string; publishDate: string | null }>).map((p) => `${names.get(p.publicationId) ?? 'a channel whose name Nexus cannot read'}${p.publishDate ? ` (from ${p.publishDate.slice(0, 16).replace('T', ' ')} UTC)` : ''}`).join(', ') || 'none'
    if (type === 'inventory') return (JSON.parse(raw) as { locations: Array<{ name: string; available: number }> }).locations.map((l) => `${l.name}: ${l.available}`).join(', ')
    if (type.startsWith('list.')) {
      const list = shopifyJson.parse(raw) as unknown[]
      return list.map((one) => (type.includes('_reference') ? name(String(one)) : valueWords({ ...field!, type: type.slice(5) }, typeof one === 'string' ? one : shopifyJson.stringify(one), names) ?? '')).filter(Boolean).join(', ') || null
    }
    if (type === 'rich_text_field') {
      const words = (node: any): string => node?.type === 'text' ? node.value ?? '' : (node?.children ?? []).map(words).join(node?.type === 'root' ? ' ' : '')
      return words(JSON.parse(raw)).trim() || null
    }
    if (raw.startsWith('{')) {
      const value = shopifyJson.parse(raw)
      if (value.quantityUnit !== undefined || value.referenceUnit !== undefined) return shopifyUnitPriceLabel(value)
      if (type === 'money') return `${value.amount} ${value.currency_code}`
      if (type === 'rating') return `${value.value} of ${value.scale_max}`
      if (type === 'link') return [value.text, value.url].filter(Boolean).join(' · ')
      if (value.unit !== undefined && value.value !== undefined) return `${value.value} ${type === 'weight' ? shopifyWeightSymbol(value.unit) : String(value.unit).toLowerCase().replace(/_/g, ' ')}`
    }
  } catch { return 'a value that Nexus cannot read' }
  return type === 'multi_line_text_field' ? raw.replace(/\s+/g, ' ').trim() || null : raw
}

async function namesOf(gql: ShopifyGraphql, accountId: string, ids: readonly string[], schema: ShopifyStoreSchema): Promise<Names> {
  const names = new Map((schema.publications ?? []).map((p) => [p.id, p.name]))
  const wanted = [...new Set(ids)].filter((id) => id.startsWith('gid://')), categories = wanted.filter((id) => id.includes('/TaxonomyCategory/')), others = wanted.filter((id) => /^gid:\/\/shopify\/[A-Za-z]+\/\d+$/.test(id))
  try {
    if (categories.length) for (const node of (await gql('query NexusCategoryNames($ids:[ID!]!) { nodes(ids:$ids) { ... on TaxonomyCategory { id fullName } } }', { ids: categories.slice(0, 100) })).nodes ?? []) if (node?.id) names.set(node.id, node.fullName)
    for (let i = 0; i < others.length && i < 300; i += 100) for (const ref of await resolveLinkedReferenceNames(gql, accountId, others.slice(i, i + 100))) if (ref?.available !== false) names.set(ref.id, ref.label)
  } catch { /* A name that cannot be read is said to be unknown; the change itself is right. */ }
  return names
}

const PART: Readonly<Record<PartKind, string>> = { link: 'Link', picture: 'Picture', embed: 'Embedded part' }
/** A description or a rich text: its links, pictures and embedded parts that change, each on its own line, then the text itself. */
function textLines(text: ShopChange, field: InformationField, value: string | null, next: string | null): ShopChange[] {
  const read = field.id === 'descriptionHtml' ? htmlParts : richParts, parts = partChanges(read(value), read(next))
  const lines: ShopChange[] = parts.map(({ kind, from, to }) => ({ of: text.of, what: `${PART[kind]} in ${text.what}`, language: text.language, kind: 'link', from, to, part: true }))
  if (text.from !== text.to) return [...lines, text]
  const own = 'the links, pictures or embedded parts that change have their own lines'
  return [...lines, { ...text, sameWords: true, to: !next ? null : text.to === null ? parts.length ? `No words: ${own}` : 'No words, links or pictures: only the layout changes' : parts.length ? `The same words: ${own}` : 'The same words, links and pictures: only the layout changes' }]
}

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`
/**
 * `skuOf`: the Nexus SKU of a store variant. `several`: the family is several store products, so a product's own lines name it.
 */
export async function changeLines(input: { gql: ShopifyGraphql; accountId: string; plan: PlanParts; schema: ShopifyStoreSchema; skuOf: (variantGid: string) => string | null; several: boolean }): Promise<ShopChange[]> {
  const { plan, schema } = input, registry = informationRegistry(schema), primary = schema.locales.find((l) => l.primary)?.locale ?? 'en'
  const byDefinition = (e: ShopifyFieldEdit) => registry.find((f) => f.owner === (e.ownerId.includes('/ProductVariant/') ? 'PRODUCTVARIANT' : 'PRODUCT') && f.definition?.namespace === e.namespace && f.definition.key === e.key)
  const byField = (e: NativeEdit) => registry.find((f) => f.id === (e.translation?.fieldId ?? e.field))
  const names = await namesOf(input.gql, input.accountId, [...plan.changes.flatMap((e) => [e.value, e.nextValue].flatMap((raw) => pointedAt(byDefinition(e), raw))), ...(plan.nativeEdits ?? []).flatMap((e) => [e.value, e.nextValue].flatMap((raw) => pointedAt(byField(e), raw)))], schema)
  const of = (ownerId: string, label: string) => ownerId.includes('/ProductVariant/') ? input.skuOf(ownerId) ?? label : input.several ? label : null
  const line = (ownerId: string, ownerLabel: string, field: InformationField | undefined, locale: string | null, value: string | null, next: string | null, name: string): ShopChange[] => {
    const text = !!field && (TEXT_TYPES.has(field.type) || field.type === 'multi_line_text_field') && !NOT_WORDS.has(field.id), kind = field ? KIND[field.id] ?? (text ? 'text' : 'fact') : 'fact'
    // What a piece costs is not for everybody who reads a request, and a request is kept for ever.
    if (kind === 'cost') return [{ of: of(ownerId, ownerLabel), what: 'Cost', language: null, kind, from: null, to: 'another cost (it is not shown here: see the product sheet)' }]
    const one: ShopChange = { of: of(ownerId, ownerLabel), what: field?.label ?? name, language: text ? locale ?? primary : null, kind, from: valueWords(field, value, names), to: valueWords(field, next, names) }
    return field && (field.id === 'descriptionHtml' || field.type === 'rich_text_field') ? textLines(one, field, value, next) : [one]
  }
  const lines = [
    ...plan.changes.flatMap((e) => line(e.ownerId, e.ownerLabel, byDefinition(e), null, e.value, e.nextValue, `${e.namespace}.${e.key}`)),
    ...(plan.nativeEdits ?? []).flatMap((e) => line(e.ownerId, e.ownerLabel, byField(e), e.translation?.locale ?? null, e.value, e.nextValue, e.translation?.fieldId ?? e.field)),
  ]
  for (const e of plan.mediaEdits ?? []) {
    const added = e.nextValue.filter((id) => !e.value.includes(id)).length, gone = e.value.filter((id) => !e.nextValue.includes(id)).length
    const stay = e.value.filter((id) => e.nextValue.includes(id)), order = JSON.stringify(stay) !== JSON.stringify(e.nextValue.filter((id) => e.value.includes(id)))
    if (added || gone || order) lines.push({ of: input.several ? e.ownerLabel : null, what: 'Photos', language: null, kind: 'photos', from: count(e.value.length, 'photo'), to: `${count(e.nextValue.length, 'photo')} (${[added ? `${added} new` : '', gone ? `${gone} taken off` : '', order ? 'another order' : ''].filter(Boolean).join(', ')})`,
      ...(e.affectedVariants?.length ? { also: `These sizes lose their own photo: ${e.affectedVariants.map((v) => v.title).join(', ')}` } : {}) })
    for (const alt of e.altEdits ?? []) lines.push({ of: input.several ? e.ownerLabel : null, what: 'Text of a photo', language: primary, kind: 'text', from: alt.value || null, to: alt.nextValue || null, also: 'The text belongs to the photo: it changes everywhere the store uses this photo' })
  }
  for (const g of plan.sheetGalleries ?? []) {
    const shown = g.variantId ? g.variantValue ?? [] : g.value, known = Object.values(g.storeFiles ?? {}).filter((id) => shown.includes(id)).length, after = g.assets.length + (g.keep ?? []).filter((id) => g.value.includes(id)).length
    lines.push({ of: g.variantId ? input.skuOf(g.variantId) ?? g.ownerLabel : input.several ? g.ownerLabel : null, what: g.variantId ? 'Photo of the size' : 'Photos', language: null, kind: 'photos', from: count(shown.length, 'photo'), to: `${count(after, 'photo')}, as they stand in Nexus${known ? ` (${known} of them are in the store already)` : ''}`,
      ...(g.affectedVariants?.length ? { also: `These sizes can lose their own photo: ${g.affectedVariants.map((v) => v.title).join(', ')}` } : {}) })
  }
  return lines
}
