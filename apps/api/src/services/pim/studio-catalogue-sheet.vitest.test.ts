/**
 * Bulk Operations API-2 — the studio's sheet for a PAGE of families, Shared product scope (`getCatalogueSheet`, C2).
 *
 * Pinned: a family is never split by the paging; the totals count families over every page; the search finds a family by
 * a child's SKU, name or GTIN; `rootIds` reads exact families back (a child names its family); `columns=` keeps identity
 * and names unknown keys; cost and margin leave the answer without the right; SKU, codes and the variation theme are read
 * only; Stock and FBA come from one stock read (never `Product.totalStock`); the catalog Status only when asked.
 *
 * In-process PostgreSQL (PGlite); every id and SKU is invented. Run: cd apps/api && npx vitest run src/services/pim/studio-catalogue-sheet.vitest.test.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 60_000 })
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../outbound-enqueue.js', async (importOriginal) => ({ ...await importOriginal<any>(), fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.stubGlobal('fetch', vi.fn(async (url: unknown) => { throw new Error(`network refused in a test: ${String(url)}`) }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { FIELDS } from '@nexus/shared/permissions'
import { MATRIX_COPY } from '@nexus/shared/matrix-contract'
import { SSR, seedStudioFamilies } from '../../test-support/studio-sheet-families.js'
import { NEEDS_COST_EDIT, NEEDS_PRICE_EDIT, NEVER_IN_BULK, getCatalogueSheet, type CatalogueSheetQuery } from './studio-catalogue-sheet.service.js'
import { STOCK_FBA_KEY, STOCK_ON_VARIANTS, STOCK_OWN_KEY } from './studio-stock.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const GTIN = '4006381333931'

beforeAll(() => scoped(async () => {
  await seedStudioFamilies(prisma)
  await prisma.product.update({ where: { id: SSR.b.m }, data: { gtin: GTIN } })
  await prisma.product.update({ where: { id: SSR.a.root }, data: { costPrice: 12.5, minMargin: 20 } })
  // C: a product without variations priced 0 (a "No base price" family), of another brand.
  await prisma.product.create({ data: { id: 'ssr-c', sku: 'SSR-C', name: 'Roots gloves C', basePrice: 0, productType: 'OUTERWEAR', brand: 'OtherBrand' } as never })
  // D: an inactive family whose family row is priced 0 but whose variation sells at 25 (not a "No base price" family).
  await prisma.product.create({ data: { id: 'ssr-d', sku: 'SSR-D', name: 'Roots jacket D', basePrice: 0, isParent: true, status: 'INACTIVE', productType: 'OUTERWEAR', variationAxes: ['Size'], brand: 'RootsBrand' } as never })
  await prisma.product.create({ data: { id: 'ssr-d-m', sku: 'SSR-D-M', name: 'Roots jacket D M', basePrice: 25, parentId: 'ssr-d', productType: 'OUTERWEAR', variationAxes: ['Size'], variantAttributes: { Size: 'M' } } as never })
  // Shared readiness (the stored index): B's variation misses a required value; A's family row misses none.
  const index = (productId: string, missing: unknown[]) => prisma.readinessIndex.create({ data: { productId, coordinateKey: 'master', language: 'it', label: 'Shared product',
    state: missing.length ? 'warn' : 'ready', requiredFilled: missing.length ? 2 : 3, requiredTotal: 3, missing: missing as never, computedAt: new Date('2026-01-01T00:00:00.000Z') } })
  await index(SSR.b.m, [{ field: 'name', label: 'Title', reason: 'Required', requiredEmpty: true }])
  await index(SSR.a.root, [])
}), 120_000)
afterAll(async () => { await state.db?.close() }, 60_000)

const read = (q: Partial<CatalogueSheetQuery> = {}) => scoped(() => getCatalogueSheet({ market: 'IT', locale: 'it', canEditPrice: true, canSee: () => true, ...q }))
const ids = (sheet: { families: Array<{ id: string }> }) => sheet.families.map((f) => f.id)

describe('API-2 — one sheet read for many families (Shared product)', () => {
  it('pages by FAMILY: a family is never split, rows follow their family (root first, children by SKU)', async () => {
    const one = await read({ page: 1, limit: 2 })
    const two = await read({ page: 2, limit: 2 })
    expect(ids(one)).toEqual([SSR.a.root, SSR.b.root])
    expect(ids(two)).toEqual(['ssr-c', 'ssr-d'])
    expect(one.rows.map((r) => r.id)).toEqual([SSR.a.root, SSR.a.l, SSR.a.m, SSR.b.root, SSR.b.m])
    expect(two.rows.map((r) => r.id)).toEqual(['ssr-c', 'ssr-d', 'ssr-d-m'])
    expect(one.page).toEqual({ page: 1, limit: 2, families: 4, rows: 5 })
    expect(one.scope.kind).toBe('master')
  })

  it('totals count FAMILIES over every page of the current filters', async () => {
    expect((await read({ limit: 1 })).totals).toEqual({ scope: 'master', families: 4, variants: 4, missingRequired: 1, noBasePrice: 1, inactive: 1 })
    expect((await read({ brands: ['RootsBrand'] })).totals).toEqual({ scope: 'master', families: 3, variants: 4, missingRequired: 1, noBasePrice: 0, inactive: 1 })
  })

  it('the tile filters: no base price, missing required (needs a language), inactive; brand', async () => {
    expect(ids(await read({ basePrice: 'none' }))).toEqual(['ssr-c'])
    expect(ids(await read({ readiness: 'missing' }))).toEqual([SSR.b.root])
    expect(ids(await read({ status: 'INACTIVE' }))).toEqual(['ssr-d'])
    expect(ids(await read({ brands: ['OtherBrand'] }))).toEqual(['ssr-c'])
    await expect(read({ readiness: 'missing', locale: undefined })).rejects.toMatchObject({ statusCode: 400, code: 'locale_required' })
  })

  it('search finds a family by a child SKU (any case), a child name or a GTIN — and brings the whole family', async () => {
    const bySku = await read({ search: 'ssr-a-m' })
    expect(ids(bySku)).toEqual([SSR.a.root])
    expect(bySku.rows.map((r) => r.id)).toEqual([SSR.a.root, SSR.a.l, SSR.a.m])
    expect(ids(await read({ search: 'Roots jacket B M' }))).toEqual([SSR.b.root])
    expect(ids(await read({ search: GTIN }))).toEqual([SSR.b.root])
    expect(ids(await read({ search: 'no-such-thing' }))).toEqual([])
  })

  it('rootIds reads exact families back in the asked order (a child names its family); unknown ids are named; nothing is counted', async () => {
    const sheet = await read({ rootIds: [SSR.b.root, SSR.a.m, 'ssr-missing'], page: 3, search: 'ignored' })
    expect(ids(sheet)).toEqual([SSR.b.root, SSR.a.root])
    expect(sheet.missingRootIds).toEqual(['ssr-missing'])
    expect(sheet.totals).toBeNull()
    expect(sheet.page).toMatchObject({ page: 1, families: 2, rows: 5 })
  })

  it('columns= keeps identity and the asked keys, names unknown ones, and skips the stock read when no stock column is asked', async () => {
    const sheet = await read({ columns: ['name', 'basePrice', 'no_such_column'] })
    expect(sheet.columns.map((c) => c.key)).toEqual(['__productRole', '__parentSku', 'sku', 'name', 'basePrice'])
    expect(sheet.meta.droppedKeys).toContain('no_such_column')
    for (const row of sheet.rows) expect(Object.keys(row.values).sort()).toEqual(['__parentSku', '__productRole', 'basePrice', 'name', 'sku'])
    expect(sheet.rows[0].sharedStock).toBeUndefined()
    expect(sheet.groups.length).toBeGreaterThan(0)
  })

  it('cost and margin leave the answer without the rights (column AND cells), and say who may see them', async () => {
    const blind = await read({ canSee: () => false })
    expect(blind.columns.map((c) => c.key)).not.toContain('costPrice')
    expect(blind.columns.map((c) => c.key)).not.toContain('minMargin')
    for (const row of blind.rows) { expect(row.values.costPrice).toBeUndefined(); expect(row.values.minMargin).toBeUndefined() }
    // No trace either: completeness and readiness never name them (an empty cost named "missing" says whether one is set).
    expect(JSON.stringify(blind.rows)).not.toMatch(/"(costPrice|minMargin)"/)
    expect(blind.meta.withheldColumns).toEqual([
      { key: 'costPrice', label: 'Cost', permission: FIELDS.financialsCostsView },
      { key: 'minMargin', label: 'Min margin %', permission: FIELDS.financialsMarginsView },
    ])
    const costsOnly = await read({ canSee: (p) => p === FIELDS.financialsCostsView })
    expect(costsOnly.columns.map((c) => c.key)).toContain('costPrice')
    expect(costsOnly.columns.map((c) => c.key)).not.toContain('minMargin')
    expect(costsOnly.rows.find((r) => r.id === SSR.a.root)!.values.costPrice.value).toBe(12.5)
  })

  it('never in bulk (C9): SKU, GTIN/EAN/UPC and the variation theme come back read only, with the reason', async () => {
    const sheet = await read()
    for (const key of ['sku', 'gtin', 'ean', 'upc', 'variation_theme']) {
      const column = sheet.columns.find((c) => c.key === key)!
      expect(column, key).toBeDefined()
      expect(column.editable, key).toBe(false)
      for (const row of sheet.rows) if (row.values[key]) expect(row.values[key].writable, `${key} on ${row.id}`).toBe(false)
    }
    const child = sheet.rows.find((r) => r.id === SSR.b.m)!
    expect(child.values.gtin).toMatchObject({ value: GTIN, writable: false, editable: false, writeBlockedReason: NEVER_IN_BULK })
    expect(sheet.rows.find((r) => r.id === SSR.a.root)!.values.variation_theme.writable).toBe(false)
    // The editable ones stay editable.
    expect(child.values.basePrice.writable).toBe(true)
    expect(child.values.name.writable).toBe(true)
  })

  it('without Price edit the price cells are held with the reason; without Cost edit the Cost cells (seen, not changed)', async () => {
    const sheet = await read({ canEditPrice: false, canEditCost: false })
    for (const key of ['basePrice', 'minPrice', 'maxPrice']) {
      expect(sheet.columns.find((c) => c.key === key), key).toMatchObject({ editable: false, writeBlockedReason: NEEDS_PRICE_EDIT })
      expect(sheet.rows.find((r) => r.id === SSR.a.m)!.values[key], key).toMatchObject({ writable: false, writeBlockedReason: NEEDS_PRICE_EDIT })
    }
    expect(sheet.rows.find((r) => r.id === SSR.a.root)!.values.costPrice).toMatchObject({ value: 12.5, writable: false, writeBlockedReason: NEEDS_COST_EDIT })
    const allowed = await read({ canEditPrice: true, canEditCost: true })
    expect(allowed.rows.find((r) => r.id === SSR.a.m)!.values.basePrice.writable).toBe(true)
    expect(allowed.rows.find((r) => r.id === SSR.a.root)!.values.costPrice.writable).toBe(true)
  })

  it('Stock = own warehouses (available units), FBA = Amazon\'s units — one stock read, both read only; the stale totalStock is gone', async () => {
    const sheet = await read()
    const keys = sheet.columns.map((c) => c.key)
    expect(keys).not.toContain('totalStock')
    expect(keys.indexOf(STOCK_FBA_KEY)).toBe(keys.indexOf(STOCK_OWN_KEY) + 1)
    expect(sheet.columns.find((c) => c.key === STOCK_OWN_KEY)).toMatchObject({ label: 'Stock', editable: false, writable: false, groupKey: 'sheet:offer' })
    expect(sheet.columns.find((c) => c.key === STOCK_FBA_KEY)).toMatchObject({ label: 'FBA', editable: false, writable: false, writeBlockedReason: MATRIX_COPY.fbaLocked })
    const row = (id: string) => sheet.rows.find((r) => r.id === id)!
    expect(row(SSR.a.m).values[STOCK_OWN_KEY]).toMatchObject({ value: 7, writable: false })
    expect(row(SSR.a.m).sharedStock).toEqual({ own: { units: 7, locations: [{ code: 'SSR-WH', units: 7 }], updatedAt: '2026-01-01T00:00:00.000Z' },
      fba: { units: 3, locations: [{ code: 'AMAZON-EU-FBA', units: 3 }], updatedAt: '2026-01-01T00:00:00.000Z' } })
    expect(row(SSR.a.m).values[STOCK_FBA_KEY]).toMatchObject({ value: 3, writable: false, writeBlockedReason: MATRIX_COPY.fbaLocked })
    expect(row(SSR.a.l).values[STOCK_OWN_KEY].value).toBe(4)
    expect(row(SSR.a.l).values[STOCK_FBA_KEY].value).toBeNull()
    // The family row keeps no stock of its own, and says so — never a family total.
    expect(row(SSR.a.root).values[STOCK_OWN_KEY]).toMatchObject({ value: null, writeBlockedReason: STOCK_ON_VARIANTS })
  })

  it('the catalog Status column only when asked — and then it is editable through the row writer', async () => {
    expect((await read()).columns.map((c) => c.key)).not.toContain('status')
    const sheet = await read({ columns: ['status', 'name'] })
    expect(sheet.columns.map((c) => c.key)).toContain('status')
    expect(sheet.rows.find((r) => r.id === 'ssr-d')!.values.status).toMatchObject({ value: 'INACTIVE', writable: true })
    expect(sheet.meta.droppedKeys).not.toContain('status')
  })

  it('refuses a bad page, limit or too many rootIds', async () => {
    await expect(read({ page: 0 })).rejects.toMatchObject({ statusCode: 400, code: 'invalid_page' })
    await expect(read({ limit: 101 })).rejects.toMatchObject({ statusCode: 400, code: 'invalid_limit' })
    await expect(read({ limit: 0 })).rejects.toMatchObject({ statusCode: 400, code: 'invalid_limit' })
    await expect(read({ rootIds: Array.from({ length: 201 }, (_, i) => `x${i}`) })).rejects.toMatchObject({ statusCode: 400, code: 'too_many_root_ids' })
  })

  it('reports its time per phase', async () => {
    const sheet = await read()
    expect(typeof sheet.meta.tookMs).toBe('number')
    expect(Object.keys(sheet.meta.phases ?? {})).toEqual(expect.arrayContaining(['roots', 'read', 'stock', 'columns', 'totals']))
  })
})
