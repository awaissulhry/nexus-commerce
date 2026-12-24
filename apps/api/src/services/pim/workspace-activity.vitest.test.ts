/**
 * "All activity" of a product, on real SQL. The Shared page asked for edits that say `layer: master`, and a new photo, new
 * axes, a category or the creation of the product write no layer: none of them was ever shown. In-process PostgreSQL with
 * the generated schema; every id and name is invented.
 */
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 60_000 })
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { getWorkspaceActivity } from './workspace-observations.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const ids: Record<string, string> = {}

beforeAll(() => scoped(async () => {
  await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'IT', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } as never })
  ids.account = (await prisma.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'A', isActive: true, isPrimary: true, externalAccountId: 'FAKE-A' } as never })).id
  ids.parent = (await prisma.product.create({ data: { sku: 'ACT', name: 'act', basePrice: 10, isParent: true } as never })).id
  ids.child = (await prisma.product.create({ data: { sku: 'ACT-1', name: 'act 1', basePrice: 10, parentId: ids.parent } as never })).id
  let minute = 0
  const event = (eventType: string, data: unknown, metadata: unknown, aggregateId = ids.parent) => prisma.productEvent.create({ data: {
    aggregateId, aggregateType: 'Product', eventType, ...(data ? { data } : {}), ...(metadata ? { metadata } : {}), createdAt: new Date(Date.UTC(2026, 0, 1, 10, ++minute)) } as never })
  await event('PRODUCT_CREATED', { sku: 'ACT' }, { source: 'OPERATOR', userId: 'u1' })
  await event('IMAGES_UPDATED', { source: 'upload-cloudinary' }, null, ids.child)
  await event('PRODUCT_UPDATED', { variationAxes: ['Size'] }, { source: 'OPERATOR' })
  await event('BULK_OP_APPLIED', { fields: [{ field: 'name', value: 'x' }] }, { layer: 'master', channel: null })
  await event('BULK_OP_APPLIED', { fields: [{ field: 'name', value: 'x' }] }, { layer: 'language', language: 'de' })
  await event('BULK_OP_APPLIED', { fields: [{ field: 'title', value: 'x' }] }, { layer: 'channel', channel: 'AMAZON', marketplace: 'IT', accountId: ids.account, aliasKey: '' })
  await event('FLAT_FILE_IMPORTED', { channel: 'AMAZON', marketplace: 'IT' }, { source: 'IMPORT' })
}), 120_000)
afterAll(async () => { await state.db?.close?.() }, 60_000)

it('the Shared page shows everything that happened to the product itself, and nothing of one market', async () => {
  const page = await scoped(() => getWorkspaceActivity({ productId: ids.parent, scope: 'master' }))
  expect(page.events.map(e => [e.eventType, e.sku])).toEqual([
    ['BULK_OP_APPLIED', 'ACT'], ['BULK_OP_APPLIED', 'ACT'], ['PRODUCT_UPDATED', 'ACT'], ['IMAGES_UPDATED', 'ACT-1'], ['PRODUCT_CREATED', 'ACT'],
  ])
})

it('a market shows its own changes only', async () => {
  const page = await scoped(() => getWorkspaceActivity({ productId: ids.parent, channel: 'AMAZON', marketplace: 'IT', accountId: ids.account }))
  expect(page.events.map(e => (e.data as { fields?: Array<{ field: string }> }).fields?.[0]?.field)).toEqual(['title'])
})
