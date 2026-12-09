/**
 * Bulk operations PAGE-3b2 (12-09) — a family with NO category on a channel reads the same alone and on a page of many.
 *
 * Measured on the review copy (eBay · IT, page 1 of 25 families): a family with no eBay category had its title and price held
 * "Not applicable to this category." when read beside families that have one, while its own read (the studio's) left them
 * editable. The page's columns were built for the other families' categories only, so they all carried those product
 * types. Now such a family's rows are judged against the channel's generic columns — the set its own read builds.
 *
 * In-process PostgreSQL (PGlite). Run: cd apps/api && npx vitest run src/services/pim/studio-sheet-uncategorised.vitest.test.ts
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
import { SSR, seedStudioFamilies } from '../../test-support/studio-sheet-families.js'
import { getStudioSheet, readStudioFamilies } from './studio-sheet.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const AT = new Date('2026-01-01T00:00:00.000Z')
const EBAY_CATEGORY = '177104'

/** A family (a root and its sizes) listed on eBay · IT, with or without an eBay category on its listings. */
async function family(root: string, sizes: string[], category: string | null) {
  for (const [id, size] of [[root, null], ...sizes.map((s) => [`${root}-${s.toLowerCase()}`, s] as const)] as const) {
    await prisma.product.create({ data: { id, sku: id.toUpperCase(), name: `Uncat ${id}`, basePrice: 40, isParent: size === null, parentId: size ? root : null,
      productType: 'OUTERWEAR', variationAxes: ['Size'], brand: 'RootsBrand', ...(size ? { variantAttributes: { Size: size } } : {}), createdAt: AT } as never })
    await prisma.channelListing.create({ data: { id: `unc-l-${id}`, productId: id, channel: 'EBAY', marketplace: 'IT', channelMarket: 'EBAY_IT', region: 'EU',
      channelConnectionId: SSR.account.EBAY, listingStatus: 'ACTIVE', isPublished: true, price: 49.9, quantity: 5, createdAt: AT,
      ...(category ? { platformAttributes: { categoryId: category } } : {}) } as never })
  }
}

const WITH = 'unc-with'
const WITHOUT = 'unc-without'
const EXTRA = Array.from({ length: 23 }, (_, i) => `unc-x-${String(i + 1).padStart(2, '0')}`)

beforeAll(() => scoped(async () => {
  await seedStudioFamilies(prisma)
  await family(WITH, ['M', 'L'], EBAY_CATEGORY)
  await family(WITHOUT, ['M', 'L'], null)
  for (const root of EXTRA) await family(root, ['M'], EBAY_CATEGORY)
}), 180_000)
afterAll(async () => { await state.db?.close() }, 60_000)

const ebay = { market: 'IT', locale: 'it', canEditPrice: true, scope: 'channel' as const, channel: 'EBAY', accountId: SSR.account.EBAY }
type Row = { id: string; aliasId: string | null; values: Record<string, { editable?: boolean; writable?: boolean; writeBlockedReason?: string | null }> }
/** Every row's writable cells, by row: what a person may type into. */
const writable = (rows: Row[]) => Object.fromEntries(rows.filter((r) => r.aliasId === null).map((r) => [r.id,
  Object.entries(r.values).filter(([, c]) => c.editable && c.writable).map(([key]) => key).sort()]))
const blockedWords = (rows: Row[]) => [...new Set(rows.flatMap((r) => Object.values(r.values).map((c) => c.writeBlockedReason).filter(Boolean)))]

describe('PAGE-3b2 — a family with no eBay category: the same writable cells alone and on a page of 25', () => {
  it('alone (the studio\'s read) and inside a 25-family page with categorised families: equal writable cells, title and price among them', async () => {
    const alone = await scoped(() => getStudioSheet({ ...ebay, productId: WITHOUT }))
    const page = await scoped(() => readStudioFamilies({ ...ebay, rootIds: [WITH, WITHOUT, ...EXTRA] }))
    expect(page.families).toHaveLength(25)
    const inside = page.families.find((f) => f.family.id === WITHOUT)!
    const a = writable(alone.rows as Row[])
    expect(writable(inside.rows as Row[])).toEqual(a)
    // The cells the review copy held: the title and the price take a value on every listed row.
    for (const keys of Object.values(a)) expect(keys).toEqual(expect.arrayContaining(['name', 'price']))
    expect(blockedWords(inside.rows as Row[])).not.toContain('Not applicable to this category.')
  })

  it('a family WITH a category reads as before: alone and on the page, equal writable cells', async () => {
    const alone = await scoped(() => getStudioSheet({ ...ebay, productId: WITH }))
    const page = await scoped(() => readStudioFamilies({ ...ebay, rootIds: [WITH, WITHOUT, ...EXTRA] }))
    expect(writable(page.families.find((f) => f.family.id === WITH)!.rows as Row[])).toEqual(writable(alone.rows as Row[]))
  })

  it('positive control: the page\'s own columns are the categorised families\' (the generic set is used only for the family without one)', async () => {
    const page = await scoped(() => readStudioFamilies({ ...ebay, rootIds: [WITH, WITHOUT] }))
    const title = page.columns.find((c) => c.key === 'name') as { applicableProductTypes?: string[] } | undefined
    expect(title?.applicableProductTypes).toEqual([EBAY_CATEGORY])
  })
})
