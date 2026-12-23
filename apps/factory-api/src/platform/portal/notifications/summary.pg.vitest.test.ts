import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { PartnerMessageKey } from '@nexus/factory-domain/portal/notifications/messages'
import type { PartnerEmailFrequency, PartnerEmailTopic } from '@nexus/factory-domain/portal/notifications/topics'
import { textOf } from '../../../adapters/ses/fake'
import { callerFor } from '../../../core/command'
import type { Log } from '../../../core/queue'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { freshGuard, inWorld, portalWorld, type PortalWorld } from '../../auth/portal/testing/portal'
import { addTenant, addUser, startHarness, type Harness, type TestTenant } from '../../auth/sessions/testing/harness'
import { systemContext } from '../../outbox/system'
import { runPartnerDigests } from './digest'
import { mailPartnerNotices } from './fan-out'
import { unsubscribeKeyOf } from './mail'

/**
 * What a customer's summary and its mails say when something changed between the notice and the mail, on the local stack: the person now wants the
 * topic as it happens, their access to one of our companies ended, or a role was taken away. Every name and number is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs platform/portal/notifications/summary`.
 */

const log: Log = { info() {}, warn() {}, error() {} }
const SLUG = 'portal-summary-a'
const HOUR = 3_600_000
let h: Harness
let tenant: TestTenant
let world: PortalWorld

type Json = Record<string, any>
const admin = async (sql: string, values: unknown[] = []): Promise<Json[]> => (await h.db.admin.query(sql, values)).rows as Json[]
const system = () => callerFor(h.database, systemContext(tenant.id, `summary-${newId()}`))

let people = 0
/** A person of the customer with these roles, each over every company of ours or over the ones named. */
async function person(roles: readonly { readonly key: string; readonly companyIds?: readonly string[] }[]): Promise<{ id: string; email: string }> {
  const id = newId()
  const email = `person-${++people}@brand-alpha.example`
  await inWorld(h, world, async (client) => {
    await client.user.create({ data: { id, email, displayName: `Made-up person ${people}`, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId: world.partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const { key, companyIds } of roles) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: tenant.id, key } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: !companyIds, companyIds: [...(companyIds ?? [])], partyIds: [world.partyId], validFrom: new Date(Date.now() - HOUR) }, select: { id: true } })
    }
  })
  return { id, email }
}
/** The office takes a role away, as the page "People" does: the assignment ends. */
const takeAway = (userId: string, key: string) =>
  admin(`UPDATE "RoleAssignment" SET "validTo" = $3, "endedAt" = $3 WHERE "userId" = $1 AND "roleId" = (SELECT id FROM "Role" WHERE "tenantId" = $4 AND key = $2)`, [userId, key, new Date(), tenant.id])
const wants = (userId: string, topic: PartnerEmailTopic, frequency: PartnerEmailFrequency) =>
  inWorld(h, world, (client) => client.partnerEmailPreference.create({ data: { id: newId(), partyId: world.partyId, userId, topic, frequency }, select: { id: true } }))

interface Told {
  readonly key: PartnerMessageKey
  readonly label: string
  readonly at?: Date
  readonly companyId?: string
  readonly record?: { readonly type: string; readonly id: string }
}
/** A notice in the person's bell, not mailed yet; the event's id. */
async function told(userId: string, { key, label, at = new Date(h.clock.now().getTime() - 20 * HOUR), companyId = world.companyId, record = { type: 'SalesOrder', id: newId() } }: Told): Promise<string> {
  const eventId = newId()
  await inWorld(h, world, (client) =>
    client.notification.create({
      data: { id: newId(), userId, partyId: world.partyId, companyId, category: 'FOLLOWING', eventType: 'made.up', eventId, recordType: record.type, recordId: record.id, recordLabel: label, messageKey: key, params: { yours: label }, createdAt: at, updatedAt: at },
      select: { id: true },
    }),
  )
  return eventId
}
const summaries = () => runPartnerDigests({ database: h.database, log, clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
const mailsTo = (email: string, template: 'portal.digest' | 'portal.notification') => h.ses.mails.filter((mail) => mail.templateKey === template && mail.to[0] === email).map((mail) => textOf(mail.raw))
const mailOf = async (eventId: string) => mailPartnerNotices(system(), { partyId: world.partyId, eventId }, { clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })

beforeAll(async () => {
  h = await startHarness('portal_summary')
  tenant = await addTenant(h, SLUG, 2)
  world = await portalWorld(h, tenant)
  // The next working day, 08:30 in Rome or a little later: the summaries go.
  const day = new Date(Date.now() + 24 * HOUR)
  while ([0, 6].includes(day.getUTCDay())) day.setTime(day.getTime() + 24 * HOUR)
  h.clock.set(new Date(`${day.toISOString().slice(0, 10)}T07:30:00Z`))
}, 180_000)

beforeEach(() => freshGuard(h))

afterAll(async () => {
  useAbuseGuard(undefined)
  await h?.close()
})

describe('a summary after something changed', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('from "daily" to "as it happens": what waited for the summary still comes, once; what is mailed right now does not; "off" gets nothing', async () => {
    const [now, off] = [await person([{ key: 'customer-buyer' }]), await person([{ key: 'customer-buyer' }])]
    for (const who of [now, off]) await told(who.id, { key: 'portal.production.cutting', label: 'the blue jacket' })
    await told(now.id, { key: 'portal.production.sewing', label: 'the red jacket', at: new Date(h.clock.now().getTime() - 5 * 60_000) })
    await wants(now.id, 'PRODUCTION', 'INSTANT')
    await wants(off.id, 'PRODUCTION', 'OFF')
    await summaries()
    const [text, ...more] = mailsTo(now.email, 'portal.digest')
    expect(more).toEqual([])
    expect(text).toContain('Cutting has started')
    expect(text).not.toContain('Sewing has started')
    expect(mailsTo(off.email, 'portal.digest')).toEqual([])
    await summaries()
    expect(mailsTo(now.email, 'portal.digest')).toHaveLength(1)
  })

  it('a notice the summary carried is not mailed again when its own mail is tried late', async () => {
    const who = await person([{ key: 'customer-buyer' }])
    const eventId = await told(who.id, { key: 'portal.invoice.issued', label: 'FT-MADE-UP-1', record: { type: 'Invoice', id: newId() } })
    await summaries()
    expect(mailsTo(who.email, 'portal.digest')[0]).toContain('FT-MADE-UP-1')
    expect(await mailOf(eventId)).toBe(0)
    expect(mailsTo(who.email, 'portal.notification')).toEqual([])
  })

  it('a summary, or a mail, that failed told nobody anything: the next day takes what stood in it, once; one try a day', async () => {
    const who = await person([{ key: 'customer-buyer' }])
    await told(who.id, { key: 'portal.production.cutting', label: 'the green jacket' })
    const invoice = await told(who.id, { key: 'portal.invoice.issued', label: 'FT-MADE-UP-3', at: new Date(h.clock.now().getTime() - 60_000), record: { type: 'Invoice', id: newId() } })
    // It fails with them, and from then on the person wants it once a week: it goes with the next summary, whatever day that is.
    await told(who.id, { key: 'portal.order.dates_changed', label: '#77' })
    h.ses.failNext = { httpStatus: 503, message: 'Service unavailable' }
    await mailOf(invoice)
    h.ses.failNext = { httpStatus: 503, message: 'Service unavailable' }
    expect(await summaries()).toMatchObject({ failed: 1 })
    expect([mailsTo(who.email, 'portal.notification'), mailsTo(who.email, 'portal.digest')]).toEqual([[], []])
    // The row of the try carries the server's time; the summaries of this file go on another day.
    await admin(`ALTER TABLE "NotificationDelivery" DISABLE TRIGGER USER`)
    await admin(`UPDATE "NotificationDelivery" SET at = $2 WHERE channel = 'EMAIL_DIGEST' AND "notificationId" IN (SELECT id FROM "Notification" WHERE "userId" = $1)`, [who.id, h.clock.now()])
    await admin(`ALTER TABLE "NotificationDelivery" ENABLE TRIGGER USER`)
    await summaries()
    expect(mailsTo(who.email, 'portal.digest')).toEqual([])
    await wants(who.id, 'DATES', 'WEEKLY')
    const today = h.clock.now()
    try {
      const next = new Date(today.getTime() + 24 * HOUR)
      while ([0, 6].includes(next.getUTCDay())) next.setTime(next.getTime() + 24 * HOUR)
      h.clock.set(next)
      await summaries()
      const [text, ...more] = mailsTo(who.email, 'portal.digest')
      expect(more).toEqual([])
      expect(text).toMatch(/Cutting has started/)
      expect(text).toContain('FT-MADE-UP-3')
      expect(text).toContain('#77')
    } finally {
      h.clock.set(today)
    }
  })

  it('two companies of ours, the access to one ended: the summary of the other goes all the same', async () => {
    const [ended, open] = [tenant.companies[1]!.id, tenant.companies[0]!.id]
    const who = await person([{ key: 'customer-buyer', companyIds: [open] }, { key: 'customer-viewer', companyIds: [ended] }])
    await told(who.id, { key: 'portal.production.cutting', label: 'open', companyId: open })
    // The newest one is of the company they may not come in to any more.
    await told(who.id, { key: 'portal.production.quality', label: 'ended', companyId: ended, at: new Date(h.clock.now().getTime() - HOUR) })
    await takeAway(who.id, 'customer-viewer')
    await summaries()
    const [text] = mailsTo(who.email, 'portal.digest')
    expect(text).toContain('Cutting has started')
    expect(text).not.toContain('at the quality check')
  })

  it('a role was taken away: neither the summary nor a mail says what only that role read', async () => {
    const who = await person([{ key: 'customer-production' }, { key: 'customer-finance' }])
    await told(who.id, { key: 'portal.production.cutting', label: 'a jacket' })
    await told(who.id, { key: 'portal.order.dates_changed', label: '#12' })
    await takeAway(who.id, 'customer-production')
    await summaries()
    const [text] = mailsTo(who.email, 'portal.digest')
    expect(text).toContain('#12')
    expect(text).not.toContain('Cutting has started')
    // Who sees prices is told of an invoice at once; without that role there is no mail of it, although the notice was made for them.
    const both = [who, await person([{ key: 'customer-finance' }, { key: 'customer-viewer' }])]
    const invoice = async (userId: string) => mailOf(await told(userId, { key: 'portal.invoice.issued', label: 'FT-MADE-UP-2', at: h.clock.now(), record: { type: 'Invoice', id: newId() } }))
    await takeAway(both[1]!.id, 'customer-finance')
    expect([await invoice(both[0]!.id), await invoice(both[1]!.id)]).toEqual([1, 0])
    expect(both.map(({ email }) => mailsTo(email, 'portal.notification').length)).toEqual([1, 0])
  })

  it('a conversation: the mail asks its walls again (an invoice’s: prices; a project’s: its members), and nobody hears of a project they left', async () => {
    const [reads, noPrices] = [await person([{ key: 'customer-buyer' }]), await person([{ key: 'customer-buyer' }, { key: 'customer-viewer' }])]
    const [invoice, project] = [{ type: 'Invoice', id: newId() }, { type: 'Project', id: newId() }]
    const lead = await addUser(h, tenant, { email: 'lena.lead@portal-summary-a.example' })
    await inWorld(h, world, async (client) => {
      await client.project.create({ data: { id: project.id, companyId: world.companyId, number: 'PRJ-MADE-UP-1', name: 'A made-up project', leadId: lead.id, partyId: world.partyId, targetDate: new Date('2027-06-01T00:00:00Z') }, select: { id: true } })
      for (const { type, id } of [invoice, project]) await client.thread.create({ data: { id: newId(), companyId: world.companyId, partyId: world.partyId, recordType: type, recordId: id, replyToken: newId().replaceAll('-', '') }, select: { id: true } })
      for (const { id } of [reads, noPrices]) await client.recordFollower.create({ data: { id: newId(), recordType: 'Project', recordId: project.id, userId: id, partyId: world.partyId, reason: 'ADDED', createdById: lead.id }, select: { id: true } })
    })
    await takeAway(noPrices.id, 'customer-buyer')
    const message = async (userId: string, record: { type: string; id: string }) => mailOf(await told(userId, { key: 'portal.message.posted', label: 'A made-up record', at: h.clock.now(), record }))
    expect([await message(reads.id, invoice), await message(noPrices.id, invoice)]).toEqual([1, 0])
    expect([await message(reads.id, project), await message(noPrices.id, project)]).toEqual([1, 1])
    await admin(`DELETE FROM "RecordFollower" WHERE "userId" = $1`, [reads.id])
    expect(await message(reads.id, project)).toBe(0)
    expect(await mailOf(await told(reads.id, { key: 'portal.project.added', label: 'A made-up project', at: h.clock.now(), record: project }))).toBe(0)
  })
})
