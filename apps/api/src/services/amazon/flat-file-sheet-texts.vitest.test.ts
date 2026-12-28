/**
 * The old Amazon flat file never shows, saves or sends a text that is older than the product sheet's, and never sends a row
 * whose market may be closed.
 *
 * 🔴 WHAT THIS GUARDS. The page showed its own saved copy: a title written in the sheet since was invisible there, and a send
 * put the old one live. (What happens when the check itself fails: `routes/amazon-flat-file-submit.presence.vitest.test.ts`.)
 *
 * PGlite behind the real page service, the real sheet writer and the real resolver. No call to Amazon. Every SKU is invented.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn() }))
vi.mock('../outbound-enqueue.js', () => ({ fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../product-event.service.js', () => ({ productEventService: { emit: vi.fn(), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('../pim/readiness-index.service.js', async () => (await import('../../test-support/readiness-module-mock.js')).readinessModuleMock(vi.fn(), { reconcileFamilyReadiness: vi.fn() }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { writeContent } from '../pim/content-write.js'
import { AmazonFlatFileService } from './flat-file.service.js'
import { rowsToSend, rowsWithOldTexts, SHEET_MARKS } from './flat-file-sheet-texts.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const service = new AmazonFlatFileService(prisma as never, { getSchema: async () => { throw new Error('no schema in this test') } } as never)
let id = '', account = ''
const load = async () => (await service.getExistingRows('IT', undefined, id))[0] as Record<string, any>
const save = (row: Record<string, any>) => service.syncRowsToPlatform([row] as never, 'IT')
/** What a person does in the product sheet's Amazon Italy tab. */
const sheet = (values: Record<string, unknown>) => writeContent({ productId: id, label: 'Text', values, address: { tier: 'pin', language: 'it', coordinate: { channel: 'AMAZON', market: 'IT', accountId: account } } })

beforeAll(() => scoped(async () => {
  await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: 'APJ6JRA9NG5V4' } as never })
  account = (await prisma.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'one', isActive: true, externalAccountId: 'SELLER' } as never })).id
}), 180_000)
afterAll(async () => { await state.db?.close() }, 60_000)
beforeEach(() => scoped(async () => {
  await prisma.channelListingTranslation.deleteMany(); await prisma.channelListing.deleteMany(); await prisma.product.deleteMany()
  id = (await prisma.product.create({ data: { sku: 'T-FLAT', name: 'Shared title', description: 'Shared text', basePrice: 10, productType: 'COAT' } })).id
  await prisma.channelListing.create({ data: { productId: id, channel: 'AMAZON', marketplace: 'IT', region: 'IT', channelMarket: 'AMAZON_IT', channelConnectionId: account, isPublished: true, listingStatus: 'ACTIVE' } as never })
  // A copy as the old page saved it before this rule: no marks.
  await save({ ...(await load()), item_name: 'Old flat title', product_description: 'Old flat text', bullet_point_1: 'Old one', bullet_point_2: 'Old two' })
}))

describe('a newer text of the product sheet wins', () => {
  it('🔴 title, text and bullets written in the sheet after the copy was saved are shown, not the copy', () => scoped(async () => {
    expect(await load()).toMatchObject({ item_name: 'Old flat title', product_description: 'Old flat text', bullet_point_1: 'Old one', bullet_point_2: 'Old two' })
    await sheet({ title: 'New sheet title', bulletPoints: ['New one'] })
    expect(await load()).toMatchObject({ item_name: 'New sheet title', product_description: 'Old flat text', bullet_point_1: 'New one', bullet_point_2: '' })
  }))

  it('🔴 also for a copy from before the marks existed', () => scoped(async () => {
    await sheet({ title: 'New sheet title' })
    const row = await prisma.channelListing.findFirstOrThrow({ where: { productId: id } })
    const { [SHEET_MARKS]: _marks, ...old } = row.flatFileSnapshot as Record<string, unknown>
    await prisma.channelListing.update({ where: { id: row.id }, data: { flatFileSnapshot: old as never } })
    expect((await load()).item_name).toBe('New sheet title')
  }))

  it('a text typed in the old page after the sheet was written is the newer one, and stays after the save', () => scoped(async () => {
    await sheet({ title: 'Sheet title' })
    const row = { ...(await load()), item_name: 'Typed in the old page' }
    expect(await rowsWithOldTexts([row], 'IT')).toEqual([])
    await save(row)
    expect((await load()).item_name).toBe('Typed in the old page')
    await sheet({ title: 'Sheet title again' })
    expect((await load()).item_name).toBe('Sheet title again')
  }))

  it('🔴 an open page with the text from before may neither save nor send that row; after a reload it may', () => scoped(async () => {
    const open = await load()
    await sheet({ title: 'New sheet title' })
    const { sendable, held } = await rowsToSend([open], 'IT')
    expect(sendable).toEqual([])
    expect(held).toEqual([{ sku: 'T-FLAT', error: expect.stringContaining('The product sheet has a newer title for T-FLAT') }])
    // A page from before this rule sends no marks: it is judged by its words.
    expect(await rowsWithOldTexts([{ ...open, [SHEET_MARKS]: undefined }], 'IT')).toHaveLength(1)
    expect((await rowsToSend([await load()], 'IT')).held).toEqual([])
  }))

  it('save, change again, send: the page\'s own saves are never taken for a text of the sheet', () => scoped(async () => {
    const row = { ...(await load()), item_name: 'First change', _version: undefined }
    await save(row)
    expect(await rowsWithOldTexts([{ ...row, item_name: 'Second change', bullet_point_1: 'Other' }], 'IT')).toEqual([])
  }))
})

describe('a closed market', () => {
  it('🔴 a closed offer is held with its reason, the open ones go', () => scoped(async () => {
    await prisma.product.create({ data: { sku: 'T-OPEN', name: 'Open', basePrice: 10 } })
    await prisma.channelListing.updateMany({ where: { productId: id }, data: { offerClosedAt: new Date() } })
    const { sendable, held } = await rowsToSend([{ item_sku: 'T-FLAT' }, { item_sku: 'T-OPEN' }], 'it')
    expect(sendable.map((r) => r.item_sku)).toEqual(['T-OPEN'])
    expect(held).toEqual([{ sku: 'T-FLAT', error: expect.stringContaining('T-FLAT is closed on Amazon IT') }])
  }))
})
