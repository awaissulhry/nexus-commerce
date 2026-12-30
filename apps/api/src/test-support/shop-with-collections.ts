/**
 * A made-up Shopify store that KEEPS its collections: what is made can be read back, changed, arranged, put on a sales channel, taken off and
 * deleted. It answers the texts of services/shopify/{collections.service,shop-door}.ts by the name of the operation, in the shapes of Admin
 * GraphQL 2026-07: products come in through sources, and Shopify brings them in and sorts them in jobs of its own (`jobSteps` looks until done).
 *
 * It can fail in the middle: no answer before or after it did it, a refusal of its own, a right that was not given, a job without an end.
 * `calls` holds every { query, variables } it got, so that a test run can be held against Shopify's own description.
 */
export type CollectionFault = 'lost-before' | 'lost-after' | 'refused' | 'denied' | 'throttled' | /** It does it, and answers with nothing in it. */ 'empty'
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
interface Product { id: string; title: string; status: string; vendor: string; productType: string; tags: string[]; prices: number[] }
interface Condition { id: string; kind: string; relation: string; matchType?: string; values?: string[]; amount?: string; currencyCode?: string }
interface Source { id: string; type: 'conditions' | 'collections'; title: string; shareable: boolean; app: string | null; matchType: string; conditions: Condition[]; selections: string[]; out: string[]; from: string[] }
interface Collection {
  id: string; title: string; handle: string; descriptionHtml: string; seo: { title: string | null; description: string | null }; sortOrder: string; image: { url: string; altText: string | null } | null; updatedAt: string
  sources: Source[]; /** The order by hand. */ order: string[]; on: Map<string, string | null>; words: Map<string, Map<string, { value: string; digest: string }>>
}
export const productGid = (n: number | string) => `gid://shopify/Product/${n}`
export const collectionGid = (n: number | string) => `gid://shopify/Collection/${n}`
export const publicationGid = (n: number | string) => `gid://shopify/Publication/${n}`
const RELATIONS: Record<string, string> = { productTag: 'ProductTag', productType: 'ProductType', productVendor: 'ProductVendor', productTitle: 'ProductTitle', variantPrice: 'VariantPrice' }
const ALIAS: Record<string, string> = { ProductTag: 'tagIs', ProductType: 'typeIs', ProductVendor: 'vendorIs', ProductTitle: 'titleIs', VariantPrice: 'priceIs' }

export function shopWithCollections(facts: { name: string; currency?: string; timezone?: string; language?: string; languages?: string[] }) {
  const products = new Map<string, Product>(), collections = new Map<string, Collection>()
  const calls: Array<{ query: string; variables: Record<string, Any> }> = []
  let next = 501, jobs = new Map<string, { left: number; work: () => void }>()
  const store = {
    products, collections, calls,
    channels: [] as Array<{ id: string; name: string | null; catalog: { __typename: string; title: string } | null }>,
    menus: [] as Array<{ title: string; items: Any[] }>, discounts: [] as Array<{ title: string; collections: string[]; type?: string }>,
    /** The next call of this operation fails like that. */
    fault: null as { op: string; how: CollectionFault } | null,
    /** The n-th call from now on fails like that, whichever it is; `stays`: and every call after it (Shopify is gone). */
    failAt: null as { call: number; how: CollectionFault; stays?: boolean; hit?: boolean } | null,
    /** Every read fails with these words until it is taken away. */
    readsFail: null as string | null,
    /** How often a job is looked at before it is done; Infinity = it has no end. */
    jobSteps: 1,
    /** Shopify's search does not know a collection yet that was made a moment ago. */
    searchKnows: true,
    /** Something that Shopify does otherwise than asked, right after a change. */
    twist: null as ((c: Collection) => void) | null,
    product(n: number, over: Partial<Product> = {}): Product {
      const p = { id: productGid(n), title: `Product ${n}`, status: 'ACTIVE', vendor: 'Brand', productType: 'Jacket', tags: [], prices: [50], ...over }
      products.set(p.id, p); return p
    },
    add(over: Partial<Collection> & { title: string; hand?: string[]; rules?: Array<Partial<Condition> & { kind: string }>; match?: string }): Collection {
      const id = over.id ?? collectionGid(next++)
      const { hand, rules, match, ...rest } = over
      const c: Collection = {
        id, handle: freeHandle(over.title), descriptionHtml: '', seo: { title: null, description: null }, sortOrder: rules ? 'BEST_SELLING' : 'MANUAL', image: null, updatedAt: '2026-12-01T10:00:00Z',
        sources: rules ? [source({ conditions: rules.map((r) => ({ id: `gid://shopify/CollectionSourceCondition/${next++}`, relation: 'EQUALS', matchType: 'ANY', ...r })) as Condition[], matchType: match ?? 'ALL' })] : hand ? [source({ selections: hand })] : [],
        order: hand ?? [], on: new Map(), words: new Map(), ...rest,
      }
      collections.set(id, c); return c
    },
    named: (title: string) => [...collections.values()].find((c) => c.title === title) ?? null,
    /** What the store holds, without the numbers that Shopify gives: two of them can be compared. */
    snapshot: () => [...collections.values()].map((c) => ({
      title: c.title, handle: c.handle, html: c.descriptionHtml, seo: c.seo, sort: c.sortOrder, products: members(c), hand: c.sources.flatMap((s) => s.selections).sort(), rules: c.sources.flatMap((s) => s.conditions.map(({ id: _id, ...rule }) => rule)),
      on: [...c.on], words: [...c.words].map(([language, words]) => [language, [...words].map(([key, w]) => [key, w.value])]).filter(([, words]) => words.length),
    })),
    members, changes: () => calls.map((c) => opOf(c.query)).filter((op) => WRITES[op]), of: (op: string) => calls.filter((c) => opOf(c.query) === op).map((c) => c.variables),
    reset() { products.clear(); collections.clear(); jobs.clear(); calls.length = 0; Object.assign(store, { channels: [], menus: [], discounts: [], fault: null, failAt: null, readsFail: null, jobSteps: 1, searchKnows: true, twist: null }) },
  }
  function source(over: Partial<Source>): Source { return { id: `gid://shopify/CollectionSource/${next++}`, type: 'conditions', title: 'Source', shareable: false, app: null, matchType: 'ALL', conditions: [], selections: [], out: [], from: [], ...over } }
  function freeHandle(title: string): string {
    const base = title.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    for (let n = 0; ; n += 1) { const handle = n ? `${base}-${n}` : base; if (![...collections.values()].some((c) => c.handle === handle)) return handle }
  }
  const opOf = (query: string) => /(?:query|mutation)\s+(\w+)/.exec(query)![1]
  const fits = (p: Product, c: Condition): boolean => {
    if (c.kind === 'VariantPrice') return p.prices.some((price) => ({ EQUALS: price === Number(c.amount), NOT_EQUALS: price !== Number(c.amount), GREATER_THAN: price > Number(c.amount), LESS_THAN: price < Number(c.amount) })[c.relation])
    if (!['ProductTag', 'ProductType', 'ProductVendor', 'ProductTitle'].includes(c.kind)) return false
    const one = (value: string) => {
      const wanted = value.toLowerCase()
      if (c.kind === 'ProductTag') return p.tags.some((t) => t.toLowerCase() === wanted) === (c.relation === 'TAGGED_WITH')
      const has = ({ ProductType: p.productType, ProductVendor: p.vendor, ProductTitle: p.title } as Record<string, string>)[c.kind].toLowerCase()
      return ({ EQUALS: has === wanted, NOT_EQUALS: has !== wanted, CONTAINS: has.includes(wanted), DOES_NOT_CONTAIN: !has.includes(wanted), STARTS_WITH: has.startsWith(wanted), ENDS_WITH: has.endsWith(wanted) } as Record<string, boolean>)[c.relation]
    }
    return c.matchType === 'ALL' ? c.values!.every(one) : c.values!.some(one)
  }
  function members(c: Collection): string[] {
    const inIt = [...products.values()].filter((p) => c.sources.some((s) => !s.out.includes(p.id) && (s.selections.includes(p.id) || (s.conditions.length > 0 && (s.matchType === 'ANY' ? s.conditions.some((x) => fits(p, x)) : s.conditions.every((x) => fits(p, x))))))).map((p) => p.id)
    if (c.sortOrder === 'ALPHA_ASC') return inIt.sort((a, b) => products.get(a)!.title.localeCompare(products.get(b)!.title))
    // Not where one would like them: a product that came in later stands in front.
    return c.sortOrder === 'MANUAL' ? [...inIt.filter((id) => !c.order.includes(id)).reverse(), ...c.order.filter((id) => inIt.includes(id))] : inIt.reverse()
  }
  const rawSource = (s: Source) => (s.type === 'collections'
    ? { __typename: 'CollectionSubCollectionsSource', id: s.id, title: s.title, app: null, collections: s.from.map((title) => ({ title })) }
    : {
      __typename: 'CollectionConditionsSource', id: s.id, title: s.title, app: s.app ? { title: s.app } : null, shareable: s.shareable, targetType: 'PRODUCTS',
      inclusion: {
        matchType: s.matchType, selections: { nodes: s.selections.slice(0, 1).map((id) => ({ product: { id } })) },
        conditions: s.conditions.map((c) => ({ __typename: `CollectionSourceInclusionCondition${c.kind}`, id: c.id, ...(ALIAS[c.kind] ? { [ALIAS[c.kind]]: c.relation } : {}), ...(c.kind === 'VariantPrice' ? { price: { amount: c.amount, currencyCode: c.currencyCode } } : ALIAS[c.kind] ? { each: c.matchType, values: c.values } : {}) })),
      },
      exclusion: s.out.length ? { conditions: [], selections: { nodes: [{ __typename: 'CollectionExclusionProductSelection' }] } } : null,
    })
  const raw = (c: Collection) => ({
    id: c.id, title: c.title, handle: c.handle, descriptionHtml: c.descriptionHtml, updatedAt: c.updatedAt, sortOrder: c.sortOrder, seo: c.seo, image: c.image, productsCount: { count: members(c).length, precision: 'EXACT' }, sources: c.sources.map(rawSource),
    resourcePublicationsV2: { nodes: [...c.on].map(([id, from]) => ({ isPublished: !from || Date.parse(from) <= Date.now(), publishDate: from ?? '2026-12-01T10:00:00Z', publication: { id } })) },
  })
  const paged = (rows: Any[], first: number, after: string | null) => { const from = after ? Number(after) : 0; return { nodes: rows.slice(from, from + first), pageInfo: { hasNextPage: from + first < rows.length, endCursor: rows.length ? String(from + first) : null } } }
  const conditionsOf = (list: Any[] = []): Condition[] => list.map((one) => {
    const [key] = Object.keys(one), body = one[key]
    return { id: `gid://shopify/CollectionSourceCondition/${next++}`, kind: RELATIONS[key], relation: body.relation, ...(key === 'variantPrice' ? { amount: Number(body.value.amount).toFixed(1), currencyCode: body.value.currencyCode } : { matchType: body.matchType, values: body.values }) }
  })
  const madeSource = ({ source: s }: Any): Source => source({ title: s.title, matchType: s.inclusion?.matchType ?? 'ALL', conditions: conditionsOf(s.inclusion?.conditions), selections: (s.inclusion?.selections ?? []).map((x: Any) => x.productId) })
  /** Shopify's own fingerprint of the words that a translation stands for. */
  const digest = (value: string) => `d:${value}`
  const ownWords = (c: Collection) => ({ title: c.title, body_html: c.descriptionHtml, handle: c.handle, meta_title: c.seo.title, meta_description: c.seo.description })
  const job = (work: () => void) => { const id = `gid://shopify/Job/${next++}`; jobs.set(id, { left: store.jobSteps, work }); return { id, done: false } }
  const wrong = (message: string) => ({ userErrors: [{ field: null, message }] })
  const missingOf = (list: Any[]) => list.map((x) => x.productId).find((id: string) => !products.has(id))

  const WRITES: Record<string, (v: Any) => Any> = {
    NexusCollectionCreate({ collection: i }) {
      const sources = (i.sources ?? []).map(madeSource)
      if (sources.some((s: Source) => s.selections.some((id) => !products.has(id)))) return { collectionCreate: { collection: null, ...wrong('Product does not exist') } }
      const c = store.add({ title: i.title, descriptionHtml: i.descriptionHtml ?? '', handle: i.handle ?? freeHandle(i.title), sortOrder: i.sortOrder ?? 'BEST_SELLING', seo: { title: i.seo?.title || null, description: i.seo?.description || null }, sources, updatedAt: '2026-12-30T10:00:00Z' })
      c.order = []
      return { collectionCreate: { collection: { id: c.id, handle: c.handle }, userErrors: [] } }
    },
    NexusCollectionUpdate({ collection: i }) {
      const c = collections.get(i.id)
      if (!c) return { collectionUpdate: { collection: null, job: null, ...wrong('Collection does not exist') } }
      const gone = missingOf([...(i.sourcesToUpdate ?? []).flatMap((s: Any) => s.condition.inclusion?.selectionsToAdd ?? []), ...(i.sourcesToCreate ?? []).flatMap((s: Any) => s.source.inclusion?.selections ?? [])])
      if (gone) return { collectionUpdate: { collection: null, job: null, ...wrong('Product does not exist') } }
      if (i.title !== undefined) c.title = i.title
      if (i.descriptionHtml !== undefined) c.descriptionHtml = i.descriptionHtml
      // A collection that sorts itself forgets the order that somebody gave it.
      if (i.sortOrder && i.sortOrder !== 'MANUAL') c.order = []
      if (i.sortOrder) c.sortOrder = i.sortOrder
      if (i.seo) c.seo = { title: i.seo.title || null, description: i.seo.description || null }
      const work = () => {
        for (const { condition } of i.sourcesToUpdate ?? []) {
          const s = c.sources.find((x) => x.id === condition.id)!, inclusion = condition.inclusion
          if (inclusion.matchType) s.matchType = inclusion.matchType
          s.conditions = [...s.conditions.filter((x) => !(inclusion.conditionsToDelete ?? []).includes(x.id)), ...conditionsOf(inclusion.conditionsToCreate)]
          const out = (inclusion.selectionsToRemove ?? []).map((x: Any) => x.productId)
          s.selections = [...s.selections.filter((id) => !out.includes(id)), ...(inclusion.selectionsToAdd ?? []).map((x: Any) => x.productId)]
          c.order = c.order.filter((id) => !out.includes(id))
        }
        c.sources.push(...(i.sourcesToCreate ?? []).map(madeSource))
        store.twist?.(c)
      }
      if (!i.sourcesToUpdate && !i.sourcesToCreate) { store.twist?.(c); return { collectionUpdate: { collection: { id: c.id }, job: null, userErrors: [] } } }
      return { collectionUpdate: { collection: { id: c.id }, job: job(work), userErrors: [] } }
    },
    NexusCollectionReorder({ id, moves }) {
      const c = collections.get(id)!
      if (c.sortOrder !== 'MANUAL') return { collectionReorderProducts: { job: null, ...wrong('Can\'t reorder products unless collection is manually sorted') } }
      if (moves.length > 250) return { collectionReorderProducts: { job: null, ...wrong('Too many moves') } }
      return { collectionReorderProducts: { job: job(() => {
        c.order = members(c)
        for (const { id: pid, newPosition } of moves) { c.order.splice(c.order.indexOf(pid), 1); c.order.splice(Number(newPosition), 0, pid) }
        store.twist?.(c)
      }), userErrors: [] } }
    },
    NexusCollectionDelete({ input }) { const there = collections.delete(input.id); return { collectionDelete: there ? { deletedCollectionId: input.id, userErrors: [] } : { deletedCollectionId: null, ...wrong('Collection does not exist') } } },
    NexusCollectionPublish({ id, input }) { for (const p of input) collections.get(id)!.on.set(p.publicationId, p.publishDate ?? null); return { publishablePublish: { userErrors: [] } } },
    NexusCollectionUnpublish({ id, input }) { for (const p of input) collections.get(id)!.on.delete(p.publicationId); return { publishableUnpublish: { userErrors: [] } } },
    NexusCollectionTranslate({ id, translations }) {
      const c = collections.get(id)!, own = ownWords(c) as Record<string, string | null>
      if (translations.some((t: Any) => !own[t.key] || t.translatableContentDigest !== digest(own[t.key]!))) return { translationsRegister: wrong('Translatable content hash is invalid') }
      for (const t of translations) c.words.set(t.locale, (c.words.get(t.locale) ?? new Map()).set(t.key, { value: t.value, digest: t.translatableContentDigest }))
      return { translationsRegister: { userErrors: [] } }
    },
    NexusCollectionUntranslate({ id, keys, locales }) { for (const l of locales) for (const k of keys) collections.get(id)!.words.get(l)?.delete(k); return { translationsRemove: { userErrors: [] } } },
  }
  const READS: Record<string, (v: Any) => Any> = {
    NexusShopFacts: () => ({
      shop: { name: facts.name, currencyCode: facts.currency ?? 'EUR', ianaTimezone: facts.timezone ?? 'Europe/Rome' },
      shopLocales: (facts.languages ?? [facts.language ?? 'it']).map((locale) => ({ locale, primary: locale === (facts.language ?? 'it'), published: true })),
    }),
    NexusShopSalesChannels: ({ after }) => ({ publications: paged(store.channels.map((c) => ({ id: c.id, catalog: c.catalog, channels: { nodes: c.name ? [{ name: c.name, app: { title: c.name } }] : [] } })), 40, after) }),
    NexusShopCollections: ({ ids }) => ({ nodes: ids.map((id: string) => (collections.has(id) ? raw(collections.get(id)!) : null)) }),
    NexusShopCollectionList({ first, after, query, sortKey, reverse }) {
      const title = /^title:"(.*)"$/.exec(query ?? '')?.[1]
      let rows = [...collections.values()].filter((c) => !query || (title !== undefined ? c.title.toLowerCase().includes(title.toLowerCase()) : `${c.title} ${c.descriptionHtml}`.toLowerCase().includes(query.toLowerCase())))
      if (query && !store.searchKnows) rows = rows.filter((c) => c.updatedAt < '2026-12-30')
      rows.sort((a, b) => (sortKey === 'ID' ? Number(a.id.split('/').pop()) - Number(b.id.split('/').pop()) : a.title.localeCompare(b.title)))
      return { collections: paged((reverse ? rows.reverse() : rows).map((c) => ({ id: c.id, title: c.title, handle: c.handle })), first, after) }
    },
    NexusShopCollectionAt: ({ handle }) => { const c = [...collections.values()].find((x) => x.handle === handle); return { collectionByIdentifier: c ? { id: c.id } : null } },
    NexusShopCollectionProducts: ({ id, first, after }) => { const c = collections.get(id); return { collection: c ? { products: paged(members(c).map((p) => { const { title, status } = products.get(p)!; return { id: p, title, status } }), first, after) } : null } },
    NexusShopCollectionByHand: ({ id, after }) => { const s = [...collections.values()].flatMap((c) => c.sources).find((x) => x.id === id); return { node: s ? { inclusion: { selections: paged(s.selections.map((p) => ({ product: { id: p } })), 250, after) } } : null } },
    NexusShopProductNames: ({ ids }) => ({ nodes: ids.map((id: string) => { const p = products.get(id); return p ? { id, title: p.title, status: p.status } : null }) }),
    NexusProductsForRules: ({ after }) => ({ products: paged([...products.values()].map(({ prices, ...p }) => ({ ...p, priceRangeV2: { minVariantPrice: { amount: String(Math.min(...prices)) }, maxVariantPrice: { amount: String(Math.max(...prices)) } } })), 100, after) }),
    NexusShopCollectionWords: ({ id, locale }) => {
      const c = collections.get(id), own = c ? ownWords(c) as Record<string, string | null> : {}
      return { translatableResource: c ? {
        translatableContent: Object.entries(own).filter(([, value]) => value).map(([key, value]) => ({ key, digest: digest(value!) })),
        translations: [...(c.words.get(locale) ?? [])].map(([key, t]) => ({ key, value: t.value, outdated: t.digest !== digest(own[key] ?? ''), market: null })),
      } : null }
    },
    NexusShopMenus: () => ({ menus: { nodes: store.menus, pageInfo: { hasNextPage: false } } }),
    NexusDiscountsOnCollections: ({ after }) => ({ discountNodes: paged(store.discounts.map((d) => ({ discount: { __typename: d.type ?? 'DiscountCodeBasic', title: d.title, customerGets: { items: { collections: { nodes: d.collections.map((id) => ({ id })) } } } } })), 10, after) }),
    NexusShopJob({ id }) { const it = jobs.get(id); if (!it) return { job: null }; it.left -= 1; if (it.left > 0) return { job: { id, done: false } }; jobs.delete(id); it.work(); return { job: { id, done: true } } },
  }
  const graphql = async (query: string, variables: Record<string, Any> = {}): Promise<Any> => {
    const op = opOf(query), given = JSON.parse(JSON.stringify(variables))
    calls.push({ query, variables: given })
    let how = store.fault?.op === op ? store.fault.how : null
    if (how) store.fault = null
    const at = store.failAt
    if (at?.hit && at.stays) how = 'lost-before'
    else if (at && !at.hit && (at.call -= 1) === 0) { at.hit = true; how = at.how }
    if (how === 'throttled') throw new Error('Throttled')
    if (how === 'denied') throw new Error('Access denied for this field. Required access: `write_products` access scope.')
    if (how === 'lost-before') throw new Error('Shopify request failed (HTTP 502). Retry after checking the account and request status.')
    const write = WRITES[op]
    if (!write && store.readsFail) throw new Error(store.readsFail)
    if (how === 'refused') return { [/\{\s*(\w+)/.exec(query.slice(query.indexOf(')') + 1))![1]]: wrong('Shopify says no to this.') }
    if (!write && !READS[op]) throw new Error(`The made-up store does not know ${op}`)
    const answer = structuredClone((write ?? READS[op])(given))
    // Whoever lost the answer cannot look at a job: it ends by itself.
    if (how === 'empty') { for (const [id, it] of jobs) { it.work(); jobs.delete(id) } return {} }
    if (how === 'lost-after') { for (const [id, it] of jobs) { it.work(); jobs.delete(id) } throw new Error('Shopify request failed (HTTP 502). Retry after checking the account and request status.') }
    return answer
  }
  return Object.assign(store, { graphql })
}
