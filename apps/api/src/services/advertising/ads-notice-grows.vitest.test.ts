/** Ten refused bids of one press are refused one by one: the person reads one notice, not ten. Against PostgreSQL; made-up names. */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { closeWorld, db, dbMock, inside, openWorld, resetWorld } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
const { growNotice } = await import('./ads-notice-grows.js')

const MINUTE = 60_000
const refused = (word: string, campaignId = 'c', now?: Date) => inside(() => growNotice({
  type: 'ads_wish_refused', campaignId, lines: [`Test campaign · ${word}`], href: '/marketing/ads/campaigns',
  title: (n) => `${n} refused`, body: (lines) => lines.join('\n'),
}, now))
const notices = () => inside(() => db().notification.findMany({ orderBy: { createdAt: 'asc' }, select: { id: true, userId: true, title: true, body: true, meta: true } }))

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 })
beforeAll(openWorld)
afterAll(closeWorld)
beforeEach(async () => {
  await resetWorld()
  await inside(async () => {
    await db().notification.deleteMany({})
    for (const id of ['n-1', 'n-2']) await db().userProfile.upsert({ where: { id }, update: { status: 'active' }, create: { id, email: `${id}@example.test`, displayName: id, passwordHash: 'x', status: 'active' } as never })
  })
})

it('what comes one by one for a campaign is one notice for each person, and it grows', async () => {
  for (let k = 0; k < 10; k++) await refused(`word ${k}`)
  const all = (await notices()).filter((n) => ['n-1', 'n-2'].includes(n.userId))
  expect(all.map((n) => n.title)).toEqual(['10 refused', '10 refused'])
  expect(all[0]!.body!.split('\n')).toEqual(Array.from({ length: 10 }, (_, k) => `Test campaign · word ${k}`))
})

it('one of two people has read it: the new lines reach that person too', async () => {
  await refused('word 1'); await inside(() => db().notification.updateMany({ where: { userId: 'n-1' }, data: { readAt: new Date() } })); await refused('word 2')
  const all = await inside(() => db().notification.findMany({ where: { userId: { in: ['n-1', 'n-2'] } }, select: { userId: true, title: true, readAt: true } }))
  expect(all.filter((n) => !n.readAt).map((n) => n.title)).toEqual(['2 refused', '2 refused'])
})

it('another campaign, and one of long ago: each a new notice', async () => {
  await refused('word 1'); await refused('word 2', 'other'); expect((await notices()).filter((n) => n.userId === 'n-1').map((n) => n.title)).toEqual(['1 refused', '1 refused'])
  await inside(() => db().notification.updateMany({ data: { createdAt: new Date(Date.now() - 20 * MINUTE) } })); await refused('word 4')
  expect((await notices()).filter((n) => n.userId === 'n-1')).toHaveLength(3)
})
