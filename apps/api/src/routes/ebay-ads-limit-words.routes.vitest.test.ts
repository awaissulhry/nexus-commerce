/**
 * What a sale leaves for ads is a margin. The guard of a rate on eBay, the notes of the rules and the logs name it in their sentences:
 * a person who may see the money of the ads and not the margins reads the sentence without the number, on every way out. The routes
 * and the write service are the real ones in their test mode (no shop is asked), on PGlite; every name is made up.
 */
import { readFileSync } from 'node:fs'
import { FIELDS } from '@nexus/shared/permissions'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeWorld, db, dbMock, inside, openWorld, queueMock, resetWorld } from '../test-support/low-bid-world.js'

vi.mock('../db.js', () => dbMock())
vi.mock('../lib/queue.js', () => queueMock())

let app: FastifyInstance, sees: string[] = []
const SPEND = [FIELDS.financialsAdspendView, FIELDS.financialsRevenueView], MARGINS = [...SPEND, FIELDS.financialsMarginsView]
const LIMIT = /13\.37/
const ask = async (who: string[], method: 'GET' | 'POST', url: string, payload?: object) => { sees = who; const r = await app.inject({ method, url: `/api${url}`, ...(payload ? { payload } : {}) }); return { status: r.statusCode, text: r.body } }

beforeAll(async () => {
  vi.stubEnv('NEXUS_RBAC_MODE', 'enforce')
  await openWorld()
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { Object.assign(request, { authUser: { id: 'u-1' }, __rbacResolved: { isOwner: false, permissions: new Set(sees) } }); done() })
  app.addHook('preHandler', (_request, _reply, done) => { void inside(async () => done()) })
  for (const routes of [import('./ebay-ads.routes.js'), import('./advertising-one.routes.js'), import('./advertising-today.routes.js')]) await app.register((await routes).default, { prefix: '/api' })
  await app.ready()
}, 240_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await closeWorld() }, 30_000)

/** One campaign; a sale of l1 leaves 13.37 % for ads, and its rate is 5 %. */
beforeEach(async () => {
  await resetWorld()
  await inside(async () => {
    const d = db()
    await d.ebayAdsProposal.deleteMany({}); await d.ebayAdsRule.deleteMany({}); await d.campaignAction.deleteMany({}); await d.ebayListingEconomics.deleteMany({}); await d.ebayListingIndex.deleteMany({}); await d.ebayCampaign.deleteMany({}); await d.channelConnection.deleteMany({})
    await d.channelConnection.create({ data: { id: 'cc', channelType: 'EBAY' } as never })
    await d.ebayCampaign.create({ data: { id: 'ec', channelConnectionId: 'cc', marketplace: 'EBAY_IT', externalCampaignId: 'x', name: 'Lamps', nexusManaged: true, fundingStrategy: 'STANDARD', fundingModel: 'COST_PER_SALE', bidPercentage: '5.0', status: 'RUNNING', startDate: new Date() } as never })
    await d.ebayAd.create({ data: { id: 'ad', campaignId: 'ec', marketplace: 'EBAY_IT', listingId: 'l1', bidPercentage: '5.0', status: 'ACTIVE' } as never })
    await d.ebayListingIndex.create({ data: { marketplace: 'IT', itemId: 'l1', title: 'Lamp', price: '50.00', currency: 'EUR', productIds: [] } as never })
    await d.ebayListingEconomics.create({ data: { marketplace: 'IT', itemId: 'l1', breakEvenAdRatePct: '13.37', dataStatus: 'OK' } as never })
  })
})
const setRate = (ratePct: number, override?: object) => ['POST', '/ebay-ads/campaigns/ec/ad-rates', { items: [{ listingId: 'l1', ratePct }], ...(override ? { override } : {}) }] as const

describe('🔴 the number is only for who may see margins, and the sentence is for all', () => {
  it('a rate that is refused, one with a reason, and one on its way down', async () => {
    for (const [press, words] of [[setRate(20), 'rate 20% exceeds break-even'], [setRate(20, { reason: 'launch' }), 'override: launch'], [setRate(15), 'but lower than the 20% it has now']] as const) {
      const spend = await ask(SPEND, ...press); expect(spend).toMatchObject({ status: 200, text: expect.stringContaining(words) }); expect(spend.text).not.toMatch(LIMIT)
      if (words.startsWith('rate 20%')) expect((await ask(MARGINS, ...press)).text).toMatch(LIMIT)
    }
  })
  it('the same refusal in the log of the campaign, in the log of all changes, and in its file', async () => {
    await ask(MARGINS, ...setRate(20))
    const to = new Date().toISOString().slice(0, 10)
    for (const url of ['/advertising/one/history?campaign=ec', `/advertising/today/log?from=${to}`, `/advertising/today/log.csv?from=${to}`]) {
      const spend = await ask(SPEND, 'GET', url); expect(spend).toMatchObject({ status: 200, text: expect.stringContaining('rate 20% exceeds break-even (pass') }); expect(spend.text).not.toMatch(LIMIT)
      expect((await ask(MARGINS, 'GET', url)).text).toMatch(LIMIT); expect((await ask([], 'GET', url)).text).not.toMatch(LIMIT)
    }
  })
  it('a question of a rule: why it asks, what it measured, and the note of the clamp', async () => {
    const reasoning = { rule: 'r', ratePct: 20, breakEven: 13.37, conditionResults: [{ metric: 'rate_minus_breakeven', op: 'gt', threshold: 0, value: 20 - 13.37, cmp: 0, pass: true }, { metric: 'acos_pct', op: 'gt', benchmark: 'break_even', value: 30, cmp: 13.37, pass: true }], clampNote: 'clamped from 18% (break-even 13.37%)' }
    await inside(() => db().ebayAdsProposal.create({ data: { id: 'p', kind: 'adjust_ad_rate', entityRef: { campaignId: 'ec', listingId: 'l1' }, proposedAction: { from: '20%', to: '10%' }, proposedKey: 'p', reasoning, expiresAt: new Date(Date.now() + 86_400_000) } as never }))
    const spend = await ask(SPEND, 'GET', '/ebay-ads/automation/proposals'), all = await ask(MARGINS, 'GET', '/ebay-ads/automation/proposals')
    expect(spend).toMatchObject({ status: 200, text: expect.stringContaining('clamped from 18% (break-even)') }); expect(spend.text).not.toMatch(/13\.37|6\.63/); expect(JSON.parse(all.text).proposals[0].reasoning).toEqual(reasoning)
  })
  it('a rule whose name has such a number: a save by somebody who read it without the number keeps it', async () => {
    const { id } = await inside(() => db().ebayAdsRule.create({ data: { name: 'Hold break-even 13.37%', trigger: { scope: 'CPS_AD', all: [{ metric: 'clicks', windowDays: 30, op: 'gt', threshold: 5 }] }, action: { type: 'pause_ad' }, enabled: false, mode: 'SUGGEST', cooldownHours: 24 } as never }))
    const read = JSON.parse((await ask(SPEND, 'GET', '/ebay-ads/automation/rules')).text).rules.find((r: { id: string }) => r.id === id); expect(read.name).toBe('Hold break-even')
    expect((await ask(SPEND, 'POST', `/ebay-ads/automation/rules/${id}`, { name: read.name, cooldownHours: 48 })).status).toBe(200)
    expect(await inside(() => db().ebayAdsRule.findUniqueOrThrow({ where: { id } }))).toMatchObject({ name: 'Hold break-even 13.37%', cooldownHours: 48 })
  })
})
it('no other sentence of the ads on eBay writes the limit into words in a shape the filter does not know', async () => {
  const { withoutLimit } = await import('../lib/auth/limit-words.js'), dir = new URL('../services/marketing/', import.meta.url)
  const said = ['ebay-ads-write.service.ts', 'ebay-ads-automation.service.ts', 'ebay-ads-builder.service.ts', 'ebay-launch.service.ts', 'ebay-ads-csv.service.ts', 'ebay-take-back.ts'].flatMap((f) => [...readFileSync(new URL(f, dir), 'utf8').matchAll(/`[^`]*break-?even[^`]*\$\{[^`]*`/gi)].map((m) => m[0]))
  expect(said.length).toBeGreaterThanOrEqual(5)
  for (const s of said) expect(withoutLimit(s.replace(/\$\{(?:breakEvenPct|base|be)\}/g, '13.37'))).not.toMatch(LIMIT)
})
