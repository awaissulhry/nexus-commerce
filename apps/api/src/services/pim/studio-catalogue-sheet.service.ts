/**
 * Bulk Operations API-2 — ONE sheet read for many families, Shared product scope: `GET /api/products/studio/sheet`
 * (contract C2, `docs/bulk-operations/BUILD-SPEC.md` §2).
 *
 * It is the studio's own read (`readStudioFamilies`, the code path the product studio reads one family through), handed
 * a PAGE of family roots: the same `StudioSheet` rows, columns and cells, so the shared sheet surface, its column factory
 * and its save doors work unchanged. What this file adds is only what a sheet of many families needs:
 *
 *   paging     — families per page (1–100), a family never split; `rootIds` reads exact families back (≤ 200);
 *   filters    — search (a family by its root's or a child's SKU, name, GTIN or EAN), status, product types, brands, and
 *                the two tile filters (no base price, missing required); PAGE-2b: listed on a channel × market (or not),
 *                a base price range, and stock (in · low · out, the products list's own rule and roll-up);
 *   totals     — the page subtitle's and tiles' counts, over every page of the current filters (server-stated, never
 *                counted from the rows a client happens to hold);
 *   columns=   — the keys asked for (identity always); an unknown key is named in `meta.droppedKeys`;
 *   Stock, FBA — one batched stock read for the page (own warehouses; Amazon's FBA units), never `Product.totalStock`;
 *   rights     — cost and margin columns leave the answer when the caller may not see them (`meta.withheldColumns`),
 *                before any encoding, so the pooled wire cannot carry them (P3 P2-8);
 *   never bulk — SKU, identity codes, product type, fulfilment, variation theme and FBA come back read only, with the
 *                reason (C9, lead 2026-12-08): bulk-save still has studio paths for some, so the read is the guard.
 *
 * Workspace: only `prisma` from `db.ts`, inside one read transaction (the studio read joins it).
 */
import type { Prisma } from '@prisma/client'
import { FIELDS } from '@nexus/shared/permissions'
import { RESTRICTED_FIELDS } from '../../lib/auth/financial-fields.js'
import { inDatabaseReadTransaction } from '../../lib/database-context.js'
import { withCachedSchemas } from './cached-schema-context.js'
import { normalizeLanguage } from './content-language.js'
import { completenessFor, familyRootWhere, pageFamilyRoots, type SheetCellValue } from './sheet-rows.service.js'
import { GLOBAL_CHANNELS, VARIATION_THEME_KEY } from './sheet-columns.service.js'
import { readStudioFamilies, type StudioSheet } from './studio-sheet.service.js'
import { channelCategoryField } from './mapping/category-mapping.service.js'
import { AMAZON_FULFILMENT_KEY } from './channel-specs/amazon.js'
import { channelLabel } from '@nexus/shared/channel-label'
import { resolveChannelConnectionId } from '../connection-resolver.service.js'

export const CATALOGUE_MAX_LIMIT = 100
export const CATALOGUE_MAX_ROOT_IDS = 200
/** `Product.status` (a Nexus-only catalog status; channels change through Publish). */
export const PRODUCT_STATUSES = ['ACTIVE', 'DRAFT', 'INACTIVE']
/** The products list's stock levels (`stockMatches`). */
export const STOCK_LEVELS: readonly string[] = ['in', 'low', 'out']

export const LISTED_FILTERS = ['yes', 'no', 'waiting', 'blocked'] as const
export type ListedFilter = (typeof LISTED_FILTERS)[number]

export interface CatalogueSheetQuery {
  market: string
  /** One channel × market (API-3): `AMAZON`, `EBAY`, `SHOPIFY`, `ETSY`… Absent = the Shared product scope. */
  channel?: string
  /** The channel account (one account at a time); absent = the channel's primary account, as the studio resolves it. */
  accountId?: string
  /**
   * Channel scope: families with (`yes`) or without (`no`) a main listing on this channel × market × account, with one that waits for
   * Publish (`waiting`), or with a member that cannot be published (`blocked`, needs `locale`): the four tiles, by the rules they count with.
   */
  listed?: ListedFilter
  /**
   * Channel scope: families with a row that sells here at the base price (`yes`), or at a price of its own (`no`). The Matrix's rule
   * (`resolvePriceCell`): a price that a formula makes is neither.
   */
  priceFollows?: 'yes' | 'no'
  locale?: string
  /** Families per page: 1 to 100 (default 25). A family is never split across pages. */
  page?: number
  limit?: number
  /** Finds a family when its root OR one of its variations matches by SKU, name, GTIN or EAN (case-insensitive). */
  search?: string
  status?: string
  productTypes?: string[]
  brands?: string[]
  /** Tile "No base price": families with a row that sells (a variation, or a product without variations) priced 0. */
  basePrice?: 'none'
  /** Tile "Missing required": families with a row whose Shared readiness misses a required value (needs `locale`). */
  readiness?: 'missing'
  /**
   * Shared product scope (PAGE-2b): families with (`listed: true`) or without (`false`) a main listing on this channel ×
   * market, on any account. Several: listed on ANY of the `true` ones, and on NONE of the `false` ones.
   */
  listedOn?: Array<{ channel: string; market: string; listed: boolean }>
  /** A base price range, inclusive (PAGE-2b): families with the root or any variation priced in it. */
  priceMin?: number
  priceMax?: number
  /**
   * Stock (PAGE-2b): families whose stock is in one of these levels — the products list's own rule (`stockMatches`: in
   * > 0, low up to the product's own limit, out ≤ 0) over the family's own pieces (`stockFacts`). Read only.
   */
  stock?: Array<'in' | 'low' | 'out'>
  /** Read exactly these families back (≤ 200): after a lost answer, or the rows a save touched. Page and filters are ignored. */
  rootIds?: string[]
  /** The column keys wanted. Identity always comes. Absent = every column. */
  columns?: string[]
  /** `products.price.edit`: without it the price cells are held with the reason (and the studio's Amazon offer rule applies). */
  canEditPrice: boolean
  /** `pricing.costs.edit`: without it the Cost cells are held with the reason (seeing them is `financials.costs.view`). */
  canEditCost?: boolean
  /** May the caller see a value gated by this permission? The response filter's own rule: `financials.view` or the grain. */
  canSee: (permission: string) => boolean
}

/** The page subtitle's and tiles' counts, in FAMILIES, over every page of the current filters. */
export type CatalogueTotals = { families: number; variants: number } & (
  /** Shared product tiles: Products · Missing required · No base price · Inactive. */
  | { scope: 'master'; missingRequired: number; noBasePrice: number; inactive: number }
  /** Channel × market tiles: Listed here · Not listed here · Waiting for Publish · Blocked. */
  | { scope: 'channel'; listedHere: number; notListedHere: number; waitingForPublish: number; blocked: number })

/** A column the caller may not see: it is not in the answer at all; the page says who may (P3 P2-8). */
export interface WithheldColumn { key: string; label: string; permission: string }

export interface CatalogueSheet extends Omit<StudioSheet, 'family' | 'meta'> {
  meta: StudioSheet['meta'] & {
    withheldColumns: WithheldColumn[]
    /** Plain lines the page shows as they are (e.g. the Shopify view's stored values). */
    notes: string[]
    /** Shopify scope only: `false` — the view shows what Nexus holds; no live Shopify read runs from a page (lead 12-08). */
    shopifyLive?: false
  }
  /** The families on this page, in page order (each one's rows follow in `rows`: root first, then its variations by SKU). */
  families: StudioSheet['family'][]
  page: { page: number; limit: number; families: number; rows: number }
  /** `null` on a `rootIds` read-back: nothing was counted. */
  totals: CatalogueTotals | null
  /** `rootIds` that are no live product (deleted or unknown): named, never silently dropped. */
  missingRootIds: string[]
}

export class CatalogueSheetQueryError extends Error {
  readonly statusCode = 400
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'CatalogueSheetQueryError'
  }
}

/** Never changed from a sheet of many products (C9): the read hands them back read only, with this reason. */
export const NEVER_IN_BULK = 'Not changed in bulk. Open the product to change it.'
const NEVER_IN_BULK_KEYS = new Set(['sku', 'gtin', 'ean', 'upc', 'productType', 'fulfillmentMethod', VARIATION_THEME_KEY])
/** Held for a caller without the right (P1 §3.1): the cells show, with the reason, and never take a value. */
export const NEEDS_PRICE_EDIT = "You need 'Price edit' to change prices."
export const NEEDS_COST_EDIT = "You need 'Cost edit' to change costs."
const PRICE_KEYS = ['basePrice', 'minPrice', 'maxPrice']
const COST_KEYS = ['costPrice']
/** Channel scope (D6): a row with no main listing on the coordinate takes no value — typing never starts a draft listing here. */
export const notListedHere = (channel: string, market: string) => `Not listed on ${channelLabel(channel)} · ${market}. Use Publish… to start listings.`
/** D13 — on day one a channel view shows the listing's quantity, buffer and status read only. */
export const STOCK_READ_ONLY_HERE = 'Read only here for now. Open the product to change the quantity or the buffer.'
export const LISTING_STATUS_HERE = 'The listing status changes with Publish… (Status).'
/** Channel never-write columns (C9): the channel's category (its product type), fulfilment, and the channel's own ids. */
const CHANNEL_NEVER_KEYS = ['listing_asin', 'listing_item_id', AMAZON_FULFILMENT_KEY]
const D13_STOCK_KEYS = ['stock_mode', 'stock_qty', 'stock_buffer']
/** Shopify (lead ruling 12-08, A): no live Shopify read from a page. A Shopify field with no value stored in Nexus is held. */
export const SHOPIFY_STORED_NOTE = "Shopify values are what Nexus holds. Open a product's studio to see Shopify's live values."
export const SHOPIFY_LIVE_ONLY = "Shown live only in the product's studio."
/** The old stock column: the stale `Product.totalStock`. The Stock column (own warehouses) replaces it here. */
const STALE_STOCK_KEY = 'totalStock'

/** `Product.basePrice` is required (0 when none was set). A family row with variations sells nothing, so its price is not asked. */
const NO_BASE_PRICE = {
  OR: [
    { basePrice: { lte: 0 }, children: { none: { deletedAt: null } } },
    { children: { some: { deletedAt: null, basePrice: { lte: 0 } } } },
  ],
}
const missingRequired = (language: string) => {
  const index = { readinessIndex: { some: { channel: null, language, missing: { array_contains: [{ requiredEmpty: true }] } } } }
  return { OR: [index, { children: { some: { deletedAt: null, ...index } } }] }
}

function checkQuery(q: CatalogueSheetQuery): { page: number; limit: number } {
  const page = q.page ?? 1
  const limit = q.limit ?? 25
  if (!Number.isInteger(page) || page < 1) throw new CatalogueSheetQueryError('invalid_page', 'page must be a positive whole number')
  if (!Number.isInteger(limit) || limit < 1 || limit > CATALOGUE_MAX_LIMIT) throw new CatalogueSheetQueryError('invalid_limit', `limit must be between 1 and ${CATALOGUE_MAX_LIMIT} families`)
  if ((q.rootIds?.length ?? 0) > CATALOGUE_MAX_ROOT_IDS) throw new CatalogueSheetQueryError('too_many_root_ids', `rootIds takes at most ${CATALOGUE_MAX_ROOT_IDS} families (got ${q.rootIds!.length})`)
  if (q.readiness === 'missing' && !q.locale) throw new CatalogueSheetQueryError('locale_required', 'readiness=missing needs locale= (the language whose Shared readiness is read)')
  if (q.listed === 'blocked' && !q.locale) throw new CatalogueSheetQueryError('locale_required', 'listed=blocked needs locale= (the language whose readiness is read)')
  if (q.status && !PRODUCT_STATUSES.includes(q.status)) throw new CatalogueSheetQueryError('invalid_filter', `status takes ${PRODUCT_STATUSES.join(', ')}`)
  if (!q.channel && (q.listed || q.accountId || q.priceFollows)) throw new CatalogueSheetQueryError('channel_required', 'listed=, priceFollows= and accountId= need channel=')
  if (q.channel && (q.basePrice || q.readiness)) throw new CatalogueSheetQueryError('invalid_filter', 'basePrice= and readiness= are Shared product filters')
  if (q.channel && q.listedOn?.length) throw new CatalogueSheetQueryError('invalid_filter', 'listedOn= is a Shared product filter (a channel view takes listed=)')
  for (const bound of [q.priceMin, q.priceMax]) {
    if (bound !== undefined && (!Number.isFinite(bound) || bound < 0)) throw new CatalogueSheetQueryError('invalid_filter', 'priceMin and priceMax take a price of 0 or more')
  }
  if (q.priceMin !== undefined && q.priceMax !== undefined && q.priceMin > q.priceMax) throw new CatalogueSheetQueryError('invalid_filter', 'priceMin is above priceMax')
  if (q.stock?.some((level) => !STOCK_LEVELS.includes(level))) throw new CatalogueSheetQueryError('invalid_filter', `stock takes ${STOCK_LEVELS.join(', ')}`)
  return { page, limit }
}

export async function getCatalogueSheet(q: CatalogueSheetQuery): Promise<CatalogueSheet> {
  const started = Date.now()
  const { page, limit } = checkQuery(q)
  const { default: prisma } = await import('../../db.js')
  return withCachedSchemas(() => inDatabaseReadTransaction(prisma, async () => {
    const phases: Record<string, number> = {}
    let t = Date.now()
    const mark = (name: string) => { const now = Date.now(); phases[name] = now - t; t = now }

    // ── 1. which families ─────────────────────────────────────────
    const readBack = q.rootIds !== undefined
    const channel = q.channel ? q.channel.toUpperCase() : null
    // The account the studio would read (its own resolver): the listings counted and filtered are that account's.
    const connectionId = channel ? await resolveChannelConnectionId(channel, q.accountId) : null
    // The listings' own market: one catalogue channels (Shopify, Etsy…) list on GLOBAL whatever market the page names.
    const listingMarket = channel ? coordinateMarket(channel, q.market) : null
    const here = channel ? listedHere(channel, listingMarket!, connectionId) : null
    const where: { AND: Record<string, unknown>[] } = {
      AND: [
        familyRootWhere({ search: q.search, searchIn: 'members', status: q.status, productTypes: q.productTypes, brands: q.brands }),
        ...(q.basePrice === 'none' ? [NO_BASE_PRICE] : []),
        ...(q.readiness === 'missing' ? [missingRequired(normalizeLanguage(q.locale!))] : []),
        ...(here && q.listed === 'yes' ? [here] : here && q.listed === 'no' ? [{ NOT: here }] : []),
        ...(channel && q.listed === 'waiting' ? [waitingHere({ channel, market: listingMarket!, connectionId })] : []),
        ...(channel && q.listed === 'blocked' ? [blockedHere({ channel, market: listingMarket!, connectionId, language: normalizeLanguage(q.locale!) })] : []),
        ...(channel && q.priceFollows ? [priceFollowsHere({ channel, market: listingMarket!, connectionId }, q.priceFollows === 'yes')] : []),
        ...listedOnWhere(q.listedOn),
        ...priceRangeWhere(q.priceMin, q.priceMax),
      ],
    }
    // Stock: the products list's own numbers and rule, over the families the other filters leave (one query for them all).
    if (!readBack && q.stock?.length) {
      const { stockFacts, stockMatches } = await import('../products/list-products.service.js')
      const candidates = await prisma.product.findMany({ where: where as Prisma.ProductWhereInput, select: { id: true, lowStockThreshold: true } })
      const facts = await stockFacts(candidates.map((c) => c.id))
      const levels = [...q.stock]
      where.AND.push({ id: { in: candidates.filter((c) => stockMatches(facts.get(c.id)!, { levels }, c.lowStockThreshold)).map((c) => c.id) } })
      mark('stock-filter')
    }
    const { total, rootIds } = readBack
      ? await readBackRoots(prisma, q.rootIds!)
      : await pageFamilyRoots({ where, page, limit })
    mark('roots')

    // ── 2. the studio read of those families ──────────────────────
    const wanted = q.columns ? new Set(q.columns) : null
    const sheet = await readStudioFamilies(channel
      // A channel's stock cells are the Matrix's (one prefetch for the page, API-3); its mapping as the studio shows it.
      ? { rootIds, scope: 'channel', channel, accountId: q.accountId, market: q.market, locale: q.locale, canEditPrice: q.canEditPrice, stockCells: true }
      : { rootIds, scope: 'master', market: q.market, locale: q.locale, canEditPrice: q.canEditPrice, catalogStatus: wanted?.has('status') ?? false })
    mark('read')
    if (channel) {
      // Main listing only on day one (aliases later, P1 §3.2): each family keeps its main-listing rows and group.
      for (const block of sheet.families) {
        block.rows = block.rows.filter((row) => row.aliasId === null)
        block.aliases = block.aliases.filter((group) => group.id === null)
      }
    }

    // ── 3. Stock and FBA on the Shared scope: one stock read for the page ──
    const rows = sheet.families.flatMap((f) => f.rows)
    const stock = await import('./studio-stock.js')
    const stockKeys = channel ? [] : [stock.STOCK_OWN_KEY, stock.STOCK_FBA_KEY]
    const stockWanted = !channel && (!wanted || stockKeys.some((key) => wanted.has(key)))
    if (stockWanted) await stock.attachSharedStock(rows)
    mark('stock')

    // ── 4. the columns this caller gets ───────────────────────────
    const place = sheet.columns.find((c) => c.key === STALE_STOCK_KEY) ?? sheet.columns.find((c) => c.groupKey === 'sheet:offer') ?? { group: 'Offer', groupKey: 'sheet:offer' }
    const stockColumns = stockWanted ? stock.sharedStockColumns({ group: place.group, groupKey: place.groupKey }) : []
    const at = sheet.columns.findIndex((c) => c.key === STALE_STOCK_KEY)
    const all = [...sheet.columns.slice(0, at < 0 ? sheet.columns.length : at), ...stockColumns, ...sheet.columns.slice(at < 0 ? sheet.columns.length : at)]
      .filter((c) => c.key !== STALE_STOCK_KEY)
    const withheld = all.flatMap((c) => {
      const permission = RESTRICTED_FIELDS[c.key]
      return permission && !q.canSee(permission) ? [{ key: c.key, label: c.label, permission }] : []
    })
    const withheldKeys = new Set(withheld.map((w) => w.key))
    const known = new Set([...all.map((c) => c.key), ...stockKeys])
    const identity = (key: string) => key.startsWith('__') || key === 'sku'
    const kept = all.filter((c) => !withheldKeys.has(c.key) && (!wanted || wanted.has(c.key) || identity(c.key)))
    const keptKeys = new Set(kept.map((c) => c.key))
    const droppedKeys = [...sheet.meta.droppedKeys, ...(wanted ? [...wanted].filter((key) => !known.has(key)) : [])]

    // A withheld column leaves no trace either: a row's completeness and readiness are recounted without it (an empty cost
    // named as "missing" would say whether a cost is set).
    if (withheld.length) {
      const visible = sheet.columns.filter((c) => !withheldKeys.has(c.key) && !c.key.startsWith('__'))
      for (const row of rows) {
        row.completeness = completenessFor(visible, { isParent: row.isParent, productType: row.productType, familyId: row.familyId }, row.values as Record<string, SheetCellValue>)
        row.readiness.issues = row.readiness.issues.filter((issue) => !withheldKeys.has(issue.key))
      }
    }

    // ── 5. never in bulk (C9) and held for want of a right: read only, with the reason ──
    const held = new Map<string, string>([...NEVER_IN_BULK_KEYS].map((key) => [key, NEVER_IN_BULK]))
    if (channel) {
      for (const key of [...CHANNEL_NEVER_KEYS, channelCategoryField(channel)].filter((k): k is string => !!k)) held.set(key, NEVER_IN_BULK)
      for (const key of D13_STOCK_KEYS) held.set(key, STOCK_READ_ONLY_HERE)
      held.set('status', LISTING_STATUS_HERE)
    }
    if (!q.canEditPrice) for (const key of [...PRICE_KEYS, ...(channel ? ['price'] : [])]) held.set(key, NEEDS_PRICE_EDIT)
    if (q.canEditCost === false) for (const key of COST_KEYS) held.set(key, NEEDS_COST_EDIT)
    const columns = kept.map((c) => held.has(c.key) && (c.editable || (c as { writable?: boolean }).writable)
      ? { ...c, editable: false, writable: false, formulaWritable: false, writeBlockedReason: held.get(c.key)! }
      : c)
    const unlisted = channel ? notListedHere(channel, listingMarket!) : null
    // Shopify's own fields are filled by the studio's live read; here a cell with nothing stored in Nexus (no listing value,
    // no mapping rule) would show blank and take a paste over a value nobody saw — it is held instead.
    const liveOnly = channel === 'SHOPIFY' ? new Set(sheet.columns.filter((c) => c.shopifyField).map((c) => c.key)) : null
    for (const row of rows) {
      // D6: no main listing here → nothing on the row takes a value (a channel write would start draft listings).
      const rowHeld = unlisted && !row.listing ? unlisted : null
      if (rowHeld && row.skuFacts) row.skuFacts = { ...row.skuFacts, editable: false }
      for (const key of Object.keys(row.values)) {
        if (!keptKeys.has(key)) { delete row.values[key]; continue }
        const cell = row.values[key]
        const reason = rowHeld && !key.startsWith('__') ? rowHeld : held.get(key) ?? (liveOnly?.has(key) && !storedInNexus(cell) ? SHOPIFY_LIVE_ONLY : undefined)
        if (reason && (cell.editable || cell.writable)) Object.assign(cell, { editable: false, writable: false, writeBlockedReason: reason })
      }
    }
    const groupKeys = new Set(columns.map((c) => c.groupKey))
    mark('columns')

    // ── 6. totals for the subtitle and the tiles ──────────────────
    const totals = readBack ? null : here
      ? await countChannelFamilies(prisma, where, total, here, { channel: channel!, market: listingMarket!, connectionId, language: sheet.schema.locale })
      : await countFamilies(prisma, where, total, sheet.schema.locale)
    mark('totals')

    const cells = rows.flatMap((r) => Object.values(r.values))
    const sheetOut: CatalogueSheet = {
      scope: sheet.scope,
      columns,
      groups: sheet.groups.filter((g) => groupKeys.has(g.key)),
      aliases: sheet.families.flatMap((f) => f.aliases),
      rows,
      families: sheet.families.map((f) => f.family),
      page: readBack ? { page: 1, limit: rootIds.length, families: sheet.families.length, rows: rows.length } : { page, limit, families: total, rows: rows.length },
      totals,
      missingRootIds: sheet.missingRootIds,
      // The cell counts of what is SENT (after columns= and the rights), as the studio counts its own sheet.
      counts: {
        total: cells.length,
        filled: cells.filter((c) => c.value !== null).length,
        empty: cells.filter((c) => c.value === null).length,
        notWritable: cells.filter((c) => !c.writable).length,
        pinned: cells.filter((c) => c.pinned).length,
        mapped: null,
      },
      schema: sheet.schema,
      meta: {
        ...sheet.meta,
        droppedKeys,
        withheldColumns: withheld,
        notes: channel === 'SHOPIFY' ? [SHOPIFY_STORED_NOTE] : [],
        ...(channel === 'SHOPIFY' ? { shopifyLive: false as const } : {}),
        phases: { ...phases, ...Object.fromEntries(Object.entries(sheet.meta.phases ?? {}).map(([k, v]) => [`read.${k}`, v])) },
        tookMs: Date.now() - started,
      },
    }
    return sheetOut
  }))
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readBackRoots(prisma: any, ids: string[]): Promise<{ total: number; rootIds: string[] }> {
  // `total` is filled from the read (the families found), not from the ids asked.
  // A row of a family names its family: a child id reads its root back, once, in the asked order.
  const asked = [...new Set(ids.map(String).filter(Boolean))]
  const found: Array<{ id: string; parentId: string | null }> = asked.length
    ? await prisma.product.findMany({ where: { id: { in: asked }, deletedAt: null }, select: { id: true, parentId: true } })
    : []
  const rootOf = new Map(found.map((p) => [p.id, p.parentId ?? p.id]))
  const rootIds = [...new Set(asked.map((id) => rootOf.get(id) ?? id))]
  return { total: rootIds.length, rootIds }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function countFamilies(prisma: any, where: Record<string, unknown>, families: number, language: string): Promise<CatalogueTotals> {
  const [variants, missing, noBasePrice, inactive] = await Promise.all([
    prisma.product.count({ where: { deletedAt: null, parent: { is: where } } }),
    prisma.product.count({ where: { AND: [where, missingRequired(language)] } }),
    prisma.product.count({ where: { AND: [where, NO_BASE_PRICE] } }),
    prisma.product.count({ where: { AND: [where, { status: 'INACTIVE' }] } }),
  ])
  return { scope: 'master', families, variants, missingRequired: missing, noBasePrice, inactive }
}

const coordinateMarket = (channel: string, market: string) => (GLOBAL_CHANNELS as string[]).includes(channel) ? 'GLOBAL' : market.toUpperCase()

/** Shopify (ruling A): a cell of a Shopify field shows a value Nexus stores only when the listing holds one or a rule maps one. */
export const storedInNexus = (cell: { source?: string | null; mapped?: { status?: string } | null }) => cell.source === 'channelExplicit' || cell.mapped?.status === 'mapped'

/**
 * A family with its MAIN listing on this channel × market × account (the root's or a variation's). `undefined` account:
 * any account (the Shared product's "Listed on").
 */
function listedHere(channel: string, market: string, connectionId: string | null | undefined) {
  const listing = { channel, marketplace: market.toUpperCase(), aliasKey: '', ...(connectionId !== undefined ? { channelConnectionId: connectionId } : {}) }
  return { OR: [{ channelListings: { some: listing } }, { children: { some: { deletedAt: null, channelListings: { some: listing } } } }] }
}

/** Shared "Listed on" (PAGE-2b): listed on ANY of the `listed` coordinates, and on NONE of the others; any account. */
function listedOnWhere(listedOn: CatalogueSheetQuery['listedOn']): Record<string, unknown>[] {
  if (!listedOn?.length) return []
  const at = (c: { channel: string; market: string }) => listedHere(c.channel.toUpperCase(), coordinateMarket(c.channel.toUpperCase(), c.market), undefined)
  const on = listedOn.filter((c) => c.listed)
  const off = listedOn.filter((c) => !c.listed)
  return [...(on.length ? [{ OR: on.map(at) }] : []), ...off.map((c) => ({ NOT: at(c) }))]
}

/** The base price range (PAGE-2b), inclusive: the root or any variation priced in it. */
function priceRangeWhere(min: number | undefined, max: number | undefined): Record<string, unknown>[] {
  if (min === undefined && max === undefined) return []
  const basePrice = { ...(min !== undefined ? { gte: min } : {}), ...(max !== undefined ? { lte: max } : {}) }
  return [{ OR: [{ basePrice }, { children: { some: { deletedAt: null, basePrice } } }] }]
}

interface Coordinate { channel: string; market: string; connectionId: string | null }
const anyMember = (filter: Record<string, unknown>) => ({ OR: [filter, { children: { some: { deletedAt: null, ...filter } } }] })
/**
 * Waiting for Publish: a main listing here that is still a draft (never published), or — Amazon — holds a saved offer change
 * (`amazonOfferDraft`, the studio's "waits for Publish").
 */
function waitingHere(c: Coordinate) {
  const listing = { channel: c.channel, marketplace: c.market.toUpperCase(), aliasKey: '', channelConnectionId: c.connectionId }
  return anyMember({ channelListings: { some: { ...listing, OR: [{ isPublished: false }, ...(c.channel === 'AMAZON' ? [{ platformAttributes: { path: ['amazonOfferDraft', 'v'], equals: 1 } }] : [])] } } })
}
/** A row that sells here (a variation, or a product without variations) whose price follows the base price, or does not. */
function priceFollowsHere(c: Coordinate, follows: boolean) {
  const market = c.market.toUpperCase()
  const sells = {
    channelListings: { some: { channel: c.channel, marketplace: market, aliasKey: '', channelConnectionId: c.connectionId, followMasterPrice: follows } },
    cellFormulas: { none: { scope: 'channel', fieldKey: 'price', channel: c.channel, marketplace: market, aliasKey: '' } },
  }
  return { OR: [{ ...sells, children: { none: { deletedAt: null } } }, { children: { some: { deletedAt: null, ...sells } } }] }
}
/** Blocked: a member whose stored readiness for this coordinate (main listing) is `blocked`. */
const blockedHere = (c: Coordinate & { language: string }) => anyMember({ readinessIndex: { some: { channel: c.channel, market: c.market.toUpperCase(), aliasId: null, language: c.language, state: 'blocked',
  ...(c.connectionId ? { OR: [{ accountId: c.connectionId }, { accountId: null }] } : {}) } } })

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function countChannelFamilies(prisma: any, where: Record<string, unknown>, families: number, here: Record<string, unknown>,
  c: { channel: string; market: string; connectionId: string | null; language: string }): Promise<CatalogueTotals> {
  const [variants, listedCount, waitingCount, blockedCount] = await Promise.all([
    prisma.product.count({ where: { deletedAt: null, parent: { is: where } } }),
    prisma.product.count({ where: { AND: [where, here] } }),
    prisma.product.count({ where: { AND: [where, waitingHere(c)] } }),
    prisma.product.count({ where: { AND: [where, blockedHere(c)] } }),
  ])
  return { scope: 'channel', families, variants, listedHere: listedCount, notListedHere: families - listedCount, waitingForPublish: waitingCount, blocked: blockedCount }
}

/** Whether a caller may see a value of this grain: the field filter's rule (owner, `financials.view`, or the grain). */
export const financialSight = (can: (permission: string) => boolean) => (permission: string) => can(FIELDS.financialsView) || can(permission)
