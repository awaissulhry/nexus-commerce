/**
 * The listing wizard publishes a channel once: two presses of Retry, two windows, a press after no answer, and Submit again after
 * one channel failed. Real PostgreSQL in-process; the publisher is a fake that counts. Every id is invented.
 */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'

const s = vi.hoisted(() => ({ db: null as any, sent: [] as string[], publish: null as null | ((key: string) => Promise<object>) }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  s.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: s.db.client, prisma: s.db.client }
})
vi.mock('../services/marketplaces/amazon.service.js', () => ({ AmazonService: class { isConfigured = async () => true } }))
vi.mock('../services/categories/schema-sync.service.js', () => ({ CategorySchemaService: class {} }))
vi.mock('../services/listing-wizard/product-types.service.js', () => ({ ProductTypesService: class {} }))
vi.mock('../services/listing-wizard/schema-parser.service.js', () => ({ SchemaParserService: class {} }))
vi.mock('../services/listing-wizard/telemetry.service.js', () => ({ WIZARD_EVENT_TYPES: [], writeStepTransition: vi.fn(), writeWizardEvent: vi.fn() }))
vi.mock('../services/listing-wizard/variations.service.js', () => ({ VariationsService: class {} }))
vi.mock('../services/listing-images/image-resolution.service.js', () => ({ ImageResolutionService: class {} }))
vi.mock('../services/ai/listing-content.service.js', () => ({ ListingContentService: class {}, BudgetExceededError: class extends Error {} }))
vi.mock('../services/listing-events.service.js', () => ({ publishListingEvent: vi.fn() }))
vi.mock('../services/connection-resolver.service.js', () => ({ listActiveConnections: vi.fn(async () => [{}]) }))
vi.mock('../services/listing-wizard/submission.service.js', () => ({ SubmissionService: class {
  validateCurrentMultiChannel = async () => ({ allReady: true })
  composeMultiChannelPayloads = async (w: { channels: Array<{ platform: string; marketplace: string }> }) => w.channels.map((c) => ({ ...c, channelKey: `${c.platform}:${c.marketplace}`, payload: {} }))
  writeAsinsBack = async () => undefined
} }))
vi.mock('../services/listing-wizard/channel-publish.service.js', () => ({ ChannelPublishService: class {
  async publishToChannel(input: { channelKey: string; platform: string; marketplace: string }) {
    s.sent.push(input.channelKey)
    const now = new Date().toISOString()
    return { channelKey: input.channelKey, platform: input.platform, marketplace: input.marketplace, submittedAt: now, updatedAt: now, ...await s.publish!(input.channelKey) }
  }
  pollStatus = async (entry: object) => ({ ...entry, updatedAt: new Date().toISOString() })
} }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import routes from './listing-wizard.routes.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
let app: FastifyInstance, id = '', n = 0
beforeAll(async () => {
  app = Fastify()
  app.addHook('onRequest', (_request, _reply, done) => { withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, done) })
  await app.register(routes); await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await s.db?.close() }, 60_000)

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const entry = (key: string, status: string, over: object = {}) => ({ channelKey: key, platform: key.split(':')[0], marketplace: key.split(':')[1], status, submittedAt: ago(30), updatedAt: ago(30), ...over })
const start = (submissions: object[], status = 'FAILED') => scoped(async () => {
  n += 1
  const product = await prisma.product.create({ data: { sku: `WIZ-${n}`, name: 'Boots', basePrice: 10 } })
  id = (await prisma.listingWizard.create({ data: { productId: product.id, channelsHash: `h-${n}`, status, submissions: submissions as never, channels: [{ platform: 'AMAZON', marketplace: 'IT' }, { platform: 'EBAY', marketplace: 'IT' }] } })).id
})
const press = (door: 'retry' | 'submit' | 'poll', channelKeys?: string[]) => app.inject({ method: 'POST', url: `/listing-wizard/${id}/${door}`, payload: channelKeys ? { channelKeys } : {} })
const stands = () => scoped(async () => Object.fromEntries(((await prisma.listingWizard.findUniqueOrThrow({ where: { id } })).submissions as any[]).map((e) => [e.channelKey, e.status])))
/** The channel takes its time: both presses are on their way before it answers. */
const slow = (answer: object) => async () => { await new Promise((go) => setTimeout(go, 150)); return answer }
beforeEach(() => { s.sent = []; s.publish = slow({ status: 'LIVE', submissionId: 'offer-1' }) })

it('🔴 two presses of Retry publish once', async () => {
  await start([entry('AMAZON:IT', 'LIVE'), entry('EBAY:IT', 'FAILED')])
  const answers = await Promise.all([press('retry', ['EBAY:IT']), press('retry', ['EBAY:IT'])])
  expect(s.sent).toEqual(['EBAY:IT'])
  expect(answers.map((a) => a.statusCode).sort()).toEqual([200, 409])
  expect(answers.find((a) => a.statusCode === 409)!.json().error).toMatch(/at this moment/)
  expect(await stands()).toEqual({ 'AMAZON:IT': 'LIVE', 'EBAY:IT': 'LIVE' })
  // An old window still shows "failed" and a Retry: nothing goes out, and it reads what stands.
  const late = await press('retry', ['EBAY:IT'])
  expect(late.statusCode).toBe(200)
  expect(late.json().submissions.find((e: any) => e.channelKey === 'EBAY:IT')).toMatchObject({ status: 'LIVE' })
  expect(s.sent).toEqual(['EBAY:IT'])
})
it('🔴 Retry of two channels at once: the answer of one does not write over the other', async () => {
  await start([entry('AMAZON:IT', 'FAILED'), entry('EBAY:IT', 'FAILED')])
  s.publish = async (key) => { await new Promise((go) => setTimeout(go, key === 'EBAY:IT' ? 50 : 200)); return { status: 'LIVE' } }
  await Promise.all([press('retry', ['EBAY:IT']), press('retry', ['AMAZON:IT'])])
  expect(await stands()).toEqual({ 'AMAZON:IT': 'LIVE', 'EBAY:IT': 'LIVE' })
})
it('🔴 Submit again after one channel failed: what is out stays out, only the failed one goes', async () => {
  await start([entry('AMAZON:IT', 'LIVE', { parentAsin: 'B000TEST01' }), entry('EBAY:IT', 'FAILED')])
  const answer = await press('submit')
  expect(answer.statusCode).toBe(200)
  expect(s.sent).toEqual(['EBAY:IT'])
  expect(answer.json().submissions.find((e: any) => e.channelKey === 'AMAZON:IT')).toMatchObject({ status: 'LIVE', parentAsin: 'B000TEST01' })
  expect(answer.json().wizard.status).toBe('LIVE')
})
it('🔴 the first Submit from two windows publishes once', async () => {
  await start([], 'DRAFT')
  const answers = await Promise.all([press('submit'), press('submit')])
  expect([...s.sent].sort()).toEqual(['AMAZON:IT', 'EBAY:IT'])
  expect(answers.map((a) => a.statusCode).sort()).toEqual([200, 409])
})
it('no answer ever came: a person looks first, then Retry works again', async () => {
  await start([entry('AMAZON:IT', 'LIVE'), entry('EBAY:IT', 'SUBMITTING', { updatedAt: ago(3) })])
  expect((await press('retry', ['EBAY:IT'])).statusCode).toBe(409)
  // A look does not make it younger.
  expect((await press('poll')).json().submissions.find((e: any) => e.channelKey === 'EBAY:IT').status).toBe('SUBMITTING')
  await start([entry('AMAZON:IT', 'LIVE'), entry('EBAY:IT', 'SUBMITTING', { updatedAt: ago(11) })])
  expect((await press('poll')).json().submissions.find((e: any) => e.channelKey === 'EBAY:IT')).toMatchObject({ status: 'FAILED', error: expect.stringMatching(/Look on eBay/) })
  expect(s.sent).toEqual([])
  expect((await press('retry', ['EBAY:IT'])).statusCode).toBe(200)
  expect(s.sent).toEqual(['EBAY:IT'])
})
it('a channel that failed again can be tried again', async () => {
  await start([entry('AMAZON:IT', 'LIVE'), entry('EBAY:IT', 'FAILED')])
  s.publish = slow({ status: 'FAILED', error: 'eBay said no' })
  await press('retry', ['EBAY:IT']); await press('retry', ['EBAY:IT'])
  expect(s.sent).toEqual(['EBAY:IT', 'EBAY:IT'])
  expect(await stands()).toEqual({ 'AMAZON:IT': 'LIVE', 'EBAY:IT': 'FAILED' })
})
