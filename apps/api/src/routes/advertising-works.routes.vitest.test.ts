/** The page What works through the real route on PGlite: lessons from the judge's rows, a change that made it worse is put back, and only when nobody touched it since. Every name is made up. */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { FEATURES } from '@nexus/shared/permissions'
import type { AdsWorks } from '@nexus/shared/ads-works'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
const businesses = { own: LEGACY_WORKSPACE_ID, other: 'ws-works-other' }, OWNER: ResolvedPermissions = { isOwner: true, permissions: new Set() }
let here: keyof typeof businesses = 'own', who = OWNER, app: FastifyInstance
const context = () => ({ workspaceId: businesses[here], actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }), db = () => database.client as any // eslint-disable-line @typescript-eslint/no-explicit-any
const works = async (q = ''): Promise<AdsWorks> => JSON.parse((await app.inject({ method: 'GET', url: `/api/advertising/works${q}` })).body), back = async (body: object) => { const r = await app.inject({ method: 'POST', url: '/api/advertising/works/back', payload: body }); return { status: r.statusCode, body: JSON.parse(r.body) } }
const DAY = 86_400_000, ago = (d: number) => new Date(Date.now() - d * DAY), bid = async (id: string) => withWorkspace(context(), async () => (await db().adTarget.findUnique({ where: { id }, select: { bidCents: true } })).bidCents)

beforeAll(async () => {
  database = await formulaDatabase()
  await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [businesses.other])
  await withWorkspace(context(), async () => {
    const c = db(), campaign = await c.campaign.create({ data: { id: 'camp', name: 'Lamp words', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', dailyBudget: '8.00', startDate: ago(90), status: 'ENABLED', biddingStrategy: 'LEGACY_FOR_SALES' } }), group = await c.adGroup.create({ data: { campaignId: campaign.id, name: 'g', defaultBidCents: 40, status: 'ENABLED' } })
    for (const [id, bidCents] of [['stands', 60], ['moved', 90]] as const) await c.adTarget.create({ data: { id, adGroupId: group.id, kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `lamp ${id}`, bidCents, status: 'ENABLED' } })
    const judged = async (n: string, o: object, target = 'stands') => {
      const log = await c.advertisingActionLog.create({ data: { userId: 'automation:auto-bid', actionType: 'AD_BID_UPDATE', entityType: 'AD_TARGET', entityId: target, payloadBefore: { bidCents: 40 }, payloadAfter: { bidCents: 60 }, amazonResponseStatus: 'SUCCESS', createdAt: ago(9) } })
      return c.adsAutoUndoJudgement.create({ data: { id: n, actionLogId: log.id, actor: 'automation:auto-bid', origin: 'engine', originLabel: 'Bid optimiser', entityType: 'AD_TARGET', entityId: target, marketplace: 'IT', lever: 'bid', direction: 'raise', fromValue: 40, toValue: 60, changedAt: ago(9), verdict: 'not_worse', outcome: 'better', level: 'OBSERVE', final: true, ...o } })
    }
    for (let i = 0; i < 9; i++) await judged(`good${i}`, {}); await judged('flat', { outcome: 'flat' }); await judged('few', { verdict: 'not_enough_data', outcome: 'no_data' }); await judged('open', { final: false }); await judged('later', { verdict: 'superseded' })
    await judged('bad', { verdict: 'worse', outcome: 'worse', action: 'would_undo', evidence: { window: { entity: { before: { acos: 0.2 }, after: { acos: 0.5 } } } } }); await judged('bad-moved', { verdict: 'worse', outcome: 'worse', marketplace: 'DE' }, 'moved')
  })
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => { const r = request as unknown as { __rbacResolved: object; authUser: object }; r.__rbacResolved = who; r.authUser = { id: 'u-bea' }; withWorkspace(context(), () => done()) })
  await app.register((await import('./advertising-works.routes.js')).default, { prefix: '/api' }); await app.ready()
}, 300_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 60_000)

it('one lesson from the settled answers, and the changes that made it worse', async () => {
  const w = await works(); expect(w.counts).toEqual({ better: 9, same: 1, worse: 2, few: 1 }); expect(w.lessons).toMatchObject([{ lever: 'bid', up: true, n: 12, verdict: 'helps', maker: { kind: 'engine', id: 'auto-bid' }, markets: ['DE', 'IT'] }]); expect(w.early).toEqual([])
  expect(w.worse.map((x) => x.id).sort()).toEqual(['bad', 'bad-moved']); expect(w.worse.find((x) => x.id === 'bad')).toMatchObject({ name: 'lamp stands', campaign: { id: 'camp' }, from: 40, to: 60, acosWas: 20, acosIs: 50 }); expect((await works('?markets=de')).counts).toMatchObject({ better: 0, worse: 1 })
})
it('the look writes nothing and says which one was touched since', async () => { const r = await back({ ids: ['bad', 'bad-moved', 'good1', 'nobody'], look: true }); expect(r.body.lines.map((l: { ok: boolean }) => l.ok)).toEqual([true, false, false, false]); expect(r.body.lines[0]).toMatchObject({ from: 60, to: 40, raises: null, actionLogId: null }); expect(JSON.stringify(r.body)).not.toMatch(/Not queued|superseded|automation-detail/); expect(await bid('stands')).toBe(60) })
it('🔴 an old bid past a limit of the person: the look says so, without a yes to it nothing is written', async () => {
  const limit = (maxBidCents: number | null, minBidCents: number | null = null) => withWorkspace(context(), () => db().campaign.update({ where: { id: 'camp' }, data: { maxBidCents, minBidCents } })), line = async (body: object) => (await back({ ids: ['bad'], ...body })).body.lines[0]
  await limit(null, 50); expect(await line({ look: true })).toMatchObject({ ok: true, over: [expect.stringMatching(/^bid 40¢ is below the 50¢ floor/)] }); expect(await line({})).toMatchObject({ ok: false, actionLogId: null, error: expect.stringMatching(/40¢ is below the 50¢ floor/) }); expect(await bid('stands')).toBe(60)
  await limit(null); expect(await line({ look: true })).not.toHaveProperty('over')
})
it('the press puts the old bid back once; a second press is refused; another business reaches nothing', async () => {
  here = 'other'; expect((await works()).worse).toEqual([]); expect((await back({ ids: ['bad'] })).body.lines[0].ok).toBe(false); here = 'own'; expect(await bid('stands')).toBe(60)
  // With the yes it goes, though it is past a limit now.
  await withWorkspace(context(), () => db().campaign.update({ where: { id: 'camp' }, data: { minBidCents: 50 } })); expect((await back({ ids: ['bad'], confirmOwnLimits: true })).body.lines).toMatchObject([{ id: 'bad', ok: true, to: 40 }]); expect(await bid('stands')).toBe(40); expect((await back({ ids: ['bad'] })).body.lines[0]).toMatchObject({ ok: false, error: expect.stringMatching(/already/) }); expect((await works()).worse.map((x) => x.id)).toEqual(['bad-moved'])
})
it('without the right to see the money of the ads: how often it helped, no amount; the undo needs the right of every undo', async () => {
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1'); who = { isOwner: false, permissions: new Set<string>([FEATURES.adsView]) }; const w = await works(); expect(w.counts.better).toBe(9); expect(w.worse[0]).toMatchObject({ from: null, to: null, acosWas: null }); who = OWNER; vi.unstubAllEnvs()
  expect(permissionForRoute('GET', '/api/advertising/works')).toBe(FEATURES.adsView); expect(permissionForRoute('POST', '/api/advertising/works/back')).toBe(permissionForRoute('POST', '/api/advertising/changes/x/undo'))
})
