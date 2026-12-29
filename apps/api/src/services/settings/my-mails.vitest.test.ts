/**
 * The mails a person chose for themselves, on real SQL (PGlite), two businesses. Invented people; the mail service is a fake.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
type Database = Awaited<ReturnType<typeof import('../../test-support/formula-database.js').formulaDatabase>>
const held = vi.hoisted(() => ({ database: null as unknown }))
vi.mock('../../db.js', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  held.database = await formulaDatabase()
  return { default: (held.database as Database).client }
})
const post = vi.hoisted(() => ({ on: true, answer: { ok: true, dryRun: false } as { ok: boolean; dryRun: boolean; noAnswer?: boolean }, sent: [] as Array<{ to: string; subject: string; text: string }> }))
vi.mock('../email/transport.js', async (original) => ({ ...(await original<object>()), mailsLeave: () => post.on, sendEmail: async (mail: { to: string; subject: string; text: string }) => { post.sent.push(mail); return post.answer } }))
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { inQuietHours, readMyMails, saveMyMail, sendMyMails } from './my-mails.service.js'

const SECOND = 'test_mails_second_business'
const db = () => (held.database as Database).client
const inside = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const all = () => true, HOUR = 3_600_000
const NOON = new Date('2026-12-28T11:00:00Z'), at = (hours: number) => new Date(NOON.getTime() + hours * HOUR)
let n = 0
const order = (createdAt: Date, over: object = {}, workspaceId?: string) => inside(() => db().order.create({ data: { channel: 'EBAY', marketplace: 'DE', channelOrderId: `T-${++n}`, status: 'PROCESSING', totalPrice: '10', customerName: 'Lina Prova', customerEmail: 'lina@example.test', shippingAddress: {}, purchaseDate: createdAt, createdAt, items: { create: { sku: 'TEST-BOOT', quantity: 2, price: '5' } }, ...over } as never }), workspaceId)
const go = (now: Date, workspaceId?: string) => inside(() => sendMyMails(now), workspaceId)
const choose = (userId: string, id: string, mail = true, now = NOON) => inside(() => saveMyMail(userId, id, mail, all, now))

beforeAll(async () => {
  await db().workspace.create({ data: { id: SECOND, name: 'Second test business', createdByUserId: 'test', creationKey: 'test-mails-second' } })
  await db().role.create({ data: { id: 'r-orders', key: 'test-orders', name: 'Orders', permissions: ['pages.orders', 'returns.view'] } as never })
  await db().role.create({ data: { id: 'r-none', key: 'test-none', name: 'Nothing', permissions: ['pages.products'] } as never })
  for (const [id, role] of [['anna', 'r-orders'], ['bruno', 'r-none'], ['carla', 'r-orders']] as const) {
    await db().userProfile.create({ data: { id, email: `${id}@shop.example.test`, displayName: id, status: 'active', timezone: 'Europe/Rome' } })
    await db().workspaceMembership.create({ data: { workspaceId: LEGACY_WORKSPACE_ID, userId: id, status: 'active', roles: { create: { roleId: role } } } })
  }
}, 240_000)
afterAll(async () => { await (held.database as Database | null)?.close() }, 30_000)
beforeEach(async () => { post.sent = []; post.on = true; post.answer = { ok: true, dryRun: false }; await inside(async () => { await db().notificationPreference.deleteMany({}); await db().order.deleteMany({}); await db().outboundSyncQueue.deleteMany({}) }); await db().userProfile.updateMany({ data: { quietHoursStart: null, quietHoursEnd: null } }) })

describe('a choice from before', () => {
  it('🔴 sends nothing by itself; it is asked once, and a No is kept', async () => {
    await inside(() => db().notificationPreference.create({ data: { userId: 'anna', eventType: 'NEW_ORDER', email: true } }))
    await inside(() => db().notificationPreference.create({ data: { userId: 'anna', eventType: 'RETURN_REQUEST', email: true, digestCadence: 'off' } }))
    // A row of the whole business (no person) is nobody's choice.
    await inside(() => db().notificationPreference.create({ data: { eventType: 'SYNC_FAILURE', email: true } }))
    await order(NOON)
    expect(await go(at(2))).toEqual({ sent: 0, failed: 0 })
    const read = () => inside(() => readMyMails('anna', all))
    expect((await read()).items.map((x) => [x.id, x.mail, x.ask])).toEqual([['orders', false, true], ['returns', false, false], ['failed', false, false]])
    await choose('anna', 'orders', false)
    expect((await read()).items[0]).toMatchObject({ mail: false, ask: false })
    expect(await go(at(2))).toEqual({ sent: 0, failed: 0 })
  })
})
describe('the mails', () => {
  it('🔴 one mail with everything that came since the choice, then one an hour at most, and none without news', async () => {
    await order(at(-1)); await choose('anna', 'orders')
    await order(at(0.2)); await order(at(0.3), { customerName: 'Uwe Beispiel' })
    expect(await go(at(0.5))).toEqual({ sent: 0, failed: 0 })
    expect(await go(at(1))).toEqual({ sent: 1, failed: 0 })
    expect(post.sent[0]).toMatchObject({ to: 'anna@shop.example.test', subject: '2 new orders' })
    expect(post.sent[0].text).toContain('eBay DE, 2 pieces')
    // Mails are read on the way: no name and no address of a buyer.
    expect(post.sent[0].text).not.toMatch(/Prova|Uwe|lina@/)
    await order(at(1.2))
    expect((await go(at(1.9))).sent).toBe(0)
    expect((await go(at(2))).sent).toBe(1)
    expect(post.sent[1].subject).toBe('1 new order')
    expect((await go(at(4))).sent).toBe(0)
  })
  it('🔴 only who may see it, only in their business, and not after they switched it off', async () => {
    for (const id of ['anna', 'bruno', 'carla']) await choose(id, 'orders')
    await choose('carla', 'orders', false)
    await order(at(0.5)); await order(at(0.5), {}, SECOND)
    expect(await go(at(2), SECOND)).toEqual({ sent: 0, failed: 0 })
    expect(await go(at(2))).toEqual({ sent: 1, failed: 0 })
    expect(post.sent.map((m) => [m.to, m.subject])).toEqual([['anna@shop.example.test', '1 new order']])
    expect(await inside(() => saveMyMail('bruno', 'orders', true, () => false))).toEqual({ error: 'You may not see this, so it cannot be mailed to you.' })
    expect(await inside(() => saveMyMail('anna', 'NEW_ORDER', true, all))).toEqual({ error: 'Nexus has no such mail.' })
  })
  it('🔴 a cancelled order, the parcel of a swap and an old order of a first import are no news', async () => {
    await choose('anna', 'orders')
    await order(at(0.5), { status: 'CANCELLED' }); await order(at(0.5), { purchaseDate: new Date('2026-01-01') }); await order(at(0.5), { deletedAt: at(0.6) })
    expect(await go(at(2))).toEqual({ sent: 0, failed: 0 })
  })
  it('🔴 mails are off, quiet hours, or the service says no: nothing is lost', async () => {
    await choose('anna', 'orders'); await order(at(0.5))
    post.on = false
    expect(await go(at(2))).toEqual({ sent: 0, failed: 0 })
    post.on = true
    await db().userProfile.update({ where: { id: 'anna' }, data: { quietHoursStart: '12:00', quietHoursEnd: '15:00' } })
    expect((await go(at(2.5))).sent).toBe(0)
    post.answer = { ok: false, dryRun: false }
    expect(await go(at(3))).toEqual({ sent: 0, failed: 1 })
    post.answer = { ok: true, dryRun: false }
    expect(await go(at(3.2))).toEqual({ sent: 1, failed: 0 })
    expect(post.sent.at(-1)!.subject).toBe('1 new order')
    // No answer at all: it may have gone, so it does not go twice.
    await order(at(3.5)); post.answer = { ok: false, dryRun: false, noAnswer: true }
    expect(await go(at(4.5))).toEqual({ sent: 0, failed: 1 })
    post.answer = { ok: true, dryRun: false }
    expect((await go(at(6))).sent).toBe(0)
  })
  it('changes that did not arrive, after every try', async () => {
    await inside(() => saveMyMail('carla', 'failed', true, all, NOON))
    await db().role.update({ where: { id: 'r-orders' }, data: { permissions: ['pages.orders', 'returns.view', 'pages.syncLogs'] } as never })
    await inside(async () => { for (const [isDead, diedAt] of [[true, at(0.5)], [false, null]] as const) await db().outboundSyncQueue.create({ data: { targetChannel: 'EBAY', targetRegion: 'DE', payload: {}, syncType: 'PRICE_UPDATE', syncStatus: 'FAILED', isDead, diedAt } as never }) })
    expect(await go(at(2))).toEqual({ sent: 1, failed: 0 })
    expect(post.sent[0]).toMatchObject({ to: 'carla@shop.example.test', subject: '1 change did not arrive' })
  })
  it('quiet hours go over midnight, by the clock of the person', () => {
    const night = { quietHoursStart: '22:00', quietHoursEnd: '07:00', timezone: 'Europe/Rome' }, utc = (time: string) => new Date(`2026-12-28T${time}:00Z`)
    expect(['20:59', '21:00', '05:59', '06:00'].map((time) => inQuietHours(night, utc(time)))).toEqual([false, true, true, false])
    expect(inQuietHours({ ...night, timezone: 'no/where' }, utc('21:00'))).toBe(true)
    expect(inQuietHours({ ...night, quietHoursEnd: null }, utc('23:00'))).toBe(false)
  })
})
