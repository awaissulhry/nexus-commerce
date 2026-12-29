/**
 * The pages Budgets and Placements over HTTP: who may ask and who may write, what is refused before anything is sent, each
 * line answered on its own through the function (and so the gates) of the one-campaign route, and no money for a person who
 * may not see it. What the reads hold: services/advertising/money-pages/.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'

const updateCampaign = vi.fn(async (a: { campaignId: string }) => (a.campaignId === 'moved' ? { ok: false, error: 'Changed since: now €9.00', changedSince: { field: 'dailyBudget', now: 9 } } : a.campaignId === 'own' ? { ok: false, error: 'past your limit', needsConfirmation: { limits: [{ limit: 'max_budget', reason: 'over the highest you set' }] } } : { ok: true, error: null, actionLogId: 'log1' }))
const place = vi.fn(async (a: { campaignId: string }) => (a.campaignId === 'no' ? { ok: false, mode: 'blocked', adjustments: [], reason: 'You locked the places of this campaign.' } : { ok: true, mode: 'live', adjustments: [] }))
const guardrails = vi.fn(async (id: string, b: { budgetBaselineCents: number | null }) => (id === 'bad' ? { ok: false, status: 400, body: { error: 'over the highest budget' } } : { ok: true, value: b }))
vi.mock('../services/advertising/ads-mutation.service.js', () => ({ updateCampaignWithSync: (a: never) => updateCampaign(a), bulkUpdateAdTargetBids: (a: never) => bids(a) }))
const { log, bids, hooks } = vi.hoisted(() => ({ log: vi.fn(), bids: vi.fn(), hooks: vi.fn() }))
vi.mock('../services/advertising/person-window.js', () => ({ pressHooks: hooks }))
vi.mock('../services/advertising/press-record.js', () => ({ takeTurn: async () => async () => undefined }))
vi.mock('../db.js', () => ({ default: { adBidPolicy: { findMany: async () => [] }, adMutation: { findMany: async () => [] }, advertisingActionLog: { findFirst: log }, campaign: { findUnique: async () => ({ dynamicBidding: { placementBidding: [{ placement: 'PLACEMENT_TOP', percentage: 50 }] } }) }, $queryRaw: async () => [{ id: 't1', cents: 50 }, { id: 't2', cents: 100 }] } }))
vi.mock('../services/advertising/ads-create.service.js', () => ({ updatePlacementBidding: (a: never) => place(a) }))
vi.mock('../services/advertising/campaign-guardrail.service.js', () => ({ setCampaignGuardrails: (id: string, b: never) => guardrails(id, b) }))
vi.mock('../services/advertising/ads-cache.js', async (all) => ({ ...(await all<object>()), flushAdsCache: vi.fn(async () => undefined) }))
const savePool = vi.fn(async () => ({ ok: true, key: 'a:p1' }))
vi.mock('../services/advertising/money-pages/month.js', () => ({ monthBoard: async (q: { month?: string }) => ({ month: q.month ?? 'now', rows: [{ id: 'amazon-IT', plan: { budgetCents: 100, stop: true }, last: { spendCents: 1, budgetCents: 2 }, settingsLimitCents: 5, spendCents: 7, dailySpendCents: [3, 4], campaigns: 9 }] }), nextLook: vi.fn(), monthLimits: vi.fn(), pastMonths: async () => null }))
vi.mock('../services/advertising/money-pages/pools.js', () => ({ poolBoard: vi.fn(), poolHistory: vi.fn(), poolLook: vi.fn(), removePool: async () => null, savePool: (...a: never[]) => savePool(...a), setPoolMode: vi.fn() }))
vi.mock('../services/advertising/money-pages/rules.js', () => ({ listMoneyRules: async (kind: string) => ({ kind, rules: [{ id: 'r', effect: { before: { spendCents: 5, acosPct: 20, orders: 2 } } }] }), moneyRuleDays: async () => null, setMoneyRuleArchived: async (kind: string, id: string, archived: boolean, actor: string) => (id === 'gone' ? null : { kind, id, archived, actor }) }))

const { back, off, brands } = vi.hoisted(() => ({ back: vi.fn(async (_a: object) => [{ campaignId: 'c1', name: 'One', ok: false, why: 'Amazon is busy' }]), off: vi.fn(async (_a: object) => [{ campaignId: 'c1', name: 'One', ok: true, why: null }]), brands: vi.fn(async (market: string, on: boolean, _by: string) => ({ market, on, changed: true })) }))
vi.mock('../services/advertising/limit-pause.service.js', () => ({ bringBack: back, keepOff: off, setLimitPause: brands }))

let app: FastifyInstance
let permissions: ResolvedPermissions = { isOwner: true, permissions: new Set() }
beforeAll(async () => {
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { request.__rbacResolved = permissions; (request as { authUser?: object }).authUser = { id: 'u1' }; done() })
  await app.register((await import('./advertising-money-pages.routes.js')).default, { prefix: '/api' })
  hookedAtStart = hooked()
})
const hooked = () => hooks.mock.calls.length
let hookedAtStart = 0
afterAll(async () => { await app.close(); vi.unstubAllEnvs() })
beforeEach(() => { vi.clearAllMocks(); permissions = { isOwner: true, permissions: new Set() } })
const P = '/api/advertising/money-pages'
const post = (path: string, payload: object = {}) => app.inject({ method: 'POST', url: `${P}/${path}`, payload })

describe('who may', () => {
  it.each([
    ['GET', 'budgets', FEATURES.adsView], ['GET', 'runs-out', FEATURES.adsView], ['POST', 'empty-hours', FEATURES.adsView], ['GET', 'schedules/s1/effect', FEATURES.adsView], ['GET', 'schedules/s1/history', FEATURES.adsView],
    ['GET', 'places', FEATURES.adsView], ['GET', 'places/c1/days', FEATURES.adsView], ['GET', 'pay-less', FEATURES.adsView], ['GET', 'rules/budget', FEATURES.adsView], ['GET', 'rules/placement/r1/days', FEATURES.adsView],
    ['POST', 'set-budgets', FEATURES.adsCampaignsManage], ['POST', 'start-values', FEATURES.adsCampaignsManage], ['POST', 'set-places', FEATURES.adsCampaignsManage], ['POST', 'pay-less', FEATURES.adsCampaignsManage],
    ['GET', 'month', FEATURES.adsView], ['GET', 'month/past', FEATURES.adsView], ['GET', 'month/next-look', FEATURES.adsView], ['GET', 'month/limits', FEATURES.adsView], ['GET', 'pools', FEATURES.adsView], ['GET', 'pools/look', FEATURES.adsView], ['GET', 'pools/history', FEATURES.adsView],
    ['POST', 'month/bring-back', FEATURES.adsCampaignsManage], ['POST', 'month/keep-off', FEATURES.adsCampaignsManage], ['POST', 'month/brands', FEATURES.adsBudgetsEdit],
    ['POST', 'pools', FEATURES.adsBudgetsEdit], ['POST', 'pools/mode', FEATURES.adsBudgetsEdit], ['POST', 'pools/remove', FEATURES.adsBudgetsEdit],
    ['POST', 'rules/budget/r1/archive', FEATURES.adsAutomationManage], ['POST', 'rules/placement/r1/unarchive', FEATURES.adsAutomationManage],
  ])('%s %s', (method, path, right) => expect(permissionForRoute(method, `${P}/${path}`)).toBe(right))

  it('bids and a place together need the right to change bids too', async () => {
    permissions = { isOwner: false, permissions: new Set([FEATURES.adsCampaignsManage]) }
    expect((await post('pay-less', { campaigns: [{ id: 'c', best: 'top' }], lessPct: 20 })).statusCode).toBe(403)
  })
})

describe('what Nexus paused at the month limit', () => {
  it('on again: some campaigns, or a whole market; each one is answered, also as the Ad Manager reads it', async () => {
    const r = await post('month/bring-back', { campaignIds: ['c1'] }); expect(r.json()).toEqual({ items: [{ campaignId: 'c1', name: 'One', ok: false, why: 'Amazon is busy' }], results: [{ entityId: 'c1', ok: false, error: 'Amazon is busy' }] }); expect(back).toHaveBeenLastCalledWith({ campaignIds: ['c1'], actor: 'user:u1' })
    await post('month/bring-back', { place: 'amazon-IT' }); expect(back).toHaveBeenLastCalledWith({ market: 'IT', actor: 'user:u1' }); await post('month/keep-off', { campaignIds: ['c1'] }); expect(off).toHaveBeenLastCalledWith({ campaignIds: ['c1'], actor: 'user:u1' })
    await post('month/brands', { place: 'amazon-IT', on: false }); expect(brands).toHaveBeenLastCalledWith('IT', false, 'user:u1')
  })
  it.each([['month/bring-back', {}], ['month/bring-back', { place: 'ebay-IT' }], ['month/keep-off', {}], ['month/keep-off', { campaignIds: [] }], ['month/brands', { place: 'amazon-IT' }], ['month/brands', { on: true }]] as const)('%s %j: 400, and nothing is asked', async (path, body) => { expect((await post(path, body)).statusCode).toBe(400); for (const f of [back, off, brands]) expect(f).not.toHaveBeenCalled() })
})

describe('many campaigns in one request', () => {
  it('each budget is a person’s own edit, asked at the gate first, against the budget the page showed', async () => {
    const r = await post('set-budgets', { changes: [{ id: 'a', budget: 12, saw: 8 }, { id: 'moved', budget: 5, saw: 4 }, { id: 'own', budget: 90, saw: 60 }] })
    expect(updateCampaign).toHaveBeenCalledWith(expect.objectContaining({ campaignId: 'a', patch: { dailyBudget: 12 }, actor: 'user:u1', manual: true, askGate: true, confirmOwnLimits: false, expected: { dailyBudget: 8 } }))
    expect(r.json().lines).toEqual([{ id: 'a', ok: true, actionLogId: 'log1' }, { id: 'moved', ok: false, error: 'Changed since: now €9.00', changedSince: true }, { id: 'own', ok: false, error: 'past your limit', asks: ['over the highest you set'] }])
  })
  it('a budget under 1 is refused before anything is sent', async () => {
    const r = await post('set-budgets', { changes: [{ id: 'a', budget: 12, saw: 8 }, { id: 'b', budget: 0.5, saw: 8 }] })
    expect([r.statusCode, updateCampaign.mock.calls.length]).toEqual([400, 0])
  })
  it('start values: one refused line does not stop the others, and an empty one takes the value away', async () => {
    const r = await post('start-values', { values: [{ id: 'a', cents: 800 }, { id: 'bad', cents: 900 }, { id: 'c', cents: null }] })
    expect(r.json().lines).toEqual([{ id: 'a', ok: true }, { id: 'bad', ok: false, error: 'over the highest budget' }, { id: 'c', ok: true }])
    expect(guardrails).toHaveBeenCalledWith('c', { budgetBaselineCents: null })
  })
  it('places: only the ones that were changed go, and a refusal keeps the words of the gate', async () => {
    log.mockResolvedValueOnce({ id: 'log1' })
    const r = await post('set-places', { changes: [{ id: 'a', top: 60 }, { id: 'no', rest: 0, page: 20 }] })
    expect(place).toHaveBeenCalledWith(expect.objectContaining({ campaignId: 'a', partial: true, manual: true, adjustments: [{ placement: 'PLACEMENT_TOP', percentage: 60 }] }))
    expect(r.json().lines).toEqual([{ id: 'a', ok: true, actionLogId: 'log1' }, { id: 'no', ok: false, error: 'You locked the places of this campaign.' }])
    // The line of the log is only for "Take back": without it the write still counts as done.
    log.mockRejectedValueOnce(new Error('no answer'))
    expect((await post('set-places', { changes: [{ id: 'a', top: 60 }] })).json().lines).toEqual([{ id: 'a', ok: true, actionLogId: null }])
    expect((await post('set-places', { changes: [{ id: 'a', top: 950 }] })).statusCode).toBe(400)
  })
})

describe('pay less in the weak places', () => {
  const ask = () => post('pay-less', { campaigns: [{ id: 'a', best: 'top' }], lessPct: 20 })
  it('every bid down and the best place up in one set and at once, so it is never dearer for long and goes back together', async () => {
    bids.mockResolvedValueOnce({ outcomes: [{ ok: true, actionLogId: 'b1' }, { ok: true, actionLogId: 'b2' }] }); log.mockResolvedValueOnce({ id: 'p1' })
    expect((await ask()).json().lines).toEqual([{ id: 'a', ok: true, actionLogId: 'b1', bids: 2, bidsRefused: 0 }])
    const sent = bids.mock.calls.at(-1)![0]
    expect(sent).toMatchObject({ entries: [{ adTargetId: 't1', bidCents: 40 }, { adTargetId: 't2', bidCents: 80 }], applyImmediately: true, manual: true, askGate: true, confirmOwnLimits: false, changeSetId: expect.stringMatching(/^pay-less:/) })
    expect(place).toHaveBeenLastCalledWith(expect.objectContaining({ adjustments: [{ placement: 'PLACEMENT_TOP', percentage: 88 }], changeSetId: sent.changeSetId }))
  })
  it('one bid refused: the % stays, and the line says what is lower now', async () => {
    const before = place.mock.calls.length
    bids.mockResolvedValueOnce({ outcomes: [{ ok: true, actionLogId: 'b1' }, { ok: false, error: 'You locked the bids.' }] })
    expect((await ask()).json().lines).toEqual([{ id: 'a', ok: false, actionLogId: 'b1', bids: 1, bidsRefused: 1, error: '1 of 2 bids were refused (You locked the bids.), so the % of the best place stays as it was. 1 bid is lower now: the change log takes it back.' }])
    expect(place.mock.calls.length).toBe(before)
  })
})

describe('a press of a person that asks for the 20 seconds', () => {
  const person = { stopWindow: 'person', pressId: '11111111-1111-4111-8111-111111111111' }
  it('is one press for the whole request, and every write in it waits', async () => {
    expect(hookedAtStart).toBe(1)
    log.mockResolvedValue(null)
    place.mockResolvedValueOnce({ ok: true, mode: 'waiting', adjustments: [], outboundQueueId: 'q1', stopUntil: '2026-01-01T00:00:20.000Z' } as never)
    expect((await post('set-places', { ...person, changes: [{ id: 'a', top: 60 }] })).json().lines).toEqual([{ id: 'a', ok: true, actionLogId: null, queueId: 'q1', stopUntil: '2026-01-01T00:00:20.000Z' }])
    expect(place).toHaveBeenLastCalledWith(expect.objectContaining({ stopWindow: 'person' }))
    await post('set-budgets', { ...person, changes: [{ id: 'a', budget: 12, saw: 8 }] })
    expect(updateCampaign).toHaveBeenLastCalledWith(expect.objectContaining({ stopWindow: 'person' }))
  })
  it('the bids and the % of "pay less" wait together, so the best place is never dearer', async () => {
    bids.mockResolvedValueOnce({ outcomes: [{ ok: true, actionLogId: 'b1' }] })
    await post('pay-less', { ...person, campaigns: [{ id: 'a', best: 'top' }], lessPct: 20 })
    expect(bids.mock.calls.at(-1)![0]).toMatchObject({ stopWindow: 'person', applyImmediately: false })
    expect(place).toHaveBeenLastCalledWith(expect.objectContaining({ stopWindow: 'person' }))
  })
  it('another word asks for nothing', async () => {
    await post('set-budgets', { stopWindow: 'short', changes: [{ id: 'a', budget: 12, saw: 8 }] })
    expect(updateCampaign).toHaveBeenLastCalledWith(expect.objectContaining({ stopWindow: undefined }))
  })
})

describe('the answers', () => {
  it('a rule goes to the archive as the person who pressed; one that is gone is a 404', async () => {
    expect((await post('rules/budget/r1/archive')).json()).toEqual({ kind: 'budget', id: 'r1', archived: true, actor: 'user:u1' })
    expect((await post('rules/budget/gone/archive')).statusCode).toBe(404)
    expect((await app.inject({ url: `${P}/rules/bid` })).statusCode).toBe(400)
  })
  it('money leaves them for a person who may not see it, and nothing is kept by a browser', async () => {
    const seen = await app.inject({ url: `${P}/rules/budget` })
    expect([seen.headers['cache-control'], seen.json().rules[0].effect.before]).toEqual(['no-store', { spendCents: 5, acosPct: 20, orders: 2 }])
    permissions = { isOwner: false, permissions: new Set([FEATURES.adsView]) }
    expect((await app.inject({ url: `${P}/rules/budget` })).json().rules[0].effect.before).toEqual({ orders: 2 })
    expect(FIELDS.financialsAdspendView).toBeTruthy()
  })
})

describe('the month and the shared money', () => {
  const pool = { name: 'Two', dayCents: 4000, how: 'earn', mode: 'WATCH', restMinutes: 60, mostPct: 20, campaigns: [{ id: 'a', channel: 'AMAZON', sharePct: 50, leastCents: 100 }, { id: 'b', channel: 'AMAZON', sharePct: 50, leastCents: 100 }] }
  it('a month is asked as YYYY-MM, a place as amazon-IT, and what is not there says so', async () => {
    const get = (path: string) => app.inject({ method: 'GET', url: `${P}/${path}` })
    expect((await get('month?month=2026-12')).json()).toMatchObject({ month: '2026-12' })
    expect((await get('month?month=2026-13')).statusCode).toBe(400); expect((await get('month/past?place=IT')).statusCode).toBe(400); expect((await get('month/past?place=amazon-FR')).statusCode).toBe(404)
  })
  it('a person who may not see money gets the month without one amount', async () => {
    permissions = { isOwner: false, permissions: new Set([FEATURES.adsView]) }
    const row = (await app.inject({ method: 'GET', url: `${P}/month` })).json().rows[0]
    expect(row).toMatchObject({ id: 'amazon-IT', campaigns: 9, plan: { stop: true } }); expect(JSON.stringify(row)).not.toMatch(/100|\b[1-7]\b/)
  })
  it('shared money needs a name, an amount, two campaigns and each of them once', async () => {
    expect((await post('pools', pool)).json()).toEqual({ ok: true, key: 'a:p1' }); expect(savePool).toHaveBeenCalledWith(expect.objectContaining({ currency: 'EUR', campaigns: [expect.objectContaining({ id: 'a', mostCents: null }), expect.anything()] }), 'user:u1')
    for (const bad of [{ name: ' ' }, { dayCents: 99 }, { campaigns: pool.campaigns.slice(0, 1) }, { campaigns: [pool.campaigns[0], pool.campaigns[0]] }, { how: 'magic' }, { key: 'p1' }]) expect((await post('pools', { ...pool, ...bad })).statusCode, JSON.stringify(bad)).toBe(400)
    expect(savePool).toHaveBeenCalledTimes(1); expect((await post('pools/remove', { key: 'x:gone' })).statusCode).toBe(404)
  })
})
