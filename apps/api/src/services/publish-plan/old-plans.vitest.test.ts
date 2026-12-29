/** Plans of the old list wizard in the list of planned publishes, on the real schema and tenant policies (PGlite). No channel is called. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({ database: null as any, sent: [] as string[], during: null as null | (() => Promise<unknown>) }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  fixture.database = await formulaDatabase()
  return { default: fixture.database.client, prisma: fixture.database.client }
})
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn(), publicationBatchQueue: { add: async () => {} } }))
vi.mock('../listing-events.service.js', () => ({ publishListingEvent: () => {} }))
vi.mock('../listing-wizard/submission.service.js', () => ({ SubmissionService: class { composeMultiChannelPayloads = async (w: { channels: Array<{ platform: string; marketplace: string }> }) => { await fixture.during?.(); return w.channels.map((c) => ({ ...c, channelKey: `${c.platform}:${c.marketplace}`, payload: {} })) } } }))
vi.mock('../listing-wizard/channel-publish.service.js', () => ({ ChannelPublishService: class { publishToChannel = async (p: { channelKey: string; productId: string }) => { fixture.sent.push(`${p.productId} ${p.channelKey}`); return { channelKey: p.channelKey, status: 'LIVE' } } } }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { runScheduledWizardPublishOnce } from '../../jobs/scheduled-wizard-publish.job.js'
import { cleanupAbandonedWizards } from '../../jobs/wizard-cleanup.job.js'
import { openShop, shopFamily, shopIds } from '../../test-support/planned-publish.js'
import { refuseBesideOld } from './old-plans.js'
import { listPlans, movePlans, takeBackPlans } from './plans.service.js'

const scoped = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const HOUR = 3_600_000
let family: Awaited<ReturnType<typeof shopFamily>>
const wizard = (productId = family.root, more: object = {}) => prisma.listingWizard.create({ data: { productId, channels: [{ platform: 'EBAY', marketplace: 'DE' }], channelsHash: Math.random().toString(36), currentStep: 9, status: 'DRAFT', state: {}, ...more } as never })
const plan = async (scheduledFor: Date, more: object = {}, productId?: string) => prisma.scheduledWizardPublish.create({ data: { wizardId: (await wizard(productId)).id, scheduledFor, createdBy: 'operator', ...more } })
const list = (productId?: string) => scoped(() => listPlans(productId ? { productId } : {}))

describe('plans of the old list wizard', () => {
  beforeAll(() => scoped(async () => { await openShop(); family = await shopFamily('OLD') }), 180_000)
  afterAll(async () => { await fixture.database?.close?.() })
  beforeEach(async () => { fixture.sent.length = 0; fixture.during = null; delete process.env.NEXUS_ENABLE_SCHEDULED_WIZARD_PUBLISH; await scoped(() => prisma.listingWizard.deleteMany({})) })

  it('🔴 a plan that waits stands in the list, of the business and of its product, with a word when nobody sends it', async () => {
    const goes = new Date(Date.UTC(2030, 0, 2, 7, 0)), { id } = await scoped(() => plan(goes))
    const [one] = (await list()).plans
    expect(one).toMatchObject({ id: `wizard:${id}`, old: true, status: 'WAITING', sku: 'OLD', familyId: family.root, places: ['eBay · DE'], day: '2030-01-02', time: '08:00', canMove: false, here: true, why: [expect.stringContaining('switched off here')] })
    process.env.NEXUS_ENABLE_SCHEDULED_WIZARD_PUBLISH = '1'
    expect((await list(family.kids.S)).plans.map((p) => [p.id, p.why[0]])).toEqual([[`wizard:${id}`, expect.stringContaining('goes out as it was written')]])
    const other = await scoped(() => shopFamily('OTHER'))
    expect((await list(other.root)).plans).toEqual([])
  })
  it('🔴 one whose hour is over and that nobody sent asks a person; one of last week says what became of it', async () => {
    await scoped(async () => { await plan(new Date(Date.now() - 3 * HOUR)); await plan(new Date(Date.now() - 5 * HOUR), { status: 'FAILED', firedAt: new Date(), fireError: 'Wizard has no channels selected.' }); await plan(new Date(Date.now() - 6 * HOUR), { status: 'FIRED', firedAt: new Date(), fireResult: { wizardStatus: 'LIVE' } }); await plan(new Date(Date.now() - 400 * HOUR), { status: 'FIRED', firedAt: new Date(Date.now() - 400 * HOUR) }); await plan(new Date(Date.now() - HOUR), { firedAt: new Date(Date.now() - HOUR) }); await plan(new Date(), { status: 'CANCELLED' }) })
    expect((await list()).plans.map((p) => [p.status, p.result])).toEqual([['SENT', 'OK'], ['SENT', 'NOT'], ['ASKED', null], ['SENT', 'UNSURE']])
  })
  it('🔴 a plan whose draft was thrown away says that it does not go out', async () => {
    process.env.NEXUS_ENABLE_SCHEDULED_WIZARD_PUBLISH = '1'
    await scoped(async () => { const { wizardId } = await plan(new Date(Date.now() + HOUR)); await prisma.listingWizard.update({ where: { id: wizardId }, data: { status: 'DISCARDED' } }) })
    expect((await list()).plans).toMatchObject([{ status: 'ASKED', why: [expect.stringContaining('thrown away or sent since')] }])
  })
  it('🔴 taken back it is never sent; a look that is old, a plan that went out and another hour are refused', async () => {
    process.env.NEXUS_ENABLE_SCHEDULED_WIZARD_PUBLISH = '1'
    await scoped(() => plan(new Date(Date.now() - 60_000)))
    const [one] = (await list()).plans, press = (work: typeof takeBackPlans, version = one.version) => scoped(() => work({ plans: [{ id: one.id, version }], day: new Date(Date.now() + 72 * HOUR).toISOString().slice(0, 10), time: '08:00', zone: 'Europe/Rome' }, shopIds.anna))
    await expect(press(movePlans)).rejects.toThrow(/cannot get another hour/)
    await expect(press(takeBackPlans, one.version - 1)).rejects.toThrow(/changed in another window/)
    expect((await press(takeBackPlans)).done).toMatchObject([{ id: one.id, status: 'TAKEN_BACK' }])
    await expect(press(takeBackPlans)).rejects.toThrow(/taken back already/)
    await scoped(() => runScheduledWizardPublishOnce())
    expect([fixture.sent, (await list()).plans]).toEqual([[], []])
  })
  it('🔴 the old job goes on for them, once; while it sends, a take-back says that it went out', async () => {
    process.env.NEXUS_ENABLE_SCHEDULED_WIZARD_PUBLISH = '1'
    await scoped(() => plan(new Date(Date.now() - 60_000)))
    const [one] = (await list()).plans
    let said = ''
    fixture.during = async () => { fixture.during = null; await runScheduledWizardPublishOnce(); said = await takeBackPlans({ plans: [{ id: one.id, version: one.version }] }, shopIds.anna).then(() => 'taken back', (e) => e.message) }
    await scoped(() => runScheduledWizardPublishOnce()); await scoped(() => runScheduledWizardPublishOnce())
    expect([fixture.sent, said]).toEqual([[`${family.root} EBAY:DE`], 'It went out already. Look at the shop.'])
    expect((await list()).plans).toMatchObject([{ status: 'SENT', result: 'OK' }])
  })
  it('🔴 one whose hour is long over never goes by itself, as the list says: its words and prices are old', async () => {
    process.env.NEXUS_ENABLE_SCHEDULED_WIZARD_PUBLISH = '1'
    await scoped(() => plan(new Date(Date.now() - 3 * HOUR)))
    await scoped(() => runScheduledWizardPublishOnce())
    expect([fixture.sent, (await list()).plans]).toMatchObject([[], [{ status: 'ASKED', why: [expect.stringContaining('was not sent')] }]])
  })
  it('🔴 a new plan for the same place is refused while the old one waits: the product would go out twice', async () => {
    await scoped(() => plan(new Date(Date.UTC(2030, 0, 2, 7, 0))))
    const beside = (marketplace: string) => scoped(() => refuseBesideOld(family.root, { places: [{ key: 'k', label: `eBay · ${marketplace}`, scope: { channel: 'EBAY', marketplace, accountId: 'a' }, ticks: [] }] } as never, 'Europe/Rome', new Date()))
    await expect(beside('DE')).rejects.toThrow(/^eBay · DE is planned already for Wed 2 Jan 2030, 08:00, in the old list wizard/)
    await expect(beside('IT')).resolves.toBeUndefined()
  })
  it('🔴 the nightly cleaning keeps a draft whose plan still waits, and only that one', async () => {
    const over = { expiresAt: new Date(Date.now() - HOUR) }
    await scoped(async () => { const kept = await wizard(family.root, over); await prisma.scheduledWizardPublish.create({ data: { wizardId: kept.id, scheduledFor: new Date(Date.now() + HOUR) } }); const gone = await wizard(family.root, over); await prisma.scheduledWizardPublish.create({ data: { wizardId: gone.id, scheduledFor: new Date(), status: 'CANCELLED' } }); await cleanupAbandonedWizards(); expect((await prisma.listingWizard.findMany({ select: { id: true } })).map((w) => w.id)).toEqual([kept.id]) })
  })
})
