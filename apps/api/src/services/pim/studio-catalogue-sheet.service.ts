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
 *                the two tile filters (no base price, missing required);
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
import { FIELDS } from '@nexus/shared/permissions'
import { RESTRICTED_FIELDS } from '../../lib/auth/financial-fields.js'
import { inDatabaseReadTransaction } from '../../lib/database-context.js'
import { withCachedSchemas } from './cached-schema-context.js'
import { normalizeLanguage } from './content-language.js'
import { completenessFor, familyRootWhere, pageFamilyRoots, type SheetCellValue } from './sheet-rows.service.js'
import { VARIATION_THEME_KEY } from './sheet-columns.service.js'
import { readStudioFamilies, type StudioSheet } from './studio-sheet.service.js'

export const CATALOGUE_MAX_LIMIT = 100
export const CATALOGUE_MAX_ROOT_IDS = 200

export interface CatalogueSheetQuery {
  market: string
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
export interface CatalogueTotals {
  families: number
  variants: number
  missingRequired: number
  noBasePrice: number
  inactive: number
}

/** A column the caller may not see: it is not in the answer at all; the page says who may (P3 P2-8). */
export interface WithheldColumn { key: string; label: string; permission: string }

export interface CatalogueSheet extends Omit<StudioSheet, 'family' | 'meta'> {
  meta: StudioSheet['meta'] & { withheldColumns: WithheldColumn[] }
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
    const where = {
      AND: [
        familyRootWhere({ search: q.search, searchIn: 'members', status: q.status, productTypes: q.productTypes, brands: q.brands }),
        ...(q.basePrice === 'none' ? [NO_BASE_PRICE] : []),
        ...(q.readiness === 'missing' ? [missingRequired(normalizeLanguage(q.locale!))] : []),
      ],
    }
    const { total, rootIds } = readBack
      ? await readBackRoots(prisma, q.rootIds!)
      : await pageFamilyRoots({ where, page, limit })
    mark('roots')

    // ── 2. the studio read of those families ──────────────────────
    const wanted = q.columns ? new Set(q.columns) : null
    const sheet = await readStudioFamilies({ rootIds, scope: 'master', market: q.market, locale: q.locale, canEditPrice: q.canEditPrice, catalogStatus: wanted?.has('status') ?? false })
    mark('read')

    // ── 3. Stock and FBA: one stock read for the page ─────────────
    const rows = sheet.families.flatMap((f) => f.rows)
    const stock = await import('./studio-stock.js')
    const stockKeys = [stock.STOCK_OWN_KEY, stock.STOCK_FBA_KEY]
    const stockWanted = !wanted || stockKeys.some((key) => wanted.has(key))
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
    if (!q.canEditPrice) for (const key of PRICE_KEYS) held.set(key, NEEDS_PRICE_EDIT)
    if (q.canEditCost === false) for (const key of COST_KEYS) held.set(key, NEEDS_COST_EDIT)
    const columns = kept.map((c) => held.has(c.key) && (c.editable || (c as { writable?: boolean }).writable)
      ? { ...c, editable: false, writable: false, formulaWritable: false, writeBlockedReason: held.get(c.key)! }
      : c)
    for (const row of rows) {
      for (const key of Object.keys(row.values)) {
        if (!keptKeys.has(key)) { delete row.values[key]; continue }
        const cell = row.values[key]
        if (held.has(key) && (cell.editable || cell.writable)) Object.assign(cell, { editable: false, writable: false, writeBlockedReason: held.get(key)! })
      }
    }
    const groupKeys = new Set(columns.map((c) => c.groupKey))
    mark('columns')

    // ── 6. totals for the subtitle and the tiles ──────────────────
    const totals = readBack ? null : await countFamilies(prisma, where, total, sheet.schema.locale)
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
  return { families, variants, missingRequired: missing, noBasePrice, inactive }
}

/** Whether a caller may see a value of this grain: the field filter's rule (owner, `financials.view`, or the grain). */
export const financialSight = (can: (permission: string) => boolean) => (permission: string) => can(FIELDS.financialsView) || can(permission)
