/** Ads settings › Connections on the production schema. Every name and number is made up. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const start = new Date('2026-01-01T00:00:00Z'), sent = new Date('2026-02-03T10:00:00Z')

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const c = database.client
    for (const [marketplace, isActive, lastWriteAt] of [['IT', true, sent], ['DE', false, null]] as const) await c.amazonAdsConnection.create({ data: { profileId: `p-${marketplace}`, marketplace, region: 'EU', isActive, lastWriteAt, mode: 'sandbox' } })
    for (const [id, marketplace, liveBidWritesEnabled, status] of [['a', 'IT', true, 'ENABLED'], ['b', 'IT', false, 'PAUSED'], ['c', 'IT', true, 'ARCHIVED'], ['d', 'DE', false, 'ENABLED']] as const) await c.campaign.create({ data: { id, name: id, type: 'SP', marketplace, status, startDate: start, dailyBudget: 5, dailyBudgetCurrency: 'EUR', externalCampaignId: `x-${id}`, liveBidWritesEnabled } as never })
    const shop = await c.channelConnection.create({ data: { channelType: 'EBAY', isActive: true, accountLabel: 'Lamp shop', lastSyncError: 'Sign in again' } as never })
    for (const [id, status] of [['e1', 'RUNNING'], ['e2', 'ENDED']] as const) await c.ebayCampaign.create({ data: { id, channelConnectionId: shop.id, marketplace: 'EBAY_IT', externalCampaignId: `x-${id}`, name: id, fundingStrategy: 'STANDARD', status, startDate: start } as never })
    for (const [_mode, createdAt] of [['live', sent], ['sandbox', new Date('2026-02-04T10:00:00Z')]] as const) await c.campaignAction.create({ data: { channel: 'EBAY', actionType: 'set_ad_rate', entityType: 'CAMPAIGN', entityId: 'x-e1', payloadBefore: {}, payloadAfter: { _mode }, channelResponseStatus: 'SUCCESS', createdAt } as never })
  })
}, 180_000)
afterAll(async () => { await database?.close() })

describe('the markets and their doors', () => {
  it('counts the campaigns that still exist, how many are let in, and the last change that reached the shop', async () => {
    const { readConnections } = await import('./connections.js'), a = await inside(() => readConnections()), at = (id: string) => a.places.find((p) => p.id === id)
    expect(a.unread).toEqual([])
    expect(at('amazon-IT')).toMatchObject({ campaigns: 2, letIn: 1, write: false, lastChangeAt: sent.toISOString() })
    // Not read any more, but its campaigns are there: it stays in the list.
    expect(at('amazon-DE')).toMatchObject({ campaigns: 1, letIn: 0, lastChangeAt: null })
    // A change in the test mode of Nexus never reached the shop.
    expect(at('ebay-IT')).toMatchObject({ campaigns: 1, letIn: 1, lastChangeAt: sent.toISOString() })
    expect(a.ebay).toMatchObject([{ name: 'Lamp shop', error: 'Sign in again' }])
  })
})
