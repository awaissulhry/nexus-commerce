/**
 * A made-up Shopify store with products, for tests that drive the real senders (`linked-products.service.ts`, `information-*.ts`). It keeps
 * state: what is written can be read back. It answers the GraphQL text it gets, whatever shape it has (a small walk over plain objects, aliases
 * and fragments included), and a field that this store does not know is a fault, so a typing mistake in a query cannot pass as "no value".
 * `fail` breaks one call: `lost` = it was done and the answer never came, `dead` = it never arrived, `refused` = a userError, `denied` = no right.
 */
import { parse, type FieldNode, type FragmentDefinitionNode, type OperationDefinitionNode, type SelectionSetNode, type ValueNode } from 'graphql'

export type Fault = 'lost' | 'dead' | 'refused' | 'denied'
export interface StoreMetafield { id: string; namespace: string; key: string; type: string; value: string }
export interface StoreVariant { id: string; title: string; sku: string; price: string; compareAtPrice: string | null; barcode: string; media: string[]; available: number; metafields: StoreMetafield[] }
export interface StoreProduct {
  id: string; title: string; handle: string; descriptionHtml: string; status: string; vendor: string; productType: string; tags: string[]; templateSuffix: string | null; seo: { title: string | null; description: string | null }
  publications: Map<string, string | null>; metafields: StoreMetafield[]; media: string[]; variants: StoreVariant[]; translations: Record<string, Record<string, string>>
}
type Row = Record<string, any>
export interface StoreOptions { publications?: Array<{ id: string; name: string }>; locales?: Array<{ locale: string; primary: boolean; published: boolean }>; definitions?: Array<{ ownerType: 'PRODUCT' | 'PRODUCTVARIANT'; namespace: string; key: string; name: string; type: string }>; scopes?: string[] }

const digest = (value: string) => `d${[...value].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16)}`
const page = (nodes: unknown[]) => ({ nodes, pageInfo: { hasNextPage: false, endCursor: null } })
const SCOPES = ['read_products', 'write_products', 'read_publications', 'write_publications', 'read_translations', 'write_translations', 'write_files', 'read_inventory', 'write_inventory']

/** Ids are never used twice in one test file: rows of an earlier test must not name a product of this one. */
let next = 1000
export function shopWithProducts(options: StoreOptions = {}) {
  const id = (kind: string) => `gid://shopify/${kind}/${++next}`
  const products = new Map<string, StoreProduct>(), files = new Map<string, { id: string; alt: string; url: string }>()
  const publications = options.publications ?? [{ id: 'gid://shopify/Publication/1', name: 'Online Store' }, { id: 'gid://shopify/Publication/2', name: 'Shop' }, { id: 'gid://shopify/Publication/3', name: 'Facebook & Instagram' }]
  const locales = options.locales ?? [{ locale: 'it', primary: true, published: true }, { locale: 'en', primary: false, published: true }]
  const definitions = (options.definitions ?? [{ ownerType: 'PRODUCT', namespace: 'custom', key: 'care', name: 'Care', type: 'multi_line_text_field' }, { ownerType: 'PRODUCT', namespace: 'custom', key: 'waterproof', name: 'Waterproof', type: 'boolean' }, { ownerType: 'PRODUCTVARIANT', namespace: 'custom', key: 'fit', name: 'Fit', type: 'single_line_text_field' }] as const).map((d, i) => ({ id: `gid://shopify/MetafieldDefinition/${i + 1}`, description: null, validations: [], access: { admin: 'MERCHANT_READ_WRITE', storefront: 'PUBLIC_READ' }, constraints: null, ...d, type: { name: d.type } }))
  const store = {
    products, files, publications, calls: [] as Array<{ query: string; variables: Row; name: string }>,
    /** Which call breaks, and how. */
    fail: null as null | ((name: string, field: string, variables: Row) => Fault | null | undefined | void),
    /** Runs between two calls: somebody else changes the store. */
    between: null as null | ((name: string) => void | Promise<void>),
    /** Shopify's own spelling of a description. */
    spells: (html: string) => html,
    writes: () => store.calls.filter((c) => /^\s*mutation\b/.test(c.query)).map((c) => c.name),
    add(input: Partial<Omit<StoreProduct, 'variants' | 'publications' | 'metafields'>> & { title: string; on?: string[]; metafields?: Array<Omit<StoreMetafield, 'id'>>; variants?: Array<Partial<StoreVariant> & { sku: string }>; photos?: string[] }): StoreProduct {
      const { on, variants, metafields, photos, ...rest } = input
      const product: StoreProduct = { id: rest.id ?? id('Product'), handle: rest.title.toLowerCase().replace(/[^a-z0-9]+/g, '-'), descriptionHtml: '', status: 'ACTIVE', vendor: 'Test brand', productType: '', tags: [], templateSuffix: null, seo: { title: null, description: null }, translations: {}, media: [], ...rest,
        publications: new Map((on ?? ['Online Store']).map((name) => [publications.find((p) => p.name === name)!.id, null])), metafields: (metafields ?? []).map((m) => ({ id: id('Metafield'), ...m })),
        variants: (variants ?? [{ sku: 'ONE' }]).map((v) => ({ id: v.id ?? id('ProductVariant'), title: v.title ?? v.sku, price: '100.00', compareAtPrice: null, barcode: '', media: [], available: 5, ...v, metafields: [] })) }
      for (const alt of photos ?? []) { const file = { id: id('MediaImage'), alt, url: `https://cdn.example.test/${next}.jpg` }; files.set(file.id, file); product.media.push(file.id) }
      products.set(product.id, product)
      return product
    },
    graphql: async (query: string, variables: Row = {}): Promise<any> => {
      const document = parse(query), operation = document.definitions.find((d): d is OperationDefinitionNode => d.kind === 'OperationDefinition')!, name = operation.name?.value ?? '?'
      store.calls.push({ query, variables: structuredClone(variables), name })
      const fragments = new Map(document.definitions.filter((d): d is FragmentDefinitionNode => d.kind === 'FragmentDefinition').map((d) => [d.name.value, d.selectionSet]))
      const field = (operation.selectionSet.selections[0] as FieldNode).name.value, fault = store.fail?.(name, field, variables) ?? null
      if (fault === 'dead') throw new Error('Shopify request failed (HTTP 503). Retry after checking the account and request status.')
      if (fault === 'denied') throw new Error(`Access denied for ${field} field. Required access: \`write_products\` access scope.`)
      const root = fault === 'refused' ? { [field]: { userErrors: [{ field: null, message: 'The store does not take this value', code: 'INVALID', elementIndex: null }], mediaUserErrors: [], metafields: [], product: null, files: [], productVariants: [], job: null } } : operation.operation === 'mutation' ? writes(field) : reads()
      const data = await walk(root, operation.selectionSet, variables, fragments)
      if (fault === 'lost') throw new Error('Shopify request failed (HTTP 502). Retry after checking the account and request status.')
      await store.between?.(name)
      return structuredClone(data)
    },
  }

  async function walk(value: any, selection: SelectionSetNode | undefined, variables: Row, fragments: ReadonlyMap<string, SelectionSetNode>): Promise<any> {
    if (value === null || value === undefined) return null
    if (Array.isArray(value)) return Promise.all(value.map((one) => walk(one, selection, variables, fragments)))
    if (!selection) return value
    const out: Row = {}
    for (const part of selection.selections) {
      if (part.kind === 'InlineFragment') { const type = part.typeCondition?.name.value; if (!type || type === value.__typename || type === 'File' && value.__file) Object.assign(out, await walk(value, part.selectionSet, variables, fragments)); continue }
      if (part.kind === 'FragmentSpread') { Object.assign(out, await walk(value, fragments.get(part.name.value), variables, fragments)); continue }
      const name = part.name.value, key = part.alias?.value ?? name
      if (!(name in value)) throw new Error(`Field '${name}' doesn't exist on type '${value.__typename ?? 'the root'}'`)
      const args = Object.fromEntries((part.arguments ?? []).map((a) => [a.name.value, literal(a.value, variables)]))
      out[key] = await walk(typeof value[name] === 'function' ? await value[name](args) : value[name], part.selectionSet, variables, fragments)
    }
    return out
  }
  function literal(node: ValueNode, variables: Row): any {
    if (node.kind === 'Variable') return variables[node.name.value]
    if (node.kind === 'ListValue') return node.values.map((v) => literal(v, variables))
    if (node.kind === 'ObjectValue') return Object.fromEntries(node.fields.map((f) => [f.name.value, literal(f.value, variables)]))
    if (node.kind === 'IntValue' || node.kind === 'FloatValue') return Number(node.value)
    return node.kind === 'NullValue' ? null : (node as { value: unknown }).value
  }

  const metafieldRow = (m: StoreMetafield, owner: () => Row) => ({ __typename: 'Metafield', ...m, compareDigest: digest(m.value), owner })
  const fileRow = (fileId: string) => { const f = files.get(fileId); return f ? { __typename: 'MediaImage', __file: true, id: f.id, alt: f.alt, mediaContentType: 'IMAGE', status: 'READY', fileStatus: 'READY', image: { url: f.url }, preview: { image: { url: f.url } }, mimeType: 'image/jpeg', originalSource: null } : null }
  const variantRow = (p: StoreProduct, v: StoreVariant): Row => ({ __typename: 'ProductVariant', id: v.id, title: v.title, sku: v.sku, price: v.price, compareAtPrice: v.compareAtPrice, barcode: v.barcode, taxable: true, inventoryPolicy: 'DENY', unitPriceMeasurement: null, image: null, product: () => productRow(p),
    selectedOptions: [{ name: 'Size', value: v.title }], media: () => page(v.media.map(fileRow)), metafields: () => page(v.metafields.map((m) => metafieldRow(m, () => variantRow(p, v)))),
    metafield: (a: Row) => { const m = v.metafields.find((x) => x.namespace === a.namespace && x.key === a.key); return m ? metafieldRow(m, () => variantRow(p, v)) : null },
    inventoryItem: { id: v.id.replace('ProductVariant', 'InventoryItem'), sku: v.sku, tracked: true, requiresShipping: true, harmonizedSystemCode: null, countryCodeOfOrigin: null, unitCost: null, measurement: { weight: { value: 1, unit: 'KILOGRAMS' } },
      inventoryLevels: () => page([{ location: { id: 'gid://shopify/Location/1', name: 'Shop', isActive: true }, quantities: [{ name: 'available', quantity: v.available }, { name: 'on_hand', quantity: v.available }] }]) } })
  const productRow = (p: StoreProduct): Row => ({ __typename: 'Product', id: p.id, title: p.title, handle: p.handle, descriptionHtml: p.descriptionHtml, status: p.status, vendor: p.vendor, productType: p.productType, tags: p.tags, templateSuffix: p.templateSuffix, publishedAt: null, category: null, seo: p.seo, updatedAt: '2027-01-01T00:00:00Z',
    featuredMedia: () => fileRow(p.media[0]) , media: () => page(p.media.map(fileRow)), variants: () => page(p.variants.map((v) => variantRow(p, v))), metafields: () => page(p.metafields.map((m) => metafieldRow(m, () => productRow(p)))),
    metafield: (a: Row) => { const m = p.metafields.find((x) => x.namespace === a.namespace && x.key === a.key); return m ? metafieldRow(m, () => productRow(p)) : null },
    resourcePublicationsV2: () => page([...p.publications].map(([publicationId, publishDate]) => ({ isPublished: !publishDate, publishDate, publication: { id: publicationId } }))) })
  const node = (wanted: string): Row | null => {
    if (products.has(wanted)) return productRow(products.get(wanted)!)
    for (const p of products.values()) {
      const v = p.variants.find((x) => x.id === wanted); if (v) return variantRow(p, v)
      const m = p.metafields.find((x) => x.id === wanted); if (m) return metafieldRow(m, () => productRow(p))
    }
    return fileRow(wanted)
  }
  /** What can be translated of a product: its own texts, by Shopify's names. */
  const texts = (p: StoreProduct): Record<string, string> => ({ title: p.title, body_html: p.descriptionHtml, handle: p.handle, product_type: p.productType, meta_title: p.seo.title ?? '', meta_description: p.seo.description ?? '' })
  const translatable = (wanted: string) => { const p = products.get(wanted); return p ? { resourceId: p.id, translatableContent: Object.entries(texts(p)).filter(([, v]) => v).map(([key, value]) => ({ key, value, digest: digest(value), locale: locales.find((l) => l.primary)!.locale })),
    translations: (a: Row) => Object.entries(p.translations[a.locale] ?? {}).map(([key, value]) => ({ key, value, outdated: false, market: null })) } : { resourceId: wanted, translatableContent: [], translations: () => [] } }
  const type = (names: string[]) => ({ inputFields: names.map((name) => ({ name })), enumValues: null }), choice = (names: string[]) => ({ enumValues: names.map((name) => ({ name, description: null })), inputFields: null })
  const TYPES: Record<string, Row> = { ProductUpdateInput: type(['title', 'descriptionHtml', 'tags', 'status', 'category', 'productType', 'vendor', 'templateSuffix', 'seo', 'handle']), ProductVariantsBulkInput: type(['price', 'compareAtPrice', 'taxable', 'barcode', 'inventoryPolicy', 'unitPriceMeasurement', 'inventoryItem']), InventoryItemInput: type(['sku', 'requiresShipping', 'harmonizedSystemCode', 'countryCodeOfOrigin', 'cost', 'tracked', 'measurement']), InventoryItemMeasurementInput: type(['weight', 'measurement']),
    ProductStatus: choice(['ACTIVE', 'DRAFT', 'ARCHIVED', 'UNLISTED']), CountryCode: choice(['IT', 'DE']), WeightUnit: choice(['KILOGRAMS', 'GRAMS']), UnitPriceMeasurementMeasuredUnit: choice(['ML', 'L']), ProductVariantInventoryPolicy: choice(['DENY', 'CONTINUE']) }
  const reads = (): Row => ({
    shop: { id: 'gid://shopify/Shop/1', name: 'Test store', currencyCode: 'EUR', ianaTimezone: 'Europe/Rome' }, shopLocales: locales, metafieldDefinitionTypes: [...new Set(definitions.map((d) => d.type.name))].map((name) => ({ name, category: 'TEXT' })),
    currentAppInstallation: { app: { id: 'gid://shopify/App/1' }, accessScopes: (options.scopes ?? SCOPES).map((handle) => ({ handle })) }, __type: (a: Row) => TYPES[a.name], metaobjectDefinitions: () => page([]), metafieldDefinitions: (a: Row) => page(definitions.filter((d) => d.ownerType === a.ownerType)),
    publications: () => page(publications.map((p) => ({ ...p, supportsFuturePublishing: true }))), nodes: (a: Row) => a.ids.map(node), node: (a: Row) => node(a.id), product: (a: Row) => (products.has(a.id) ? productRow(products.get(a.id)!) : null), productVariant: (a: Row) => node(a.id),
    translatableResourcesByIds: (a: Row) => page(a.resourceIds.map(translatable)), translatableResource: (a: Row) => translatable(a.resourceId), job: (a: Row) => ({ id: a.id, done: true }), productByIdentifier: () => null, files: () => page([]),
    locations: () => page([{ id: 'gid://shopify/Location/1', name: 'Shop', isActive: true }]),
  })
  const done = (rest: Row = {}) => ({ userErrors: [], ...rest })
  const setField = (ownerId: string, namespace: string, key: string, input: { type: string; value: string } | null) => { for (const p of products.values()) for (const owner of [p, ...p.variants]) if (owner.id === ownerId) { owner.metafields = input === null ? owner.metafields.filter((m) => m.namespace !== namespace || m.key !== key) : owner.metafields.some((m) => m.namespace === namespace && m.key === key) ? owner.metafields.map((m) => (m.namespace === namespace && m.key === key ? { ...m, ...input } : m)) : [...owner.metafields, { id: id('Metafield'), namespace, key, ...input }] } }
  const writes = (field: string): Row => {
    const all: Record<string, (a: Row) => Row> = {
      productUpdate: ({ product: { id: productId, seo, descriptionHtml, redirectNewHandle: _redirect, deleteConflictingConstrainedMetafields: _delete, ...rest } }) => { const p = products.get(productId)!; Object.assign(p, rest); if (seo) p.seo = { ...p.seo, ...seo }; if (descriptionHtml !== undefined) p.descriptionHtml = store.spells(descriptionHtml); return done({ product: { id: p.id } }) },
      productVariantsBulkUpdate: ({ productId, variants }) => { const p = products.get(productId)!; for (const { id: variantId, inventoryItem, ...rest } of variants) Object.assign(p.variants.find((v) => v.id === variantId)!, rest, inventoryItem?.sku ? { sku: inventoryItem.sku } : {}); return done({ productVariants: variants.map((v: Row) => ({ id: v.id })) }) },
      metafieldsSet: ({ metafields }) => { for (const m of metafields) setField(m.ownerId, m.namespace, m.key, { type: m.type, value: m.value }); return done({ metafields: metafields.map((m: Row) => ({ id: id('Metafield'), namespace: m.namespace, key: m.key })) }) },
      metafieldsDelete: ({ metafields }) => { for (const m of metafields) setField(m.ownerId, m.namespace, m.key, null); return done() },
      publishablePublish: ({ id: productId, input }) => { for (const p of input) products.get(productId)!.publications.set(p.publicationId, p.publishDate ?? null); return done() },
      publishableUnpublish: ({ id: productId, input }) => { for (const p of input) products.get(productId)!.publications.delete(p.publicationId); return done() },
      translationsRegister: ({ resourceId, translations }) => { const p = products.get(resourceId)!; for (const t of translations) (p.translations[t.locale] ??= {})[t.key] = t.value; return done() },
      translationsRemove: ({ resourceId, translationKeys, locales: from }) => { const p = products.get(resourceId)!; for (const l of from) for (const k of translationKeys) delete p.translations[l]?.[k]; return done() },
      fileUpdate: ({ files: changes }) => { for (const f of changes) { for (const p of f.referencesToAdd ?? []) products.get(p)!.media.push(f.id); for (const p of f.referencesToRemove ?? []) { const owner = products.get(p)!; owner.media = owner.media.filter((m) => m !== f.id) } if (f.alt !== undefined) files.get(f.id)!.alt = f.alt } return done({ files: changes.map((f: Row) => ({ id: f.id })) }) },
      productReorderMedia: ({ id: productId, moves }) => { const p = products.get(productId)!; for (const m of moves) { p.media = p.media.filter((x) => x !== m.id); p.media.splice(Number(m.newPosition), 0, m.id) } return { job: { id: id('Job') }, mediaUserErrors: [], userErrors: [] } },
    }
    if (!all[field]) throw new Error(`This made-up store has no ${field}`)
    return { [field]: all[field] }
  }
  return store
}
export type ShopWithProducts = ReturnType<typeof shopWithProducts>
