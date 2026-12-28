/**
 * Who changed the target of a campaign, or the limit for a person's own bids, stands in the change log: these two were saved
 * without a line, so nobody could see who moved the number that the bids go toward. On a real PostgreSQL (PGlite).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { seedAdsFixture } from '../../test-support/ads-fixtures.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, p) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), p) as unknown }) }
})
const { setBidAutomation, setCpcCeiling } = await import('./campaign-settings.service.js')

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const lines = () => inside(() => database.client.advertisingActionLog.findMany({ where: { entityId: 'c-it' }, orderBy: { createdAt: 'asc' }, select: { userId: true, actionType: true, payloadBefore: true, payloadAfter: true } }))

describe('a setting of a campaign that ends in Nexus', () => {
  beforeAll(async () => { database = await formulaDatabase(); await inside(() => seedAdsFixture(database.client)) }, 180_000)
  afterAll(async () => { await database?.close() }, 30_000)

  it('one line with the person, from what to what; none when nothing moved, none when the caller writes its own', async () => {
    await inside(() => setBidAutomation('c-it', { targetAcos: 0.3 }, 'user:ada'))
    await inside(() => setBidAutomation('c-it', { targetAcos: 0.3 }, 'user:ada'))
    await inside(() => setBidAutomation('c-it', { targetAcos: 0.25 }))
    await inside(() => setBidAutomation('c-it', { bidAutomation: true }, 'user:ada'))
    await inside(() => setBidAutomation('c-it', { targetAcos: null }, 'user:bo'))
    await inside(() => setCpcCeiling('c-it', { enabled: true, multiple: 2 }, 'user:ada'))
    await inside(() => setCpcCeiling('c-it', { enabled: false }, 'user:ada'))
    const [first, ...rest] = await lines()
    expect(first).toMatchObject({ userId: 'user:ada', actionType: 'set_campaign_goal', payloadAfter: { targetAcos: 0.3 } })
    expect(rest).toEqual([
      { userId: 'user:bo', actionType: 'set_campaign_goal', payloadBefore: { targetAcos: 0.25 }, payloadAfter: { targetAcos: null } },
      { userId: 'user:ada', actionType: 'set_campaign_own_bid_limit', payloadBefore: { multiple: null }, payloadAfter: { multiple: 2 } },
      { userId: 'user:ada', actionType: 'set_campaign_own_bid_limit', payloadBefore: { multiple: 2 }, payloadAfter: { multiple: null } },
    ])
  })
  it('a campaign that is not there: no line', async () => {
    const before = (await lines()).length
    expect(await inside(() => setBidAutomation('nobody', { targetAcos: 0.3 }, 'user:ada'))).toMatchObject({ status: 404 })
    expect((await lines()).length).toBe(before)
  })
})
