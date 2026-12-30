/**
 * A made-up Shopify store that KEEPS its discounts: what is made can be read back, changed, ended, started again and deleted. It answers the
 * texts of services/shopify/{discounts.service,shop-door}.ts by the name of the operation, in the shapes of Admin GraphQL 2026-07, and it can
 * fail in the middle: no answer before or after it did it, a refusal of its own, a right that was not given.
 *
 * `calls` holds every { query, variables } it got, so that a test run can be held against Shopify's own description.
 */
export type ShopFault = 'lost-after' | 'lost-before' | 'denied' | 'refused' | 'empty'
interface Discount {
  n: number; auto: boolean; type: 'Basic' | 'FreeShipping' | 'Bxgy' | 'App'; title: string; code: string | null; codes: number; startsAt: string; endsAt: string | null; createdAt: string; usageLimit: number | null; once: boolean
  percentage: number | null; amount: { amount: string; each: boolean } | null; products: string[] | null; collections: string[] | null; variants: number
  subtotal: string | null; quantity: string | null; combines: { productDiscounts: boolean; orderDiscounts: boolean; shippingDiscounts: boolean }; countries: string[] | null; restOfWorld: boolean; maxShipping: string | null
  used: number; sales: string; context: string; /** Ended by hand in a store where only "Activate" brings it back. */ off: boolean
}
interface Item { id: string; title: string; handle?: string; products?: string[] }

export function shopWithDiscounts(facts: { name: string; currency?: string; timezone?: string; language?: string }) {
  const discounts = new Map<number, Discount>()
  const calls: Array<{ query: string; variables: Record<string, any> }> = []
  const store = {
    products: [] as Item[], collections: [] as Item[], calls, discounts,
    /** The next call of this operation fails like that; `reads`: every read fails until it is taken away. */
    fault: null as { op: string; how: ShopFault } | null, reads: false,
    /** Does a new last day alone bring an ended code back? Shopify does not say it. */
    daysBringBack: true,
    /** Something that Shopify does otherwise than asked, once. */
    twist: null as ((d: Discount) => void) | null,
    add(over: Partial<Discount> & { title: string }): Discount {
      const n = next++
      const row: Discount = {
        n, auto: false, type: 'Basic', code: over.auto ? null : over.title, codes: 1, startsAt: '2026-12-01T00:00:00Z', endsAt: null, createdAt: now().toISOString(), usageLimit: null, once: false, percentage: null, amount: null, products: null, collections: null, variants: 0,
        subtotal: null, quantity: null, combines: { productDiscounts: false, orderDiscounts: false, shippingDiscounts: false }, countries: null, restOfWorld: false, maxShipping: null, used: 0, sales: '0.0', context: 'DiscountBuyerSelectionAll', off: false, ...over,
      }
      discounts.set(n, row)
      return row
    },
    byCode: (code: string) => [...discounts.values()].find((d) => d.code?.toLowerCase() === code.toLowerCase()) ?? null,
    changes: () => calls.filter((c) => /^\s*mutation/.test(c.query)).map((c) => opOf(c.query)),
    reset() { discounts.clear(); calls.length = 0; store.fault = null; store.reads = false; store.daysBringBack = true; store.twist = null; next = 9_000_001 },
  }
  let next = 9_000_001
  const now = () => new Date()
  const opOf = (query: string) => /(?:query|mutation)\s+(\w+)/.exec(query)![1]
  const status = (d: Discount) => (d.off || (d.endsAt && new Date(d.endsAt) <= now()) ? 'EXPIRED' : new Date(d.startsAt) > now() ? 'SCHEDULED' : 'ACTIVE')
  const named = (ids: string[], all: Item[]) => ids.flatMap((id) => all.filter((i) => i.id === id).map(({ id: i, title }) => ({ id: i, title })))
  const cut = (query: string, what: string) => Number(new RegExp(`${what}\\(first: (\\d+)`).exec(query)?.[1] ?? 250)
  function shape(d: Discount, query: string) {
    const list = (ids: string[], all: Item[], max: number) => ({ nodes: named(ids, all).slice(0, max), pageInfo: { hasNextPage: ids.length > max } })
    return {
      __typename: `Discount${d.auto ? 'Automatic' : 'Code'}${d.type}`, title: d.title, status: status(d), startsAt: d.startsAt, endsAt: d.endsAt, createdAt: d.createdAt, asyncUsageCount: d.used,
      discountClasses: [d.type === 'FreeShipping' ? 'SHIPPING' : d.type === 'Bxgy' || d.products || d.collections || d.variants ? 'PRODUCT' : 'ORDER'], context: { __typename: d.context }, combinesWith: d.combines,
      ...(d.auto ? {} : { appliesOncePerCustomer: d.once, usageLimit: d.usageLimit, codes: { nodes: [{ code: d.code }] }, codesCount: { count: d.codes }, totalSales: { amount: d.sales } }),
      minimumRequirement: d.subtotal ? { __typename: 'DiscountMinimumSubtotal', greaterThanOrEqualToSubtotal: { amount: d.subtotal } } : d.quantity ? { __typename: 'DiscountMinimumQuantity', greaterThanOrEqualToQuantity: d.quantity } : null,
      ...(d.type === 'Basic' ? {
        customerGets: {
          value: d.amount ? { __typename: 'DiscountAmount', appliesOnEachItem: d.amount.each, amount: { amount: d.amount.amount } } : { __typename: 'DiscountPercentage', percentage: d.percentage },
          items: d.products || d.variants ? { __typename: 'DiscountProducts', products: list(d.products ?? [], store.products, cut(query, 'products')), productVariants: { nodes: d.variants ? [{ id: 'gid://shopify/ProductVariant/1' }] : [] } }
            : d.collections ? { __typename: 'DiscountCollections', collections: list(d.collections, store.collections, cut(query, 'collections')) } : { __typename: 'AllDiscountItems' },
        },
      } : {}),
      ...(d.type === 'FreeShipping' ? { maximumShippingPrice: d.maxShipping ? { amount: d.maxShipping } : null, destinationSelection: d.countries ? { __typename: 'DiscountCountries', countries: d.countries, includeRestOfWorld: d.restOfWorld } : { __typename: 'DiscountCountryAll' } } : {}),
    }
  }
  const no = (message: string, code: string, field = ['basicCodeDiscount']) => ({ codeDiscountNode: null, userErrors: [{ field, message, code }] })
  const done = (d: Discount, query: string) => ({ codeDiscountNode: { id: `gid://shopify/DiscountCodeNode/${d.n}`, codeDiscount: shape(d, query) }, userErrors: [] })
  const move = (had: string[] | null, add: string[] = [], remove: string[] = []) => [...new Set([...(had ?? []).filter((id) => !remove.includes(id)), ...add])]

  /** Writes what the input names, or says why not. As Shopify: what is left out stays. */
  function write(d: Discount, input: any): ReturnType<typeof no> | null {
    if (input.startsAt !== undefined) d.startsAt = new Date(input.startsAt).toISOString()
    if (input.endsAt !== undefined) { d.endsAt = input.endsAt && new Date(input.endsAt).toISOString(); if (store.daysBringBack) d.off = false }
    if (d.endsAt && d.endsAt <= d.startsAt) return no('Ends at must be after Starts at.', 'END_DATE_BEFORE_START_DATE')
    if (input.usageLimit !== undefined) d.usageLimit = input.usageLimit
    if (input.appliesOncePerCustomer !== undefined) d.once = input.appliesOncePerCustomer
    if (input.combinesWith) d.combines = { ...d.combines, ...input.combinesWith }
    if (d.type === 'FreeShipping' && d.combines.shippingDiscounts) return no('The combinesWith settings are not valid for the discount class.', 'INVALID_COMBINES_WITH_FOR_DISCOUNT_CLASS')
    const { subtotal, quantity } = input.minimumRequirement ?? {}
    if (subtotal) d.subtotal = subtotal.greaterThanOrEqualToSubtotal
    if (quantity) d.quantity = quantity.greaterThanOrEqualToQuantity
    if (d.subtotal && d.quantity) return no('Specify a minimum subtotal or a quantity, but not both.', 'MINIMUM_SUBTOTAL_AND_QUANTITY_RANGE_BOTH_PRESENT')
    const { value, items } = input.customerGets ?? {}
    if (value?.percentage !== undefined) { if (value.percentage < 0 || value.percentage > 1) return no('Value must be between 0.0 and 1.0', 'VALUE_OUTSIDE_RANGE'); d.percentage = value.percentage; d.amount = null }
    if (value?.discountAmount) { d.amount = { amount: value.discountAmount.amount, each: value.discountAmount.appliesOnEachItem }; d.percentage = null }
    if (items?.all) { d.products = null; d.collections = null; d.variants = 0 }
    if (items?.products) d.products = move(d.products, items.products.productsToAdd, items.products.productsToRemove)
    if (items?.collections) d.collections = move(d.collections, items.collections.add, items.collections.remove)
    if (d.products && d.collections) return no('Products and collections cannot both be set.', 'CONFLICT')
    if (input.destination?.all) { d.countries = null; d.restOfWorld = false }
    // Left out it is false: that is its default at Shopify.
    if (input.destination?.countries) d.restOfWorld = input.destination.countries.includeRestOfWorld ?? false
    if (input.destination?.countries) d.countries = move(d.countries, input.destination.countries.add, input.destination.countries.remove)
    store.twist?.(d); store.twist = null
    return null
  }
  const target = (variables: any) => discounts.get(Number(String(variables.id).split('/').pop()))
  const missing = no('Discount does not exist', 'INVALID', ['id'])
  function create(type: Discount['type'], input: any, query: string) {
    if (store.byCode(input.code)) return no('Code must be unique. Please try a different code.', 'TAKEN', ['basicCodeDiscount', 'code'])
    if (input.context?.all !== 'ALL') return no('Context can’t be blank', 'BLANK')
    const row = store.add({ title: input.title, code: input.code, type })
    const wrong = write(row, input)
    if (wrong) discounts.delete(row.n)
    return wrong ?? done(row, query)
  }
  function update(variables: any, query: string) {
    const row = target(variables)
    if (!row) return missing
    const wrong = write({ ...row }, variables.input)
    return wrong ?? (write(row, variables.input), done(row, query))
  }
  function list({ first = 100, after, query }: any, text: string) {
    const words = [...String(query ?? '').matchAll(/(?:^|[\s(])([\p{L}\p{N}_-]+)\*/gu)].map((m) => m[1].toLowerCase())
    const wants = /status:(\S+)/.exec(query ?? '')?.[1].replace(')', '').split(','), method = /method:(\w+)/.exec(query ?? '')?.[1]
    const rows = [...discounts.values()].sort((a, b) => b.n - a.n).filter((d) => (!wants || wants.includes(status(d).toLowerCase())) && (!method || (method === 'automatic') === d.auto) && words.every((w) => d.title.toLowerCase().split(/\s+/).some((t) => t.startsWith(w))))
    const from = after ? Number(after) : 0, page = rows.slice(from, from + first)
    return { discountNodes: { nodes: page.map((d) => ({ id: `gid://shopify/DiscountNode/${d.n}`, discount: shape(d, text) })), pageInfo: { hasNextPage: from + first < rows.length, endCursor: page.length ? String(from + page.length) : null } }, discountNodesCount: { count: rows.length } }
  }
  const answers: Record<string, (variables: any, query: string) => unknown> = {
    NexusShopFacts: () => ({ shop: { name: facts.name, currencyCode: facts.currency ?? 'EUR', ianaTimezone: facts.timezone ?? 'Europe/Rome' }, shopLocales: [{ locale: facts.language ?? 'it', primary: true, published: true }] }),
    NexusShopDiscounts: list,
    NexusDiscountsThatCount: list,
    NexusDiscountsNamed: ({ ids }, q) => ({ nodes: (ids as string[]).map((id) => { const d = target({ id }); return d ? { id: `gid://shopify/DiscountNode/${d.n}`, discount: shape(d, q) } : null }) }),
    NexusShopDiscountByCode: ({ code }, q) => { const d = store.byCode(code); return { codeDiscountNodeByCode: d ? { id: `gid://shopify/DiscountCodeNode/${d.n}`, codeDiscount: shape(d, q) } : null } },
    NexusShopDiscount: (v, q) => { const d = target(v); return { discountNode: d ? { id: `gid://shopify/DiscountNode/${d.n}`, discount: shape(d, q) } : null } },
    NexusCollectionsNamed: ({ query }) => ({ collections: { nodes: store.collections.filter((c) => [...String(query).matchAll(/"((?:[^"\\]|\\.)*)"/g)].some((m) => c.title.toLowerCase().includes(m[1].toLowerCase()) || c.handle === m[1])).map(({ id, title, handle }) => ({ id, title, handle })) } }),
    NexusCollectionProducts: ({ id }) => { const c = store.collections.find((x) => x.id === id); return { collection: c ? { products: { nodes: (c.products ?? []).map((p) => ({ id: p })), pageInfo: { hasNextPage: false, endCursor: null } } } : null } },
    NexusNamedNodes: ({ ids }) => ({ nodes: (ids as string[]).map((id) => [...store.products, ...store.collections].find((p) => p.id === id) ?? null) }),
    NexusCodeCreate: ({ input }, q) => ({ discountCodeBasicCreate: create('Basic', input, q) }),
    NexusShippingCodeCreate: ({ input }, q) => ({ discountCodeFreeShippingCreate: create('FreeShipping', input, q) }),
    NexusCodeUpdate: (v, q) => ({ discountCodeBasicUpdate: update(v, q) }),
    NexusShippingCodeUpdate: (v, q) => ({ discountCodeFreeShippingUpdate: update(v, q) }),
    NexusBuyGetCodeDays: (v, q) => ({ discountCodeBxgyUpdate: update(v, q) }),
    NexusCodeActivate: (v, q) => { const d = target(v); if (d) { d.off = false; d.endsAt = null; if (new Date(d.startsAt) > now()) d.startsAt = now().toISOString() } return { discountCodeActivate: d ? done(d, q) : missing } },
    NexusCodeDeactivate: (v, q) => { const d = target(v); if (d) { d.endsAt = now().toISOString(); d.off = !store.daysBringBack } return { discountCodeDeactivate: d ? done(d, q) : missing } },
    NexusCodeDelete: (v) => { const d = target(v); if (d) discounts.delete(d.n); return { discountCodeDelete: d ? { deletedCodeDiscountId: String(v.id), userErrors: [] } : { deletedCodeDiscountId: null, userErrors: missing.userErrors } } },
  }
  const LOST = 'Shopify request failed (HTTP 502). Retry after checking the account and request status.'
  async function graphql(query: string, variables: Record<string, unknown> = {}): Promise<any> {
    calls.push(JSON.parse(JSON.stringify({ query, variables })))
    const op = opOf(query), answer = answers[op]
    if (!answer) throw new Error(`The made-up store does not know ${op}`)
    if (store.reads && query.trimStart().startsWith('query')) throw new Error(LOST)
    const how = store.fault?.op === op ? store.fault.how : null
    if (how) store.fault = null
    if (how === 'lost-before') throw new Error(LOST)
    if (how === 'denied') throw new Error('Access denied for this field. Required access: `write_discounts` access scope.')
    const field = /\{\s*(\w+)/.exec(query)![1]
    if (how === 'refused') return { [field]: { codeDiscountNode: null, userErrors: [{ field: null, message: 'Unexpected internal error happened.', code: 'INTERNAL_ERROR' }] } }
    const said = answer(variables, query)
    if (how === 'lost-after') throw new Error(LOST)
    return how === 'empty' ? { [field]: null } : said
  }
  return Object.assign(store, { graphql })
}
