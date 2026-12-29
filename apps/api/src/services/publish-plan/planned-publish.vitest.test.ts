import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Publish on a day, on the real schema and tenant policies (PGlite). The publish door (`createPublicationBatch`), the plan's review
 * (`reviewPublishPlan`), the waiting status values and the listing-action plans are real; the content review of one place is a
 * stand-in (`preview`) that saves its row as the real one does. No channel is called.
 *
 * What is proven here: a plan goes out once when nothing changed, and in every other case nothing is made for a channel and a person
 * is asked with the reason.
 */
const fixture = vi.hoisted(() => ({ database: null as any, queued: [] as string[] }))

vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  fixture.database = await formulaDatabase()
  return { default: fixture.database.client, prisma: fixture.database.client }
})
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn(),
  publicationBatchQueue: { add: async (_name: string, data: { batchId: string }) => { fixture.queued.push(data.batchId) } } }))
vi.mock('../listing-events.service.js', () => ({ publishListingEvent: () => {} }))

import type { PublishPlan } from '@nexus/shared/publish-plan'
import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { writePublishActions } from '../listings/publish-action.service.js'
import { forgetPlace } from '../numbers/period.js'
import { runPublicationBatch } from '../pim/publication-batch.processor.js'
import { createPublicationBatch, submitReviewedBatch } from '../pim/publication-batch.service.js'
import { reviewPublishPlan } from '../pim/publish-plan.js'
import { openShop, shopAsBefore, shopFamily, shopIds, shopPreview, shopSelect, shopState } from '../../test-support/planned-publish.js'
import { listPlans, movePlans, planPublish, takeBackPlans, type PlanView } from './plans.service.js'
import { LEASE_MS, outcomeOf, parts, runPlannedPublishTick, TRY_AGAIN_MS } from './run.service.js'

const scoped = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const ids = shopIds, family = shopFamily, preview = shopPreview, select = shopSelect
const MINUTE = 60_000, HOUR = 60 * MINUTE
/** Planned today for the 5th at 08:00 in Italy. The batch's own clock is the real one, so "now" is near it. */
const day = (at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(at)
const PLANNED_FOR = day(new Date(Date.now() + 3 * 86_400_000))
const WHEN = { day: PLANNED_FOR, time: '08:00', zone: 'Europe/Rome' }

const takeRole = async (userId: string) => { await prisma.workspaceMemberRole.deleteMany({ where: { membership: { userId } } }); await prisma.userRole.deleteMany({ where: { userId } }) }
const giveRole = async (userId: string, role: string) => {
  const membership = (await prisma.workspaceMembership.findFirst({ where: { userId } }))!
  await prisma.workspaceMemberRole.create({ data: { membershipId: membership.id, roleId: ids[role] } }); await prisma.userRole.create({ data: { userId, roleId: ids[role] } })
}

const amazonIT = () => ({ channel: 'AMAZON', marketplace: 'IT', accountId: ids.amazon })
const ebayIT = () => ({ channel: 'EBAY', marketplace: 'IT', accountId: ids.ebay })

/** What the window does before the press: review the places and build the exact request of the default ticks. */
async function windowBody(productId: string, places = [amazonIT(), ebayIT()], userId = ids.anna, lifecycle = false) {
  const review: PublishPlan = await reviewPublishPlan(productId, { destinations: places }, { userId }, { preview })
  const destinations = []
  for (const place of review.destinations) {
    if (place.error) throw new Error(`${place.label}: ${place.error}`)
    const ticks = (place.review?.changes ?? []).filter(change => change.selectable).map(change => change.id)
    if (!place.review?.id || !ticks.length) { destinations.push({ scope: place.scope }); continue }
    destinations.push({ scope: place.scope, reviewId: place.review.id, selectionToken: (await select(productId, place.review.id, ticks)).token })
  }
  return { productId, destinations, lifecycle: lifecycle ? review.destinations.flatMap(place => place.lifecycle.filter(row => !row.refused).map(row => row.id)) : [] }
}
async function planned(productId: string, places?: ReturnType<typeof amazonIT>[], userId = ids.anna, lifecycle = false): Promise<PlanView> {
  return (await planPublish({ ...WHEN, plan: await windowBody(productId, places, userId, lifecycle) }, userId)).plans[0]
}
const rowOf = async (id: string) => (await prisma.plannedPublish.findUnique({ where: { id } }))!
const batches = (familyId?: string) => prisma.bulkOperation.findMany({ where: { kind: 'publication-batch', ...(familyId ? { productId: familyId } : {}) } })
const bells = (userId: string, sku: string) => prisma.notification.findMany({ where: { userId, type: 'planned-publish', title: { contains: sku } } })
/** The hour itself, plus some minutes. */
const at = (plan: PlanView, minutes = 0) => new Date(Date.parse(plan.goesAt) + minutes * MINUTE)
const look = (now: Date) => runPlannedPublishTick({ now: () => now, preview, select })
const askedWith = async (plan: PlanView, kind: string, words: RegExp) => {
  const row = await rowOf(plan.id)
  expect(row).toMatchObject({ status: 'ASKED', askKind: kind, batchId: null, checkToken: null })
  expect((row.askWhy as string[]).join('\n')).toMatch(words)
  expect(await batches(plan.familyId)).toEqual([])
  expect(await bells(ids.anna, plan.sku)).toHaveLength(1)
  expect(await bells(ids.owner, plan.sku)).toHaveLength(1)
}

beforeAll(async () => {
  await scoped(async () => {
    await openShop()
  })
  process.env.ENABLE_QUEUE_WORKERS = '1'
}, 120_000)
beforeEach(async () => {
  fixture.queued = []; shopAsBefore()
  delete process.env.NEXUS_ENABLE_PLANNED_PUBLISH
  // Each test looks at its own plans only.
  await scoped(async () => { await prisma.plannedPublish.deleteMany({}); await prisma.notification.deleteMany({}) })
})
afterAll(async () => { delete process.env.ENABLE_QUEUE_WORKERS; delete process.env.NEXUS_ENABLE_PLANNED_PUBLISH; await fixture.database?.close() })

describe('planning', () => {
  it('keeps what goes, what was seen and the hour of the shop; nothing is sent, and the reviews can not be sent as well', () => scoped(async () => {
    const f = await family(), body = await windowBody(f.root)
    const { plans, left } = await planPublish({ ...WHEN, plan: body }, ids.anna)
    expect(left).toEqual([])
    expect(plans[0]).toMatchObject({ sku: f.sku, places: ['Amazon · IT', 'eBay · IT'], summary: '4 partial updates (4 fields)', status: 'WAITING', person: 'Anna', time: '08:00', canMove: true })
    const row = await rowOf(plans[0].id)
    expect(row.goesAt.toISOString().slice(11)).toMatch(/^0[67]:00:00/)
    expect(row.places).toEqual([`AMAZON|IT|${ids.amazon}|`, `EBAY|IT|${ids.ebay}|`])
    expect(await batches(f.root)).toEqual([])
    expect(fixture.queued).toEqual([])
    // "Publish" in another tab with the same reviews: they ended with the plan.
    await expect(createPublicationBatch({ plan: body }, ids.anna)).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('expired') })
  }))
  it('one place stands in one open plan; a press done twice makes one', () => scoped(async () => {
    const f = await family(), first = await planned(f.root, [ebayIT()])
    await expect(planned(f.root)).rejects.toMatchObject({ statusCode: 409, code: 'planned_already', message: expect.stringMatching(/^eBay · IT is planned already for .*08:00\. Move that plan, or take it back first\.$/) })
    expect((await planned(f.root, [amazonIT()])).places).toEqual(['Amazon · IT'])
    await takeBackPlans({ plans: [{ id: first.id, version: first.version }] }, ids.anna)
    expect((await planned(f.root, [ebayIT()])).status).toBe('WAITING')
    expect(await prisma.plannedPublish.count({ where: { familyId: f.root, status: 'WAITING' } })).toBe(2)
  }))
  it('takes only the person’s own, current review; a delete never waits for a day; switched off it says so', () => scoped(async () => {
    const f = await family(), body = await windowBody(f.root)
    await expect(planPublish({ ...WHEN, plan: body }, ids.bruno)).rejects.toMatchObject({ statusCode: 404 })
    await expect(planPublish({ ...WHEN, plan: { ...body, destinations: body.destinations.map(d => ({ ...d, selectionToken: 'old' })) } }, ids.anna)).rejects.toMatchObject({ statusCode: 400 })
    await expect(planPublish({ ...WHEN }, ids.anna)).rejects.toMatchObject({ statusCode: 400 })
    await expect(planPublish({ ...WHEN, plan: { ...body, destinations: [{ ...body.destinations[0], confirmDelete: true }] } }, ids.anna)).rejects.toMatchObject({ code: 'delete' })
    await writePublishActions(f.root, { listingIds: [f.listings['AMAZON-S']], change: { column: 'send', mode: 'delete' } }, { userId: ids.owner, can: () => true })
    await expect(planPublish({ ...WHEN, plan: await windowBody(f.root, [amazonIT()], ids.owner, true) }, ids.owner)).rejects.toMatchObject({ code: 'delete', message: expect.stringContaining('A delete is never sent on a day') })
    process.env.NEXUS_ENABLE_PLANNED_PUBLISH = '0'
    await expect(planPublish({ ...WHEN, plan: body }, ids.anna)).rejects.toMatchObject({ statusCode: 409, code: 'off' })
    expect(await prisma.plannedPublish.count()).toBe(0)
  }))
})

describe('the hour comes and nothing changed', () => {
  it('goes out once, by the same door as "Now", in the person’s name; before its hour nothing happens', () => scoped(async () => {
    const f = await family(), plan = await planned(f.root)
    expect(await look(at(plan, -1))).toMatchObject({ due: 0, sent: 0 })
    expect(shopState.reviews).toBe(2)
    expect(await look(at(plan, 1))).toMatchObject({ due: 1, sent: 1, asked: 0 })
    const [batch, ...more] = await batches(f.root)
    expect(more).toEqual([])
    expect(batch).toMatchObject({ status: 'QUEUED', userId: ids.anna, changes: { planned: { until: at(plan, 120).toISOString() } } })
    expect(fixture.queued).toEqual([batch.id])
    const children = await prisma.bulkOperation.findMany({ where: { batchId: batch.id } })
    expect(children.map(child => [child.channel, child.status, (child.changes as any).batch.body.selectionToken])).toEqual(expect.arrayContaining([['AMAZON', 'PREVIEW', `token-${children.find(c => c.channel === 'AMAZON')!.id}`]]))
    expect(await rowOf(plan.id)).toMatchObject({ status: 'SENT', batchId: batch.id, personId: ids.anna, checkToken: null })
    // Every later look finds nothing to send.
    for (const minutes of [2, 3, 60, 300]) expect(await look(at(plan, minutes))).toMatchObject({ due: 0, sent: 0 })
    expect(await batches(f.root)).toHaveLength(1)
    await expect(takeBackPlans({ plans: [{ id: plan.id, version: plan.version }] }, ids.anna)).rejects.toMatchObject({ statusCode: 409, message: 'It went out already. Look in the publish history.' })
    await expect(movePlans({ ...WHEN, plans: [{ id: plan.id, version: plan.version }] }, ids.anna)).rejects.toMatchObject({ statusCode: 409 })
  }))
  it('a sold piece is no change; up to two hours late it still goes', () => scoped(async () => {
    const f = await family(), plan = await planned(f.root)
    await prisma.product.updateMany({ where: { parentId: f.root }, data: { totalStock: 1 } })
    await prisma.channelListing.updateMany({ where: { productId: { in: Object.values(f.kids) } }, data: { quantity: 1, lastSyncedAt: new Date() } })
    expect(await look(at(plan, 120))).toMatchObject({ sent: 1 })
  }))
  it('a ticked status change goes too, the same one; a changed one asks', () => scoped(async () => {
    const f = await family(), g = await family()
    for (const x of [f, g]) await writePublishActions(x.root, { listingIds: [x.listings['AMAZON-S']], change: { column: 'status', target: 'inactive' } }, { userId: ids.anna, can: () => true })
    const plan = await planned(f.root, [amazonIT()], ids.anna, true), other = await planned(g.root, [amazonIT()], ids.anna, true)
    expect(plan.summary).toContain('1 inactive')
    // Somebody else took it away and set it again: the same word, but not the choice that Anna saw.
    for (const target of [null, 'inactive'] as const) await writePublishActions(g.root, { listingIds: [g.listings['AMAZON-S']], change: { column: 'status', target } }, { userId: ids.bruno, can: () => true })
    expect(await look(at(plan))).toMatchObject({ due: 2, sent: 1, asked: 1 })
    const [batch] = await batches(f.root)
    expect((await prisma.bulkOperation.findMany({ where: { batchId: batch.id, kind: 'listing-action' } })).map(child => (child.changes as any).action)).toEqual(['pause'])
    expect(await rowOf(other.id)).toMatchObject({ status: 'ASKED', askKind: 'changed', askWhy: [expect.stringContaining('its waiting value changed since the review (Bruno).')] })
    expect(await batches(g.root)).toEqual([])
  }))
})

describe('every doubt: nothing is sent and a person is asked', () => {
  it('a value changed in Nexus', () => scoped(async () => {
    const f = await family(), plan = await planned(f.root)
    shopState.titles[`${f.sku}-S`] = 'Somebody typed this'
    expect(await look(at(plan))).toMatchObject({ due: 1, sent: 0, asked: 1 })
    await askedWith(plan, 'changed', /Amazon · IT: Title of .*-S was changed in Nexus \(it was New .*-S, it is Somebody typed this now\)/)
    expect((await bells(ids.anna, f.sku))[0]).toMatchObject({ severity: 'warn', title: `Not published: ${f.sku}`, href: '/listings/publish-status', body: expect.stringContaining('Nothing was sent.') })
    // Asked once: later looks neither send nor ring again.
    expect(await look(at(plan, 5))).toMatchObject({ due: 0 })
    expect(await bells(ids.anna, f.sku)).toHaveLength(1)
  }))
  it('a price that goes in the request without a line of its own; the same price goes', () => scoped(async () => {
    shopState.fullPrice = 20
    const f = await family(), plan = await planned(f.root, [amazonIT()]), g = await family(), same = await planned(g.root, [amazonIT()])
    expect(await look(at(same))).toMatchObject({ sent: 2, asked: 0 })
    const h = await family(), other = await planned(h.root, [amazonIT()])
    shopState.fullPrice = 24
    expect(await look(at(other))).toMatchObject({ sent: 0, asked: 1 })
    await askedWith(other, 'changed', /a price that goes with it was changed since/)
    expect((await rowOf(plan.id)).status).toBe('SENT')
  }))
  it('one place of two changed on the channel: nothing goes to either of them', () => scoped(async () => {
    const f = await family(), plan = await planned(f.root)
    shopState.live[`${f.sku}-M|IT`] = 'Changed at the shop'
    await look(at(plan))
    await askedWith(plan, 'changed', /is not the same on the channel as it was/)
  }))
  it('a check says no', () => scoped(async () => {
    const f = await family(), plan = await planned(f.root)
    shopState.issues = [{ severity: 'error', message: 'Sending is off: publishing to eBay is turned off on this server.' }]
    await look(at(plan))
    await askedWith(plan, 'red', /Sending is off/)
  }))
  it('more than two hours late; a long night of the server is late too', () => scoped(async () => {
    const f = await family(), plan = await planned(f.root)
    expect(await look(new Date(at(plan, 120).getTime() + 1))).toMatchObject({ sent: 0, asked: 1 })
    expect(shopState.reviews).toBe(2)
    await askedWith(plan, 'late', /more than two hours over/)
  }))
  it('the kill switch', () => scoped(async () => {
    const f = await family(), plan = await planned(f.root)
    process.env.NEXUS_ENABLE_PLANNED_PUBLISH = '0'
    await look(at(plan))
    await askedWith(plan, 'off', /switched off on this server/)
    expect((await listPlans({})).on).toBe(false)
  }))
  it('the person lost the right, or left: the owner is asked, and nobody else’s right counts', () => scoped(async () => {
    const f = await family(), plan = await planned(f.root, undefined, ids.bruno)
    await takeRole(ids.bruno); await giveRole(ids.bruno, 'VIEWER')
    try {
      await look(at(plan))
      expect(await rowOf(plan.id)).toMatchObject({ status: 'ASKED', askKind: 'right', batchId: null })
      expect(await bells(ids.owner, f.sku)).toHaveLength(1)
      expect(await batches(f.root)).toEqual([])
      const g = await family()
      await giveRole(ids.bruno, 'PUBLISHER')
      const second = await planned(g.root, undefined, ids.bruno)
      await prisma.workspaceMembership.updateMany({ where: { userId: ids.bruno }, data: { status: 'revoked' } })
      await prisma.userProfile.update({ where: { id: ids.bruno }, data: { status: 'deactivated' } })
      await look(at(second))
      expect(await rowOf(second.id)).toMatchObject({ status: 'ASKED', askKind: 'right' })
      expect(await bells(ids.bruno, g.sku)).toEqual([])
      // A person with the right gives it another hour: it goes in their name now.
      const [moved] = (await movePlans({ ...WHEN, time: '09:00', plans: [{ id: second.id, version: (await rowOf(second.id)).version }] }, ids.anna)).done
      expect(moved).toMatchObject({ status: 'WAITING', person: 'Anna', time: '09:00', why: [] })
      expect(await look(at(moved))).toMatchObject({ sent: 1 })
      expect((await batches(g.root))[0].userId).toBe(ids.anna)
    } finally {
      await prisma.userProfile.update({ where: { id: ids.bruno }, data: { status: 'active' } })
      await prisma.workspaceMembership.updateMany({ where: { userId: ids.bruno }, data: { status: 'active' } })
      await takeRole(ids.bruno); await giveRole(ids.bruno, 'PUBLISHER')
    }
  }))
  it('the right is lost while the check runs: the hand-over looks once more', () => scoped(async () => {
    const f = await family(), plan = await planned(f.root, undefined, ids.bruno)
    shopState.during = () => takeRole(ids.bruno)
    try {
      expect(await look(at(plan))).toMatchObject({ sent: 0, asked: 1 })
      expect(await rowOf(plan.id)).toMatchObject({ status: 'ASKED', askKind: 'right' })
      expect(await batches(f.root)).toEqual([])
    } finally { await takeRole(ids.bruno); await giveRole(ids.bruno, 'PUBLISHER') }
  }))
  it('the product was deleted, softly or for good: the plan is still there to say so', () => scoped(async () => {
    const f = await family(), g = await family(), plan = await planned(f.root), other = await planned(g.root)
    await prisma.product.updateMany({ where: { OR: [{ id: f.root }, { parentId: f.root }] }, data: { deletedAt: new Date() } })
    await prisma.channelListing.deleteMany({ where: { product: { OR: [{ id: g.root }, { parentId: g.root }] } } })
    await prisma.product.deleteMany({ where: { parentId: g.root } }); await prisma.product.deleteMany({ where: { id: g.root } })
    expect(await look(at(plan))).toMatchObject({ due: 2, sent: 0, asked: 2 })
    await askedWith(plan, 'gone', /The product was deleted\./)
    await askedWith(other, 'gone', /The product was deleted\./)
    expect((await listPlans({})).plans.map(view => [view.sku, view.here, view.canMove])).toEqual([[f.sku, false, false], [g.sku, false, false]])
  }))
  it('the sign-in of an account ended, also when only a status change goes there', () => scoped(async () => {
    const f = await family(), plan = await planned(f.root)
    await prisma.channelConnection.update({ where: { id: ids.ebay }, data: { authStatus: 'needs_reauth' } })
    try {
      await look(at(plan))
      await askedWith(plan, 'signin', /^eBay · IT: the sign-in of Shop B ended\. Connect it again in Settings, Channels\.$/)
    } finally { await prisma.channelConnection.update({ where: { id: ids.ebay }, data: { authStatus: 'connected' } }) }
  }))
  it('the business has another clock now', () => scoped(async () => {
    const f = await family(), plan = await planned(f.root)
    await prisma.accountSettings.create({ data: { businessName: 'x', timezone: 'Europe/London', country: 'IT', timezoneSince: new Date() } as never })
    forgetPlace()
    try { await look(at(plan)); await askedWith(plan, 'clock', /time zone of the business is Europe\/London now/) } finally { await prisma.accountSettings.deleteMany({}); forgetPlace() }
  }))
  it('the channel gives no answer: three tries, five minutes apart, then a person; an answer in between lets it go', () => scoped(async () => {
    const f = await family(), plan = await planned(f.root)
    shopState.unread = true
    expect(await look(at(plan))).toMatchObject({ again: 1, asked: 0, sent: 0 })
    expect(await rowOf(plan.id)).toMatchObject({ status: 'WAITING', tries: 1 })
    expect((await listPlans({})).plans[0]).toMatchObject({ status: 'WAITING', triesAgainAt: new Date(at(plan).getTime() + TRY_AGAIN_MS).toISOString(), why: expect.arrayContaining([expect.stringContaining('Amazon did not answer')]) })
    expect(await look(at(plan, 1))).toMatchObject({ due: 0 })
    expect(await look(at(plan, 5))).toMatchObject({ again: 1 })
    expect(await look(at(plan, 10))).toMatchObject({ again: 0, asked: 1 })
    await askedWith(plan, 'unread', /could not be compared with the channel/)
    shopState.unread = false
    const g = await family(), second = await planned(g.root)
    shopState.unread = true; await look(at(second)); shopState.unread = false
    expect(await look(at(second, 5))).toMatchObject({ sent: 1 })
    expect(await batches(g.root)).toHaveLength(1)
  }))
  it('the publish door says no at the last moment (another publish of this place waits for its answer)', () => scoped(async () => {
    const f = await family(), plan = await planned(f.root, [ebayIT()])
    await prisma.bulkOperation.create({ data: { id: `open-${f.sku}`, userId: ids.bruno, status: 'SUBMITTED', kind: 'studio-publication', productCount: 1, changeCount: 1, productId: f.root,
      changes: { kind: 'studio-publication', scope: ebayIT(), publicationKey: `key-${f.root}-EBAY-IT`, startedAt: new Date().toISOString() } } as never })
    await look(at(plan))
    expect(await rowOf(plan.id)).toMatchObject({ status: 'ASKED', askKind: 'refused', batchId: null, askWhy: [expect.stringContaining('A previous publication still needs a result')] })
  }))
})

describe('never twice', () => {
  it('taken back, or moved, while the check runs: nothing is made for a channel', () => scoped(async () => {
    const f = await family(), g = await family(), plan = await planned(f.root), other = await planned(g.root)
    shopState.during = () => takeBackPlans({ plans: [{ id: plan.id, version: plan.version }] }, ids.bruno)
    expect(await look(at(plan))).toMatchObject({ due: 2, sent: 1, asked: 0 })
    expect(await rowOf(plan.id)).toMatchObject({ status: 'TAKEN_BACK', endedById: ids.bruno, batchId: null })
    expect(await batches(f.root)).toEqual([])
    expect(await batches(g.root)).toHaveLength(1)
    expect((await rowOf(other.id)).status).toBe('SENT')
    const h = await family(), third = await planned(h.root)
    shopState.during = () => movePlans({ ...WHEN, time: '11:00', plans: [{ id: third.id, version: third.version }] }, ids.bruno)
    expect(await look(at(third))).toMatchObject({ sent: 0, asked: 0 })
    expect(await rowOf(third.id)).toMatchObject({ status: 'WAITING', time: '11:00', personId: ids.bruno })
    expect(await look(at(third, 180))).toMatchObject({ sent: 1 })
    expect(await batches(h.root)).toHaveLength(1)
  }))
  it('a server that died in the middle of the check: another one starts anew after the lease, and it goes once', () => scoped(async () => {
    const f = await family(), plan = await planned(f.root), now = at(plan)
    await prisma.plannedPublish.update({ where: { id: plan.id }, data: { status: 'CHECKING', checkToken: 'dead', checkUntil: new Date(now.getTime() + LEASE_MS) } })
    expect(await look(new Date(now.getTime() + MINUTE))).toMatchObject({ due: 0 })
    expect(await look(new Date(now.getTime() + LEASE_MS))).toMatchObject({ due: 1, sent: 1 })
    expect(await batches(f.root)).toHaveLength(1)
    const g = await family(), second = await planned(g.root)
    await prisma.plannedPublish.update({ where: { id: second.id }, data: { status: 'CHECKING', checkToken: 'dead', checkUntil: at(second), tries: 2 } })
    expect(await look(at(second))).toMatchObject({ sent: 0, asked: 1 })
    await askedWith(second, 'stopped', /could not finish the check 3 times/)
  }))
  it('the server that lost its lease comes back: its hand-over fails, there is no second batch', () => scoped(async () => {
    const f = await family(), plan = await planned(f.root)
    // While this one checks, its lease ends and another server takes the plan.
    shopState.during = () => prisma.plannedPublish.update({ where: { id: plan.id }, data: { checkToken: 'another server' } })
    expect(await look(at(plan))).toMatchObject({ sent: 0, asked: 0 })
    expect(await batches(f.root)).toEqual([])
    expect(await rowOf(plan.id)).toMatchObject({ status: 'CHECKING', checkToken: 'another server' })
  }))
  it('the server dies right after the hand-over: the batch is there, the plan is SENT, and no look makes another', () => scoped(async () => {
    const f = await family(), plan = await planned(f.root)
    let made = 0
    await runPlannedPublishTick({ now: () => at(plan), preview, select, send: async (body, userId, extras) => { await createPublicationBatch(body, userId, extras); made += 1; throw new Error('the process ended here') } })
    expect(made).toBe(1)
    expect(await rowOf(plan.id)).toMatchObject({ status: 'SENT', askKind: null })
    expect(await look(at(plan, 5))).toMatchObject({ due: 0 })
    expect(await batches(f.root)).toHaveLength(1)
    expect(await bells(ids.anna, f.sku)).toEqual([])
  }))
  it('the batch stops at the switch and after the two hours; what did not go is told', () => scoped(async () => {
    const f = await family(), plan = await planned(f.root)
    await look(at(plan))
    const [batch] = await batches(f.root), sent: string[] = []
    const submit = async (_p: string, id: string) => { sent.push(id); await prisma.bulkOperation.update({ where: { id }, data: { status: 'ACCEPTED' } }); return {} }
    process.env.NEXUS_ENABLE_PLANNED_PUBLISH = '0'
    await runPublicationBatch(batch.id, { submit, now: () => at(plan, 1) })
    expect(sent).toEqual([])
    expect((await batches(f.root))[0]).toMatchObject({ status: 'CANCELLED', changes: { held: 'Planned publishing was switched off on this server.' } })
    delete process.env.NEXUS_ENABLE_PLANNED_PUBLISH
    expect(await look(at(plan, 2))).toMatchObject({ followed: 1, sent: 0 })
    expect(await rowOf(plan.id)).toMatchObject({ result: 'NOT', resultWords: expect.stringContaining('Planned publishing was switched off on this server.') })
    expect(await bells(ids.anna, f.sku)).toHaveLength(1)
    const g = await family(), second = await planned(g.root)
    await look(at(second, 119))
    const [late] = await batches(g.root)
    await runPublicationBatch(late.id, { submit, now: () => at(second, 121) })
    expect(sent).toEqual([])
    // A press of "Publish" (no plan) knows neither the switch nor the two hours.
    const h = await family(), { batchId } = await createPublicationBatch({ plan: await windowBody(h.root) }, ids.anna)
    process.env.NEXUS_ENABLE_PLANNED_PUBLISH = '0'
    await runPublicationBatch(batchId, { submit, now: () => new Date(Date.now() + 24 * HOUR) })
    expect(sent).toHaveLength(2)
  }))
})

describe('what became of it', () => {
  it('is told once: all of it to the person, a part of it to the owner as well', () => scoped(async () => {
    const f = await family(), g = await family(), plan = await planned(f.root), other = await planned(g.root)
    await look(at(plan))
    for (const [familyId, refused] of [[f.root, ''], [g.root, 'EBAY']] as const) {
      const [batch] = await batches(familyId)
      await runPublicationBatch(batch.id, { now: () => at(plan, 1), submit: async (_p, id) => {
        const child = (await prisma.bulkOperation.findUnique({ where: { id } }))!
        await prisma.bulkOperation.update({ where: { id }, data: child.channel === refused ? { status: 'FAILED', summary: { message: 'eBay refused the title.' } } : { status: 'ACCEPTED' } }); return {} } })
    }
    expect(await look(at(plan, 2))).toMatchObject({ followed: 2 })
    expect(await look(at(plan, 3))).toMatchObject({ followed: 0 })
    expect(await rowOf(plan.id)).toMatchObject({ result: 'OK', resultWords: 'It went to Amazon · IT, eBay · IT.' })
    expect(await rowOf(other.id)).toMatchObject({ result: 'PART', resultWords: 'eBay · IT: eBay refused the title.' })
    expect((await bells(ids.anna, f.sku))[0]).toMatchObject({ severity: 'success', title: `Published as planned: ${f.sku}` })
    expect(await bells(ids.owner, f.sku)).toEqual([])
    expect(await bells(ids.owner, g.sku)).toHaveLength(1)
  }))
  it('while a channel still has to answer it is quiet; after a day it asks to look there', () => {
    const child = (over: object) => ({ productId: 'f', channel: 'AMAZON', marketplace: 'IT', status: 'SUBMITTED', terminal: false, checked: false, message: null, ...over }) as never
    const sentAt = new Date('2027-01-02T07:00:00Z'), after = (h: number) => new Date(sentAt.getTime() + h * HOUR)
    expect(outcomeOf({ phase: 'SENT', children: [child({})] }, 'f', sentAt, after(1), null)).toBeNull()
    expect(outcomeOf({ phase: 'SENT', children: [child({})] }, 'f', sentAt, after(25), null)).toMatchObject({ result: 'UNSURE' })
    expect(outcomeOf({ phase: 'SENT', children: [child({ status: 'UNKNOWN', terminal: true })] }, 'f', sentAt, after(1), null)).toMatchObject({ result: 'UNSURE' })
    // The products of one press share a batch: each reads its own part.
    expect(outcomeOf({ phase: 'SENT', children: [child({ status: 'VERIFIED', terminal: true }), child({ productId: 'other', status: 'FAILED', terminal: true })] }, 'f', sentAt, after(1), null)).toMatchObject({ result: 'OK' })
  })
})

describe('many products in one press', () => {
  async function checked(roots: string[], options: object = {}) {
    const { batchId } = await createPublicationBatch({ productIds: roots, destinations: [amazonIT(), ebayIT()], options }, ids.anna)
    await runPublicationBatch(batchId, { preview, select: (productId, id, body) => select(productId, id, (body as { selectedIds: string[] }).selectedIds) })
    return batchId
  }
  it('each product is a plan of its own; at the hour they go together, and one that changed holds only itself', () => scoped(async () => {
    const f = await family(), g = await family(), h = await family(), batchId = await checked([f.root, g.root, h.root])
    const { plans, left } = await planPublish({ ...WHEN, batchId }, ids.anna)
    expect(left).toEqual([])
    expect(plans.map(plan => [plan.sku, plan.places])).toEqual([f, g, h].map(x => [x.sku, ['Amazon · IT', 'eBay · IT']]))
    expect(new Set(plans.map(plan => plan.groupId)).size).toBe(1)
    // The check that the window waited on is used up.
    await expect(submitReviewedBatch(batchId, {}, ids.anna)).rejects.toMatchObject({ statusCode: 409 })
    shopState.titles[`${g.sku}-M`] = 'Changed'
    expect(await look(at(plans[0]))).toMatchObject({ due: 3, sent: 2, asked: 1 })
    const rows = await prisma.plannedPublish.findMany({ orderBy: { familySku: 'asc' } })
    expect(rows.map(row => row.status)).toEqual(['SENT', 'ASKED', 'SENT'])
    expect(rows[0].batchId).toBe(rows[2].batchId)
    expect(await prisma.bulkOperation.count({ where: { batchId: rows[0].batchId!, status: 'PREVIEW' } })).toBe(4)
    expect(await look(at(plans[0], 1))).toMatchObject({ due: 0 })
  }))
  it('the bell rings once for the press, with the names', () => scoped(async () => {
    const f = await family(), g = await family(), { plans } = await planPublish({ ...WHEN, batchId: await checked([f.root, g.root]) }, ids.anna)
    shopState.titles[`${f.sku}-S`] = 'a'; shopState.titles[`${g.sku}-S`] = 'b'
    await look(at(plans[0]))
    const notices = await prisma.notification.findMany({ where: { userId: ids.anna, type: 'planned-publish' } })
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({ title: 'Not published: 2 planned products', body: expect.stringContaining(`${f.sku}, ${g.sku}`), readAt: null })
  }))
  it('one that can not be planned is named and the others are planned; a status for many is not planned', () => scoped(async () => {
    const f = await family(), g = await family(), first = await planned(f.root, [ebayIT()])
    const { plans, left } = await planPublish({ ...WHEN, batchId: await checked([f.root, g.root]) }, ids.anna)
    expect(plans.map(plan => plan.sku)).toEqual([g.sku])
    expect(left).toEqual([{ sku: f.sku, reason: expect.stringContaining('eBay · IT is planned already') }])
    expect((await rowOf(first.id)).status).toBe('WAITING')
    await expect(planPublish({ ...WHEN, batchId: 'nothing' }, ids.anna)).rejects.toMatchObject({ statusCode: 404 })
    await expect(planPublish({ ...WHEN, batchId: await checked([f.root]) }, ids.bruno)).rejects.toMatchObject({ statusCode: 404 })
  }))
  it('"New listings start as" stays with the plan', () => scoped(async () => {
    const f = await family(), { plans } = await planPublish({ ...WHEN, batchId: await checked([f.root], { startAs: 'inactive' }) }, ids.anna)
    expect((await rowOf(plans[0].id)).request).toMatchObject({ via: 'many', startAs: 'inactive' })
    expect(await look(at(plans[0]))).toMatchObject({ sent: 1 })
  }))
  it('goes together only for one press, one hour and one person, in parts one hand-over can hold', () => {
    const goesAt = new Date(), row = (id: string, over = {}) => ({ id, groupId: 'g', personId: 'p', goesAt, places: ['a', 'b'], ...over })
    expect(parts([row('1'), row('2'), row('3', { groupId: null }), row('4', { personId: 'q' }), row('5', { goesAt: new Date(0) }), row('6')])).toEqual([['1', '2', '6'], ['3'], ['4'], ['5']])
    expect(parts(Array.from({ length: 32 }, (_, i) => row(String(i)))).map(part => part.length)).toEqual([15, 15, 2])
    expect(parts(Array.from({ length: 3 }, (_, i) => row(String(i), { places: Array.from({ length: 25 }, String) }))).map(part => part.length)).toEqual([2, 1])
  })
})

describe('seeing, moving, taking back', () => {
  it('a page that is old is refused, several at once are answered one by one, a plan that changed gets no new hour', () => scoped(async () => {
    const f = await family(), g = await family(), plan = await planned(f.root), other = await planned(g.root)
    const [moved] = (await movePlans({ ...WHEN, time: '10:30', plans: [{ id: plan.id, version: plan.version }] }, ids.anna)).done
    expect(moved).toMatchObject({ time: '10:30', version: plan.version + 1 })
    await expect(takeBackPlans({ plans: [{ id: plan.id, version: plan.version }] }, ids.bruno)).rejects.toMatchObject({ statusCode: 409, message: 'It was changed in another window. Look at it again.' })
    const answer = await takeBackPlans({ plans: [{ id: plan.id, version: moved.version }, { id: 'no-such-plan', version: 0 }] }, ids.bruno)
    expect(answer).toMatchObject({ done: [{ id: plan.id, status: 'TAKEN_BACK' }], left: [{ id: 'no-such-plan', reason: 'This plan is not there any more.' }] })
    expect(await look(at(other, 1))).toMatchObject({ due: 1, sent: 1 })
    expect(await look(at(moved, 1))).toMatchObject({ due: 0 })
    expect((await rowOf(other.id)).status).toBe('SENT')
    expect(await batches(f.root)).toEqual([])
    const h = await family(), third = await planned(h.root)
    shopState.titles[`${h.sku}-S`] = 'x'
    await look(at(third))
    const asked = (await listPlans({ productId: h.kids.S })).plans[0]
    expect(asked).toMatchObject({ id: third.id, status: 'ASKED', canMove: false })
    await expect(movePlans({ ...WHEN, time: '12:00', plans: [{ id: third.id, version: asked.version }] }, ids.anna)).rejects.toMatchObject({ message: expect.stringContaining('Something changed since it was planned') })
    // Looked at again and planned anew: the question is answered.
    expect((await planned(h.root)).status).toBe('WAITING')
    expect((await rowOf(third.id)).status).toBe('TAKEN_BACK')
  }))
})

describe('one business never sees the plans of another', () => {
  it('neither the list, nor a move, nor a look at the hour', async () => {
    const { plan, f } = await scoped(async () => { const f = await family(); return { f, plan: await planned(f.root) } })
    await fixture.database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('other_business', 'Other', 'active', 'x', 'other', CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING`)
    await scoped(async () => {
      expect((await listPlans({})).plans).toEqual([])
      expect((await listPlans({ productId: f.root })).plans).toEqual([])
      await expect(takeBackPlans({ plans: [{ id: plan.id, version: plan.version }] }, ids.anna)).rejects.toMatchObject({ message: 'This plan is not there any more.' })
      await expect(movePlans({ ...WHEN, time: '09:00', plans: [{ id: plan.id, version: plan.version }] }, ids.anna)).rejects.toMatchObject({ message: 'This plan is not there any more.' })
      expect(await runPlannedPublishTick({ now: () => at(plan) })).toMatchObject({ due: 0, sent: 0, asked: 0 })
    }, 'other_business')
    await scoped(async () => { expect((await rowOf(plan.id)).status).toBe('WAITING'); expect(await look(at(plan))).toMatchObject({ sent: 1 }) })
  })
})
