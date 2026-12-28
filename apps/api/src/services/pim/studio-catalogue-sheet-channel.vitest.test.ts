/**
 * Bulk Operations API-3 — the studio's sheet for a PAGE of families on ONE channel × market (`getCatalogueSheet`, C2).
 *
 * Pinned: main-listing rows only; `listed=yes|no`; a row with no listing here takes no value (D6, "Not listed on …"); the
 * channel's never-write columns (C9) and the D13 stock columns are read only with the reason; Amazon FBA locked; the
 * channel tiles (listed · not listed · waiting for Publish · blocked); Shopify serves stored values (lead ruling A).
 *
 * In-process PostgreSQL (PGlite); every id and SKU is invented. Run: cd apps/api && npx vitest run src/services/pim/studio-catalogue-sheet-channel.vitest.test.ts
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
import { MATRIX_COPY } from '@nexus/shared/matrix-contract'
import { SSR, seedStudioFamilies } from '../../test-support/studio-sheet-families.js'
import { LISTING_STATUS_HERE, NEVER_IN_BULK, SHOPIFY_STORED_NOTE, STOCK_READ_ONLY_HERE, getCatalogueSheet, notListedHere, storedInNexus, type CatalogueSheetQuery } from './studio-catalogue-sheet.service.js'
import { STOCK_FBA_KEY } from './studio-stock.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)

beforeAll(() => scoped(async () => {
  await seedStudioFamilies(prisma)
  // A's Amazon size M holds a saved offer change: it waits for Publish.
  await prisma.channelListing.update({ where: { id: `ssr-l-amazon-${SSR.a.m}` }, data: { platformAttributes: { amazonOfferDraft: { v: 1, leaves: {
    our_price: { value: { pin: 45 }, base: 49.9, savedAt: '2026-01-01T00:00:00.000Z', savedBy: 'test' } } } } as never } })
  // B's eBay size M: its stored readiness for eBay · IT (main listing) is blocked.
  await prisma.readinessIndex.create({ data: { productId: SSR.b.m, coordinateKey: 'EBAY:IT', channel: 'EBAY', market: 'IT', accountId: SSR.account.EBAY, language: 'it',
    label: 'eBay · IT', state: 'blocked', requiredFilled: 1, requiredTotal: 3, missing: [] as never, computedAt: new Date('2026-01-01T00:00:00.000Z') } })
  // Shopify: one account, family A's root listed on the store.
  await prisma.marketplace.create({ data: { channel: 'SHOPIFY', code: 'GLOBAL', name: 'SHOPIFY GLOBAL', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } as never })
  await prisma.channelConnection.create({ data: { id: 'ssr-acc-shopify', channelType: 'SHOPIFY', accountLabel: 'ssr-SHOPIFY', externalAccountId: 'ssr-shop', isActive: true, isPrimary: true } as never })
  await prisma.channelListing.create({ data: { id: 'ssr-l-shopify-a', productId: SSR.a.root, channel: 'SHOPIFY', marketplace: 'GLOBAL', channelMarket: 'SHOPIFY_GLOBAL', region: 'EU',
    channelConnectionId: 'ssr-acc-shopify', listingStatus: 'ACTIVE', isPublished: true, externalListingId: 'gid://shopify/Product/1', price: 49.9 } as never })
}), 120_000)
afterAll(async () => { await state.db?.close() }, 60_000)

const read = (channel: string, q: Partial<CatalogueSheetQuery> = {}) => scoped(() => getCatalogueSheet({ market: 'IT', locale: 'it', canEditPrice: true, canSee: () => true,
  channel, accountId: channel === 'SHOPIFY' ? 'ssr-acc-shopify' : SSR.account[channel as 'AMAZON' | 'EBAY'], ...q }))
const ids = (sheet: { families: Array<{ id: string }> }) => sheet.families.map((f) => f.id)
const row = (sheet: { rows: any[] }, id: string) => sheet.rows.find((r) => r.id === id)

describe('API-3 — one channel × market for many families', () => {
  it('eBay · IT: both families, main-listing rows only (aliases later), the channel scope and its stock cells', async () => {
    const sheet = await read('EBAY')
    expect(sheet.scope).toMatchObject({ kind: 'channel', channel: 'EBAY', marketplace: 'IT' })
    expect(ids(sheet)).toEqual([SSR.a.root, SSR.b.root])
    expect(sheet.rows.every((r) => r.aliasId === null)).toBe(true)
    expect(sheet.rows.map((r) => r.id)).toEqual([SSR.a.root, SSR.a.l, SSR.a.m, SSR.b.root, SSR.b.m])
    expect(sheet.aliases.map((a) => a.id)).toEqual([null, null])
    expect(row(sheet, SSR.a.m).values.stock_qty.value).toBe(7 - 2)
    expect(sheet.meta.notes).toEqual([])
  })

  it('listed=yes|no on Amazon · IT: B has no Amazon listing', async () => {
    expect(ids(await read('AMAZON', { listed: 'yes' }))).toEqual([SSR.a.root])
    expect(ids(await read('AMAZON', { listed: 'no' }))).toEqual([SSR.b.root])
  })

  it('D6: a row with no listing here takes no value — every cell held with "Not listed on Amazon · IT. Use Publish… to start listings."', async () => {
    const sheet = await read('AMAZON')
    const reason = notListedHere('AMAZON', 'IT')
    expect(reason).toBe('Not listed on Amazon · IT. Use Publish… to start listings.')
    for (const id of [SSR.b.root, SSR.b.m]) {
      const r = row(sheet, id)
      expect(r.listing).toBeNull()
      for (const [key, cell] of Object.entries(r.values) as Array<[string, any]>) {
        expect(cell.writable, `${key} on ${id}`).toBe(false)
        if (!key.startsWith('__') && cell.writeBlockedReason !== null) expect(typeof cell.writeBlockedReason).toBe('string')
      }
      expect(r.values.item_name ?? r.values.name).toMatchObject({ writable: false, writeBlockedReason: reason })
    }
    // A listed row keeps its editable cells.
    expect((row(sheet, SSR.a.m).values.item_name ?? row(sheet, SSR.a.m).values.name).writable).toBe(true)
  })

  it('C9 + D13 on Amazon: product type, fulfilment, ASIN, theme never; Mode / Qty / Buffer read only; FBA locked', async () => {
    const sheet = await read('AMAZON')
    const a = row(sheet, SSR.a.m)
    for (const key of ['productType', 'fulfillment_availability__fulfillment_channel_code', 'listing_asin', 'sku']) {
      expect(sheet.columns.find((c) => c.key === key), key).toMatchObject({ editable: false })
      expect(a.values[key]?.writable ?? false, key).toBe(false)
    }
    expect(a.values.productType).toMatchObject({ writeBlockedReason: NEVER_IN_BULK })
    expect(a.values.fulfillment_availability__fulfillment_channel_code).toMatchObject({ writeBlockedReason: NEVER_IN_BULK })
    // Read only either way: here the Matrix already holds them with its own reason; where the studio would edit them, D13 holds them.
    for (const key of ['stock_mode', 'stock_qty', 'stock_buffer']) expect(a.values[key].writable, key).toBe(false)
    expect(a.values[STOCK_FBA_KEY]).toMatchObject({ value: 3, writable: false })
    expect(row(sheet, SSR.a.root).values.variation_theme.writable).toBe(false)
    expect(LISTING_STATUS_HERE).toContain('Publish')
  })

  it('C9 on eBay: category and Item ID never written', async () => {
    const sheet = await read('EBAY')
    for (const key of ['categoryId', 'listing_item_id']) expect(sheet.columns.find((c) => c.key === key), key).toMatchObject({ editable: false })
    expect(row(sheet, SSR.a.root).values.categoryId).toMatchObject({ writable: false, writeBlockedReason: NEVER_IN_BULK })
    // D13: the eBay quantity cells the studio edits are read only here, with the reason.
    for (const key of ['stock_mode', 'stock_qty', 'stock_buffer']) expect(row(sheet, SSR.a.m).values[key], key).toMatchObject({ writable: false, writeBlockedReason: STOCK_READ_ONLY_HERE })
  })

  it('the channel tiles count families: listed here · not listed here · waiting for Publish · blocked', async () => {
    expect((await read('AMAZON', { limit: 1 })).totals).toEqual({ scope: 'channel', families: 2, variants: 3, listedHere: 1, notListedHere: 1, waitingForPublish: 1, blocked: 0 })
    expect((await read('EBAY')).totals).toEqual({ scope: 'channel', families: 2, variants: 3, listedHere: 2, notListedHere: 0, waitingForPublish: 0, blocked: 1 })
  })

  it('🔴 a press on "Waiting for Publish" or "Blocked" shows exactly the families that the tile counts', async () => {
    for (const channel of ['AMAZON', 'EBAY'] as const) {
      const all = (await read(channel)).totals as { waitingForPublish: number; blocked: number }
      for (const [listed, n] of [['waiting', all.waitingForPublish], ['blocked', all.blocked]] as const) {
        const sheet = await read(channel, { listed })
        expect([sheet.page.families, ids(sheet).length], `${channel} ${listed}`).toEqual([n, n])
      }
    }
    expect(ids(await read('AMAZON', { listed: 'waiting' }))).toEqual([SSR.a.root])
    // "Price here": the base price or a price of its own, by the rows that sell.
    const [base, own] = [ids(await read('EBAY', { priceFollows: 'yes' })), ids(await read('EBAY', { priceFollows: 'no' }))]
    expect([...base, ...own].length).toBeGreaterThan(0)
    const variants = await scoped(() => prisma.channelListing.findMany({ where: { channel: 'EBAY', aliasKey: '', product: { parentId: { not: null } } }, select: { followMasterPrice: true, product: { select: { parentId: true } } } }))
    for (const [found, follows] of [[base, true], [own, false]] as const) expect([...found].sort()).toEqual([...new Set(variants.filter((v) => v.followMasterPrice === follows).map((v) => v.product.parentId!))].sort())
    await expect(read('EBAY', { listed: 'blocked', locale: undefined })).rejects.toMatchObject({ code: 'locale_required' })
  })

  it('Shopify (ruling A): stored values only, said in meta; the store\'s listing market is GLOBAL', async () => {
    const sheet = await read('SHOPIFY')
    expect(sheet.scope).toMatchObject({ channel: 'SHOPIFY', marketplace: 'GLOBAL' })
    expect(sheet.meta.shopifyLive).toBe(false)
    expect(sheet.meta.notes).toEqual([SHOPIFY_STORED_NOTE])
    expect(sheet.totals).toMatchObject({ scope: 'channel', listedHere: 1, notListedHere: 1 })
    expect(row(sheet, SSR.b.root).listing).toBeNull()
  })

  it('Shopify (ruling A): a Shopify field shows a value only when Nexus stores one — a listing value or a mapping rule', () => {
    expect(storedInNexus({ source: 'channelExplicit' })).toBe(true)
    expect(storedInNexus({ source: null, mapped: { status: 'mapped' } })).toBe(true)
    expect(storedInNexus({ source: 'masterColumn', mapped: null })).toBe(false)
    expect(storedInNexus({ source: null, mapped: { status: 'unmapped' } })).toBe(false)
  })

  it('refuses listed= without a channel, Shared filters on a channel, and a status that does not exist', async () => {
    await expect(scoped(() => getCatalogueSheet({ market: 'IT', canEditPrice: true, canSee: () => true, listed: 'yes' }))).rejects.toMatchObject({ statusCode: 400, code: 'channel_required' })
    await expect(read('EBAY', { basePrice: 'none' })).rejects.toMatchObject({ statusCode: 400, code: 'invalid_filter' })
    await expect(read('EBAY', { status: 'foo' })).rejects.toMatchObject({ statusCode: 400, code: 'invalid_filter' })
  })
})
