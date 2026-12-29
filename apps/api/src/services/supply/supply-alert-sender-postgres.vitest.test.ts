/**
 * FBA v3 FB-7 — low-stock alerts really sent, on a REAL PostgreSQL through the workspace-scoped client:
 *
 *   first seed   no seededAt → the first event stores it and sends nothing; an event older than it sends nothing; two
 *                first events at once store ONE time
 *   defaults     the Owner's picks per level: Out → in-app + e-mail (Owner + Buyers) + webhook; Critical → in-app +
 *                e-mail (Buyers) + webhook; Low and Back to OK → in-app + webhook; Over off; OK after Low says nothing
 *   webhook      signed HMAC-SHA256 with the subscription's secret, X16's body, attempts / answer / time on the row; a
 *                500 three times → FAILED, 3 POSTs, the Owner told in the bell
 *   first night  one movement event seeds; the recompute then finds SKUs never seen before at Out: no alert at all, and
 *                the next real change of such a SKU alerts
 *   dedupe       the same event delivered again claims and sends nothing
 *   snooze       a snoozed Buyer's rows are SKIPPED; Out breaks the snooze
 *   quiet hours  in-app now, e-mail + webhook WAITING; Out comes through; released at the end of quiet hours as ONE
 *                e-mail per person and ONE POST, once
 *   filters      a SKU without a sale in 60 days, or of a brand not picked, alerts nobody
 *   brand wall   another business's SKU is not found from here; its own event reaches only its own people
 *   digest       due at 07:30 Rome Mon–Sat, one e-mail per recipient + one supply.digest POST, once per day; nothing at
 *                risk → nothing sent
 *   test         "Send a test" posts once per press
 *
 * The webhook is a local http server on 127.0.0.1 (lib/outbound-webhook.ts test seams); e-mail is a fake transport.
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway local PostgreSQL); SKIPS without it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHmac, randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { EventPayload } from '@nexus/events'
import type { SupplyStatus } from '@nexus/shared/supply-status'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', () => ({
  default: new Proxy({} as Record<string, unknown>, {
    get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string],
  }),
}))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { addJobSafely: vi.fn(async () => undefined), outboundSyncQueue: queue, readCacheQueue: queue,
    searchIndexQueue: queue, channelSyncQueue: queue, bulkJobQueue: queue, redis: { connection: null } }
})

type Payload = EventPayload<'supply.status_changed'>
const WS = 'nexus_legacy_workspace'
const OTHER_WS = `sas-other-${randomUUID().slice(0, 8)}`
const SECRET = 'whsec-fb7-test'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(workspaceId: string, work: () => Promise<T>) =>
  withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)

// Monday 14 Dec 2026; Rome = UTC+1.
let clock = new Date('2026-12-14T08:00:00.000Z')
const emails: Array<{ to: string | string[]; subject: string; html: string; text?: string; from?: string }> = []
/** The subject without the name of the business in front of it. */
const afterName = (e: { subject: string }) => e.subject.split(' · ').slice(1).join(' · ')
const posts: Array<{ headers: Record<string, string | string[] | undefined>; body: string }> = []
let answer = 200

const ids = { owner: '', buyer: '', otherOwner: '', p1: '', p3: '', dead: '', other: '', foreign: '', hook: '' }
const status = (productId: string, sku: string, level: SupplyStatus['level'], page: SupplyStatus['next']['page'] = 'replenishment'): SupplyStatus => ({
  productId, sku, name: `${sku} name`, level, rule: 'test',
  where: {
    which: 'OWN',
    own: { lane: 'OWN', level, rule: 'test', basis: 'COVER', units: level === 'OUT' ? 0 : 5, coverDays: level === 'OUT' ? 0 : 3, leadTimeDays: 10, speed: 1 },
    fba: null,
  },
  coverDays: { own: level === 'OUT' ? 0 : 3, fba: null },
  next: { words: `Do the ${page} step`, page, href: page ? `/fulfillment/${page}?sku=${sku}` : null, waits: false, late: false },
  pipeline: { po: { onOrderUnits: 0, draftUnits: 0, first: null }, inbound: { units: 0, first: null }, fba: { inPlans: 0, inDrafts: 0, inTransit: 0, sendQty: null, capReason: null } },
  ads: null,
})
let statuses: SupplyStatus[] = []

describe.skipIf(!serverUrl)(`supply alerts really sent on real PostgreSQL (needs ${CONCURRENT_PG_ENV})`, () => {
  let sender: typeof import('./supply-alert-sender.service.js')
  let settings: typeof import('./supply-alert-settings.service.js')
  let server: Server
  const q = async (sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows
  const payload = (productId: string, sku: string, from: Payload['to']['level'] | null, to: Payload['to']['level'], at = clock): Payload => ({
    productId, sku, from: from ? { level: from, nextPage: 'replenishment' } : null,
    to: { level: to, nextPage: 'replenishment', nextWords: 'Draft a PO for 120' }, cause: 'movement', at: at.toISOString(),
  })
  const env = (p: Payload, id = randomUUID()) => ({ id, type: 'supply.status_changed' as const, payload: p })
  // The relay hands the consumer what the outbox holds: the event row is there too (the quiet-hours release reads it).
  const send = async (workspaceId: string, p: Payload, id: string = randomUUID()) => {
    await q(`INSERT INTO "EventOutbox" (id, "workspaceId", "eventId", type, context, subject, "correlationId", source, payload, "occurredAt")
      SELECT $1,$2,$3,'supply.status_changed','fulfillment',$4,$5,'test',$6,$7 WHERE NOT EXISTS (SELECT 1 FROM "EventOutbox" WHERE "eventId" = $3)`,
    [randomUUID(), workspaceId, id, p.productId, randomUUID(), JSON.stringify(p), p.at])
    return inBusiness(workspaceId, () => sender.sendSupplyAlerts(env(p, id)))
  }
  const deliveries = (workspaceId = WS) => q('SELECT * FROM "SupplyAlertDelivery" WHERE "workspaceId" = $1 ORDER BY "createdAt", channel, recipient', [workspaceId])
  const bell = (userId: string, type = 'supply-level') => q('SELECT * FROM "Notification" WHERE "userId" = $1 AND type = $2 ORDER BY "createdAt"', [userId, type])
  const reset = async () => {
    await q('DELETE FROM "SupplyAlertDelivery"')
    await q('DELETE FROM "Notification"')
    await q('DELETE FROM "SupplyAlertSnooze"')
    emails.length = 0
    posts.length = 0
    answer = 200
  }

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    process.env.NEXUS_WEB_URL = 'https://app.example.test'
    database = await concurrentDatabase({ maxConnections: 6 })
    server = createServer((req, res) => {
      let body = ''
      req.on('data', (c) => { body += c })
      req.on('end', () => {
        posts.push({ headers: req.headers, body })
        res.statusCode = answer
        res.end(answer === 200 ? 'ok' : 'receiver broke')
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const port = (server.address() as AddressInfo).port

    sender = await import('./supply-alert-sender.service.js')
    settings = await import('./supply-alert-settings.service.js')
    sender.setSupplyAlertSenderDeps({
      now: () => clock,
      sendEmail: async (msg) => { emails.push(msg as never); return { ok: true, provider: 'resend', dryRun: false, messageId: randomUUID() } },
      webhookTransport: { allowHttp: true, isAllowed: () => true },
      sleep: async () => undefined,
      readStatuses: async () => ({ statuses, pooled: new Set(), fbaRead: null, warnings: [], generatedAt: clock.toISOString() }),
    })

    await q('INSERT INTO "Workspace" (id,name,"createdByUserId","creationKey","updatedAt") VALUES ($1,\'Other business fixture\',\'test\',$1,now())', [OTHER_WS])
    // The other business has none: its mails are refused in words (below).
    await inBusiness(WS, () => database.client.brandSettings.create({ data: { contactEmail: 'office@example.test' } }))
    const role = async (key: string) => {
      await q(`INSERT INTO "Role" (id,key,name,"isSystem","updatedAt") VALUES ($1,$2,$2,true,now()) ON CONFLICT (key) DO NOTHING`, [randomUUID(), key])
      return (await q('SELECT id FROM "Role" WHERE key = $1', [key]))[0].id as string
    }
    const ownerRole = await role('OWNER')
    const buyerRole = await role('OPS_MANAGER')
    const person = async (workspaceId: string, email: string, roleId: string) => {
      const id = randomUUID()
      const member = randomUUID()
      await q(`INSERT INTO "UserProfile" (id,email,status,"updatedAt") VALUES ($1,$2,'active',now())`, [id, email])
      await q(`INSERT INTO "WorkspaceMembership" (id,"workspaceId","userId",status,"updatedAt") VALUES ($1,$2,$3,'active',now())`, [member, workspaceId, id])
      await q(`INSERT INTO "WorkspaceMemberRole" ("membershipId","roleId") VALUES ($1,$2)`, [member, roleId])
      return id
    }
    ids.owner = await person(WS, `owner-${randomUUID().slice(0, 6)}@example.test`, ownerRole)
    ids.buyer = await person(WS, `buyer-${randomUUID().slice(0, 6)}@example.test`, buyerRole)
    ids.otherOwner = await person(OTHER_WS, `other-${randomUUID().slice(0, 6)}@example.test`, ownerRole)

    const product = async (workspaceId: string, sku: string, brand: string, sold: boolean) => {
      const id = randomUUID()
      await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, brand, "basePrice", "totalStock", "updatedAt") VALUES ($1,$2,$3,$4,$5,10,0,now())`, [id, workspaceId, sku, `${sku} name`, brand])
      if (sold) {
        await q(`INSERT INTO "DailySalesAggregate" (id, "workspaceId", sku, channel, marketplace, day, "unitsSold", "updatedAt") VALUES ($1,$2,$3,'AMAZON','IT','2026-12-10',2,now())`, [randomUUID(), workspaceId, sku])
      }
      return id
    }
    ids.p1 = await product(WS, 'GALE-JKT-BLK-M', 'GALE', true)
    ids.p3 = await product(WS, 'GALE-GLV-RED-XL', 'GALE', true)
    ids.dead = await product(WS, 'DEAD-SKU-1', 'GALE', false)
    ids.other = await product(WS, 'AIREON-VEST-L', 'AIREON', true)
    ids.foreign = await product(OTHER_WS, 'MOTO-GLV-1', 'MOTO', true)
    ids.hook = randomUUID()
    await q(`INSERT INTO "NotificationWebhook" (id, "workspaceId", label, url, "secretHash", "secretPrefix", events, "updatedAt") VALUES ($1,$2,'Slack','http://127.0.0.1:${port}/hook',$3,'whsec-fb',ARRAY['SUPPLY_STATUS'],now())`, [ids.hook, WS, SECRET])
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    delete process.env.NEXUS_WEB_URL
    sender?.setSupplyAlertSenderDeps(null)
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
    await database?.close()
  }, 60_000)

  beforeEach(async () => { await reset() })

  it('first seed is silent: the first event stores seededAt and sends nothing; older events stay silent; two at once agree', async () => {
    clock = new Date('2026-12-14T08:00:00.000Z')
    const [a, b] = await Promise.all([
      send(WS, payload(ids.p1, 'GALE-JKT-BLK-M', 'LOW', 'OUT', new Date('2026-12-13T08:00:00.000Z'))),
      send(WS, payload(ids.other, 'AIREON-VEST-L', 'LOW', 'CRITICAL', new Date('2026-12-13T08:00:00.000Z'))),
    ])
    // Both silent: each either stored the seed or found it stored (and the event older than it).
    for (const r of [a, b]) expect(['seeded', 'before-seed']).toContain(r.result)
    expect([a.result, b.result]).toContain('seeded')
    const rows = await q('SELECT "seededAt" FROM "SupplyAlertSetting" WHERE "workspaceId" = $1', [WS])
    expect(rows).toHaveLength(1)
    expect((await inBusiness(WS, () => settings.readSupplyAlertSettings())).seededAt).toBe('2026-12-14T08:00:00.000Z')
    clock = new Date('2026-12-14T08:05:00.000Z')
    // A backlog event from before the seed: nothing.
    expect((await send(WS, payload(ids.p1, 'GALE-JKT-BLK-M', 'LOW', 'OUT', new Date('2026-12-14T07:59:00.000Z')))).result).toBe('before-seed')
    expect(await deliveries()).toHaveLength(0)
    expect(emails).toHaveLength(0)
    expect(posts).toHaveLength(0)
    // Pick the webhook for the next tests (settings save keeps seededAt).
    await inBusiness(WS, () => settings.saveSupplyAlertSettings({ webhookId: ids.hook }, null))
    expect((await inBusiness(WS, () => settings.readSupplyAlertSettings())).seededAt).toBe('2026-12-14T08:00:00.000Z')
  })

  it('the Owner\'s defaults per level: Out, Critical, Low, Back to OK; Over off; OK after Low says nothing', async () => {
    clock = new Date('2026-12-14T09:00:00.000Z') // 10:00 Rome, not quiet
    statuses = [status(ids.p1, 'GALE-JKT-BLK-M', 'OUT')]
    const out = await send(WS, payload(ids.p1, 'GALE-JKT-BLK-M', 'CRITICAL', 'OUT'))
    expect(out).toMatchObject({ result: 'sent', inApp: 2, emails: 2, webhooks: 1, waiting: 0, failed: 0 })
    expect(await bell(ids.owner)).toHaveLength(1)
    const [entry] = await bell(ids.buyer)
    expect(entry).toMatchObject({ severity: 'danger', title: 'GALE-JKT-BLK-M name is out', entityType: 'Product', entityId: ids.p1, href: '/fulfillment/replenishment?sku=GALE-JKT-BLK-M' })
    expect(entry.body).toContain('Own 0 sellable')
    expect(entry.meta).toMatchObject({ change: 'Critical → Out', level: 'OUT', sku: 'GALE-JKT-BLK-M' })
    expect(emails.map((e) => e.to).sort()).toHaveLength(2)
    expect(emails[0]!.subject).toBe('Xavia · GALE-JKT-BLK-M Critical → Out')
    expect(emails[0]!.html).toContain(`https://app.example.test/w/${WS}/fulfillment/replenishment?sku=GALE-JKT-BLK-M`)
    // The webhook: signed with the subscription's secret, X16's body.
    expect(posts).toHaveLength(1)
    expect(posts[0]!.headers['x-nexus-event']).toBe('supply.status_changed')
    expect(posts[0]!.headers['x-nexus-signature']).toBe(`sha256=${createHmac('sha256', SECRET).update(posts[0]!.body).digest('hex')}`)
    expect(JSON.parse(posts[0]!.body)).toMatchObject({ event: 'supply.status_changed', business: 'Xavia', sku: 'GALE-JKT-BLK-M', from: 'CRITICAL', to: 'OUT', alert: 'OUT', own: { sellable: 0 } })
    const hookRow = (await deliveries()).find((r) => r.channel === 'WEBHOOK')
    expect(hookRow).toMatchObject({ status: 'SENT', attempts: 1, answerStatus: 200, recipient: ids.hook, level: 'OUT', fromLevel: 'CRITICAL' })
    expect(hookRow.answerMs).not.toBeNull()
    expect((await deliveries()).every((r) => r.status === 'SENT')).toBe(true)

    await reset()
    const crit = await send(WS, payload(ids.p1, 'GALE-JKT-BLK-M', 'LOW', 'CRITICAL'))
    expect(crit).toMatchObject({ inApp: 1, emails: 1, webhooks: 1 })
    expect(await bell(ids.owner)).toHaveLength(0)
    expect(emails.map((e) => e.to)).toEqual([expect.stringMatching(/^buyer-/)])

    await reset()
    expect(await send(WS, payload(ids.p1, 'GALE-JKT-BLK-M', 'OK', 'LOW'))).toMatchObject({ inApp: 1, emails: 0, webhooks: 1 })
    await reset()
    expect(await send(WS, payload(ids.p1, 'GALE-JKT-BLK-M', 'CRITICAL', 'OK'))).toMatchObject({ inApp: 1, emails: 0, webhooks: 1 })
    expect((await bell(ids.buyer))[0]).toMatchObject({ severity: 'success', title: 'GALE-JKT-BLK-M name is back to OK' })
    await reset()
    expect(await send(WS, payload(ids.p1, 'GALE-JKT-BLK-M', 'OK', 'OVER'))).toEqual({ result: 'level-off' })
    expect(await send(WS, payload(ids.p1, 'GALE-JKT-BLK-M', 'LOW', 'OK'))).toEqual({ result: 'not-an-alert' })
    expect(await deliveries()).toHaveLength(0)
  })

  it('dedupe: the same event delivered again claims nothing and sends nothing', async () => {
    clock = new Date('2026-12-14T09:10:00.000Z')
    const id = randomUUID()
    const p = payload(ids.p1, 'GALE-JKT-BLK-M', 'CRITICAL', 'OUT')
    expect(await send(WS, p, id)).toMatchObject({ claimed: 5 })
    const again = await Promise.all([send(WS, p, id), send(WS, p, id)])
    expect(again.map((r) => (r as { claimed: number }).claimed)).toEqual([0, 0])
    expect(await deliveries()).toHaveLength(5)
    expect(await bell(ids.buyer)).toHaveLength(1)
    expect(emails).toHaveLength(2)
    expect(posts).toHaveLength(1)
  })

  it('snooze: a snoozed Buyer\'s rows are SKIPPED; Out breaks the snooze', async () => {
    clock = new Date('2026-12-14T09:20:00.000Z')
    await inBusiness(WS, () => settings.snoozeSku(ids.buyer, ids.p1, { for: '1d' }, clock))
    await send(WS, payload(ids.p1, 'GALE-JKT-BLK-M', 'LOW', 'CRITICAL'))
    const rows = await deliveries()
    expect(rows.filter((r) => r.channel !== 'WEBHOOK').map((r) => [r.channel, r.status, r.skipReason])).toEqual([['EMAIL', 'SKIPPED', 'snoozed'], ['IN_APP', 'SKIPPED', 'snoozed']])
    expect(await bell(ids.buyer)).toHaveLength(0)
    expect(emails).toHaveLength(0)
    expect(posts).toHaveLength(1) // the webhook is not a person: no snooze
    await send(WS, payload(ids.p1, 'GALE-JKT-BLK-M', 'CRITICAL', 'OUT'))
    expect(await bell(ids.buyer)).toHaveLength(1)
  })

  it('quiet hours: in-app now, e-mail + webhook WAITING; Out comes through; released once at the end as ONE message each', async () => {
    clock = new Date('2026-12-14T21:00:00.000Z') // 22:00 Rome
    const crit = await send(WS, payload(ids.p1, 'GALE-JKT-BLK-M', 'LOW', 'CRITICAL'))
    expect(crit).toMatchObject({ inApp: 1, emails: 0, webhooks: 0, waiting: 2 })
    await send(WS, payload(ids.other, 'AIREON-VEST-L', 'OK', 'LOW'))
    await send(WS, payload(ids.p3, 'GALE-GLV-RED-XL', 'LOW', 'CRITICAL'))
    expect(emails).toHaveLength(0)
    expect(posts).toHaveLength(0)
    expect((await deliveries()).filter((r) => r.status === 'WAITING').map((r) => r.skipReason)).toEqual(Array(5).fill('quiet hours'))
    // Out comes through quiet hours on every channel (and makes the held Critical of that SKU stale).
    clock = new Date('2026-12-14T21:30:00.000Z')
    expect(await send(WS, payload(ids.p3, 'GALE-GLV-RED-XL', 'CRITICAL', 'OUT'))).toMatchObject({ inApp: 2, emails: 2, webhooks: 1, waiting: 0 })
    // The same SKU changes again while quiet: only its newest change goes at the end.
    clock = new Date('2026-12-14T21:40:00.000Z')
    await send(WS, payload(ids.p1, 'GALE-JKT-BLK-M', 'CRITICAL', 'LOW'))
    emails.length = 0
    posts.length = 0

    clock = new Date('2026-12-14T23:00:00.000Z') // 00:00 Rome: still quiet
    expect(await inBusiness(WS, () => sender.releaseHeldAlerts())).toMatchObject({ released: 0 })
    clock = new Date('2026-12-15T06:35:00.000Z') // 07:35 Rome
    const released = await inBusiness(WS, () => sender.releaseHeldAlerts())
    expect(released).toEqual({ released: 6, sent: 3, skipped: 3, failed: 0 })
    expect(emails).toHaveLength(1)
    expect(emails[0]!.to).toMatch(/^buyer-/)
    expect(emails[0]!.subject).toBe('Xavia · 1 SKU changed level during quiet hours')
    expect(emails[0]!.text).toContain('Draft a PO for 120')
    expect(emails[0]!.text).toContain('GALE-JKT-BLK-M')
    expect(posts).toHaveLength(1)
    const body = JSON.parse(posts[0]!.body)
    expect(body).toMatchObject({ event: 'supply.status_changed', heldBy: 'quiet hours' })
    expect(body.changes.map((c: { sku: string; alert: string }) => `${c.sku}:${c.alert}`).sort()).toEqual(['AIREON-VEST-L:LOW', 'GALE-JKT-BLK-M:LOW'])
    const skipped = (await deliveries()).filter((r) => r.status === 'SKIPPED').map((r) => `${r.channel}:${r.sku}:${r.skipReason}`).sort()
    expect(skipped).toEqual([
      'EMAIL:GALE-GLV-RED-XL:A later alert of this SKU was already sent.',
      'WEBHOOK:GALE-GLV-RED-XL:A later alert of this SKU was already sent.',
      'WEBHOOK:GALE-JKT-BLK-M:A newer change of this SKU replaced it.',
    ])
    expect(await inBusiness(WS, () => sender.releaseHeldAlerts())).toMatchObject({ released: 0 })
    expect(emails).toHaveLength(1)
  })

  it('webhook: a 500 three times → FAILED with 3 tries recorded, and the Owner hears it in the bell', async () => {
    clock = new Date('2026-12-15T09:00:00.000Z')
    answer = 500
    const r = await send(WS, payload(ids.p1, 'GALE-JKT-BLK-M', 'OK', 'LOW'))
    expect(r).toMatchObject({ webhooks: 0, failed: 1 })
    expect(posts).toHaveLength(3)
    const row = (await deliveries()).find((x) => x.channel === 'WEBHOOK')
    expect(row).toMatchObject({ status: 'FAILED', attempts: 3, answerStatus: 500, error: 'receiver broke' })
    const told = await bell(ids.owner, 'supply-alert-webhook-failed')
    expect(told).toHaveLength(1)
    expect(told[0].title).toBe('The low-stock webhook answered 500')
    expect((await q('SELECT "lastStatus", "consecutiveFails" FROM "NotificationWebhook" WHERE id = $1', [ids.hook]))[0]).toMatchObject({ lastStatus: 500 })
    // A second failure does not add a second unread entry.
    await send(WS, payload(ids.other, 'AIREON-VEST-L', 'OK', 'LOW'))
    expect(await bell(ids.owner, 'supply-alert-webhook-failed')).toHaveLength(1)
    await q('UPDATE "NotificationWebhook" SET "consecutiveFails" = 0, "isActive" = true WHERE id = $1', [ids.hook])
  })

  it('filters: a SKU without a sale in 60 days, or of a brand not picked, alerts nobody', async () => {
    clock = new Date('2026-12-15T09:30:00.000Z')
    expect(await send(WS, payload(ids.dead, 'DEAD-SKU-1', 'LOW', 'OUT'))).toEqual({ result: 'not-sold' })
    await inBusiness(WS, () => settings.saveSupplyAlertSettings({ brands: ['gale'] }, null))
    expect(await send(WS, payload(ids.other, 'AIREON-VEST-L', 'LOW', 'OUT'))).toEqual({ result: 'brand' })
    expect((await send(WS, payload(ids.p1, 'GALE-JKT-BLK-M', 'LOW', 'OUT'))).result).toBe('sent')
    await inBusiness(WS, () => settings.saveSupplyAlertSettings({ brands: [] }, null))
  })

  it('brand wall: another business\'s SKU is not found from here; its own event reaches only its own people', async () => {
    clock = new Date('2026-12-15T10:00:00.000Z')
    expect(await send(WS, payload(ids.foreign, 'MOTO-GLV-1', 'LOW', 'OUT'))).toEqual({ result: 'not-found' })
    // The other business: its own first seed, then its own alert.
    expect((await send(OTHER_WS, payload(ids.foreign, 'MOTO-GLV-1', 'LOW', 'OUT'))).result).toBe('seeded')
    clock = new Date('2026-12-15T10:05:00.000Z')
    expect(await send(OTHER_WS, payload(ids.p1, 'GALE-JKT-BLK-M', 'LOW', 'OUT'))).toEqual({ result: 'not-found' })
    const r = await send(OTHER_WS, payload(ids.foreign, 'MOTO-GLV-1', 'LOW', 'OUT'))
    // No company identity yet: its e-mail is FAILED with the reason, never sent as another business.
    expect(r).toMatchObject({ inApp: 1, emails: 0, failed: 1, webhooks: 0 })
    expect(await bell(ids.otherOwner)).toHaveLength(1)
    expect(await bell(ids.owner)).toHaveLength(0)
    expect(emails).toHaveLength(0)
    expect((await deliveries(OTHER_WS)).find((x) => x.channel === 'EMAIL')).toMatchObject({ status: 'FAILED', error: expect.stringMatching(/Settings › Company/) })
    expect(await deliveries(WS)).toHaveLength(0)
    expect((await inBusiness(WS, () => settings.listDeliveries({}))).deliveries).toHaveLength(0)
  })

  it('digest: due at 07:30 Rome Mon–Sat, one e-mail per recipient + one supply.digest POST, once per day; nothing at risk → nothing', async () => {
    statuses = [
      status(ids.p1, 'GALE-JKT-BLK-M', 'OUT', 'inbound'),
      status(ids.other, 'AIREON-VEST-L', 'LOW', 'outbound'),
      status(ids.dead, 'DEAD-SKU-1', 'CRITICAL', 'replenishment'), // no sale in 60 d: left out
    ]
    clock = new Date('2026-12-15T06:20:00.000Z') // Tue 07:20 Rome
    expect(await inBusiness(WS, () => sender.sendSupplyDigest())).toEqual({ result: 'not-due' })
    clock = new Date('2026-12-15T06:30:00.000Z') // 07:30 Rome
    const sent = await inBusiness(WS, () => sender.sendSupplyDigest())
    expect(sent).toMatchObject({ result: 'sent', dayKey: '2026-12-15', total: 2, emails: 2, webhook: 'SENT' })
    expect(emails).toHaveLength(2)
    expect(emails[0]!.subject).toBe('Xavia · 1 out, 0 critical, 1 low — Tue 15 Dec')
    expect(emails[0]!.html).toContain('Inbound · 1 on the way')
    expect(emails[0]!.html).toContain('Outbound › FBA · 1 send')
    expect(emails[0]!.html).not.toContain('DEAD-SKU-1')
    expect(emails[0]!.html).toContain(`https://app.example.test/w/${WS}/fulfillment/replenishment/supply-desk`)
    expect(JSON.parse(posts[0]!.body)).toMatchObject({ event: 'supply.digest', business: 'Xavia', counts: { OUT: 1, CRITICAL: 0, LOW: 1 }, byPage: { INBOUND: 1, OUTBOUND_FBA: 1 } })
    clock = new Date('2026-12-15T06:35:00.000Z')
    expect(await inBusiness(WS, () => sender.sendSupplyDigest())).toEqual({ result: 'already-sent' })
    expect(emails).toHaveLength(2)
    // Sunday is not a digest day.
    clock = new Date('2026-12-20T07:00:00.000Z')
    expect(await inBusiness(WS, () => sender.sendSupplyDigest())).toEqual({ result: 'not-due' })
    // Nothing at risk: one SKIPPED row, no e-mail; the next tick ends at once.
    statuses = [status(ids.p1, 'GALE-JKT-BLK-M', 'OK', null)]
    clock = new Date('2026-12-16T06:31:00.000Z')
    expect(await inBusiness(WS, () => sender.sendSupplyDigest())).toEqual({ result: 'nothing-at-risk' })
    expect(await inBusiness(WS, () => sender.sendSupplyDigest())).toEqual({ result: 'already-sent' })
    expect(emails).toHaveLength(2)
  })

  it('🔴 told again: born off; each day while Out, one message per person with all SKUs; a snooze, a change told today and another level stay out', async () => {
    const run = async () => inBusiness(WS, async () => sender.sendSupplyRepeats(await settings.readSupplyAlertSettings()))
    const pick = (repeat: string) => inBusiness(WS, () => settings.saveSupplyAlertSettings({ repeat }, null))
    statuses = [status(ids.p1, 'GALE-JKT-BLK-M', 'OUT', 'inbound'), status(ids.p3, 'GALE-GLV-RED-XL', 'OUT'), status(ids.other, 'AIREON-VEST-L', 'LOW'), status(ids.dead, 'DEAD-SKU-1', 'OUT')]
    clock = new Date('2026-12-15T06:30:00.000Z') // Tue 07:30 Rome
    expect((await inBusiness(WS, () => settings.readSupplyAlertSettings())).settings.repeat).toBe('ONCE')
    expect(await run()).toEqual({ result: 'not-due' })
    await expect(pick('HOURLY')).rejects.toMatchObject({ status: 400 })

    await pick('DAILY_OUT')
    clock = new Date('2026-12-15T06:29:00.000Z')
    expect(await run()).toEqual({ result: 'not-due' })
    clock = new Date('2026-12-15T06:31:00.000Z')
    // The Buyer wants no news of one of them for three days: also while it is Out.
    await inBusiness(WS, () => settings.snoozeSku(ids.buyer, ids.p3, { for: '3d' }, clock))
    expect(await run()).toMatchObject({ result: 'sent', skus: 2, inApp: 2, emails: 2, webhook: 'SENT', failed: 0 })
    expect((await bell(ids.owner)).map((n) => [n.title, n.body])).toEqual([['2 SKUs are still Out', 'GALE-GLV-RED-XL name · GALE-JKT-BLK-M name']])
    expect((await bell(ids.buyer)).map((n) => n.title)).toEqual(['1 SKU is still Out'])
    expect(emails.map(afterName).sort()).toEqual(['1 SKU is still Out', '2 SKUs are still Out'])
    expect(emails.map((e) => e.html).join()).not.toMatch(/DEAD-SKU-1|AIREON/)
    expect(JSON.parse(posts[0]!.body)).toMatchObject({ event: 'supply.repeat', repeat: 'DAILY_OUT', total: 2, skus: [{ sku: 'GALE-GLV-RED-XL', level: 'OUT' }, { sku: 'GALE-JKT-BLK-M', level: 'OUT' }] })
    // Once a day, also when two ticks run at the same moment the next day; and what was told as a change today is no repeat.
    expect(await run()).toEqual({ result: 'already-sent' })
    clock = new Date('2026-12-16T05:00:00.000Z')
    await send(WS, payload(ids.p1, 'GALE-JKT-BLK-M', 'LOW', 'OUT'))
    emails.length = 0
    clock = new Date('2026-12-16T06:31:00.000Z')
    await Promise.all([run(), run(), run()])
    expect(emails.map(afterName)).toEqual(['1 SKU is still Out'])
    expect(emails[0]!.html).toContain('GALE-GLV-RED-XL')
    // The digest has its own key: both can go on one day.
    expect((await deliveries()).filter((d) => d.dayKey === '2026-12-16' && d.kind === 'DIGEST').every((d) => d.dedupeKey === 'repeat:2026-12-16')).toBe(true)
    // Another business chose nothing.
    expect(await inBusiness(OTHER_WS, async () => sender.sendSupplyRepeats(await settings.readSupplyAlertSettings()))).toEqual({ result: 'not-due' })
  })

  it('🔴 told again each week: on Monday, with Out, Critical and Low, each to who hears that level', async () => {
    await inBusiness(WS, () => settings.saveSupplyAlertSettings({ repeat: 'WEEKLY' }, null))
    const run = async () => inBusiness(WS, async () => sender.sendSupplyRepeats(await settings.readSupplyAlertSettings()))
    statuses = [status(ids.p1, 'GALE-JKT-BLK-M', 'OUT'), status(ids.p3, 'GALE-GLV-RED-XL', 'CRITICAL'), status(ids.other, 'AIREON-VEST-L', 'LOW')]
    clock = new Date('2026-12-22T07:00:00.000Z') // Tuesday
    expect(await run()).toEqual({ result: 'not-due' })
    clock = new Date('2026-12-21T07:00:00.000Z') // Monday
    expect(await run()).toMatchObject({ result: 'sent', skus: 3 })
    expect([(await bell(ids.owner))[0].title, (await bell(ids.buyer))[0].title]).toEqual(['1 SKU is still Out', '3 SKUs are still Out, Critical or Low'])
    // Low sends no mail by default: the Buyer's mail names two.
    expect(emails.map(afterName).sort()).toEqual(['1 SKU is still Out', '2 SKUs are still Out or Critical'])
    // Nothing stayed at its level: one skipped row ends the day.
    await reset()
    statuses = [status(ids.p1, 'GALE-JKT-BLK-M', 'OK', null)]
    expect(await run()).toEqual({ result: 'nothing' })
    expect(await run()).toEqual({ result: 'already-sent' })
    await inBusiness(WS, () => settings.saveSupplyAlertSettings({ repeat: 'ONCE' }, null))
  })

  it('🔴 a mail that bounced: the alert it was says so, only in its own business, and only a mail that was sent', async () => {
    clock = new Date('2026-12-15T09:00:00.000Z')
    await send(WS, payload(ids.p1, 'GALE-JKT-BLK-M', 'LOW', 'OUT'))
    const mail = (await deliveries()).find((d) => d.channel === 'EMAIL')!
    expect(mail).toMatchObject({ status: 'SENT', providerMessageId: expect.any(String) })
    expect(await inBusiness(OTHER_WS, () => settings.markMailBounced(mail.providerMessageId))).toBe(0)
    expect(await inBusiness(WS, () => settings.markMailBounced(mail.providerMessageId))).toBe(1)
    expect(await inBusiness(WS, () => settings.markMailBounced(mail.providerMessageId))).toBe(0)
    expect((await deliveries()).filter((d) => d.status === 'BOUNCED').map((d) => d.id)).toEqual([mail.id])
  })

  it('Out while its Amazon number was not readable: its first level sends no alert, and the next digest lists it', async () => {
    clock = new Date('2026-12-15T06:30:00.000Z')
    expect(await send(WS, { ...payload(ids.p1, 'GALE-JKT-BLK-M', 'OK', 'OUT'), from: null })).toEqual({ result: 'first-seen' })
    expect(emails).toHaveLength(0)
    statuses = [status(ids.p1, 'GALE-JKT-BLK-M', 'OUT', 'outbound')]
    expect(await inBusiness(WS, () => sender.sendSupplyDigest())).toMatchObject({ result: 'sent', total: 1 })
    expect(emails[0]!.html).toContain('GALE-JKT-BLK-M')
  })

  it('the first night: one movement seeds, then the recompute finds SKUs never seen at Out: no alert on any channel; their next real change alerts', async () => {
    const change = await import('./supply-change.service.js')
    const FRESH = `sas-fresh-${randomUUID().slice(0, 8)}`
    await q('INSERT INTO "Workspace" (id,name,"createdByUserId","creationKey","updatedAt") VALUES ($1,\'Fresh business fixture\',\'test\',$1,now())', [FRESH])
    const user = randomUUID()
    const member = randomUUID()
    await q(`INSERT INTO "UserProfile" (id,email,status,"updatedAt") VALUES ($1,$2,'active',now())`, [user, `fresh-${user.slice(0, 6)}@example.test`])
    await q(`INSERT INTO "WorkspaceMembership" (id,"workspaceId","userId",status,"updatedAt") VALUES ($1,$2,$3,'active',now())`, [member, FRESH, user])
    await q(`INSERT INTO "WorkspaceMemberRole" ("membershipId","roleId") SELECT $1, id FROM "Role" WHERE key = 'OPS_MANAGER'`, [member]) // a Buyer: hears Out and Back to OK
    const skus = ['FRESH-MOVED', 'FRESH-OUT-1', 'FRESH-OUT-2', 'FRESH-OUT-3']
    const products = skus.map((sku) => ({ sku, id: randomUUID() }))
    for (const p of products) {
      await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "totalStock", "updatedAt") VALUES ($1,$2,$3,$3,10,0,now())`, [p.id, FRESH, p.sku])
      await q(`INSERT INTO "DailySalesAggregate" (id, "workspaceId", sku, channel, marketplace, day, "unitsSold", "updatedAt") VALUES ($1,$2,$3,'AMAZON','IT',CURRENT_DATE - 2,2,now())`, [randomUUID(), FRESH, p.sku])
    }
    let levels: Record<string, SupplyStatus['level']> = Object.fromEntries(skus.map((sku) => [sku, 'OUT']))
    change.setSupplyChangeDeps({
      readStatuses: async (wanted) => products.filter((p) => !wanted || wanted.includes(p.id)).map((p) => status(p.id, p.sku, levels[p.sku]!)),
    })
    // What the relay would hand over: every event of this business not handed over yet, oldest first.
    const handed = new Set<string>()
    const relay = async () => {
      const out: string[] = []
      for (const e of await q(`SELECT "eventId" AS id, type, payload FROM "EventOutbox" WHERE "workspaceId" = $1 ORDER BY "createdAt"`, [FRESH])) {
        if (handed.has(e.id)) continue
        handed.add(e.id)
        clock = new Date(Date.now() + 5)
        out.push(`${e.payload.sku}:${(await inBusiness(FRESH, () => sender.sendSupplyAlerts(e as never))).result}`)
      }
      return out.sort()
    }
    try {
      // Daytime: one sale of one SKU. Its event stores the seed time.
      expect(await inBusiness(FRESH, () => change.recheckSupplyNow([products[0]!.id], 'movement'))).toBe(1)
      expect(await relay()).toEqual(['FRESH-MOVED:seeded'])
      await new Promise((resolve) => setTimeout(resolve, 20))
      // The night: the recompute sees the other SKUs for the first time, after the seed.
      expect(await inBusiness(FRESH, () => change.recheckSupplyNow(null, 'recompute'))).toBe(3)
      expect(await relay()).toEqual(['FRESH-OUT-1:first-seen', 'FRESH-OUT-2:first-seen', 'FRESH-OUT-3:first-seen'])
      expect(await deliveries(FRESH)).toEqual([])
      expect(await bell(user)).toEqual([])
      expect(emails).toEqual([])
      // Nothing is lost: a SKU that comes back and goes Out again alerts both times.
      levels = { ...levels, 'FRESH-OUT-1': 'OK' }
      expect(await inBusiness(FRESH, () => change.recheckSupplyNow(null, 'recompute'))).toBe(1)
      expect(await relay()).toEqual(['FRESH-OUT-1:sent'])
      levels = { ...levels, 'FRESH-OUT-1': 'OUT' }
      expect(await inBusiness(FRESH, () => change.recheckSupplyNow(null, 'recompute'))).toBe(1)
      expect(await relay()).toEqual(['FRESH-OUT-1:sent'])
      expect((await bell(user)).map((n) => n.title)).toEqual(['FRESH-OUT-1 is back to OK', 'FRESH-OUT-1 is out'])
    } finally {
      change.setSupplyChangeDeps(null)
    }
  })

  it('"Send a test" posts once per press and records the answer', async () => {
    clock = new Date('2026-12-16T10:00:00.000Z')
    const first = await inBusiness(WS, () => sender.sendSupplyAlertTest('press-1'))
    expect(first.delivery).toMatchObject({ status: 'SENT', attempts: 1, answerStatus: 200 })
    expect(JSON.parse(posts[0]!.body)).toMatchObject({ event: 'supply.test', business: 'Xavia' })
    const again = await inBusiness(WS, () => sender.sendSupplyAlertTest('press-1'))
    expect(again.delivery.id).toBe(first.delivery.id)
    expect(posts).toHaveLength(1)
    // Another business without a webhook: refused, nothing sent.
    expect(await inBusiness(OTHER_WS, () => sender.sendSupplyAlertTest('press-2')).catch((e) => e)).toMatchObject({ status: 409, code: 'NO_WEBHOOK' })
  })
})
