/**
 * Every write and every "look" of the ads pages fits its route: the address is there, the names and the kinds are the ones that the
 * server takes. A name that the server does not know is refused or, worse, dropped in silence: then the page says "saved" and nothing
 * is. Three such writes stood on the pages at once, and none of our tests saw them: each side was right by itself.
 * It reads the code of both sides and starts nothing.
 */
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { BLIND } from './blind'
import { check, named, placeOf, type Checked } from './fits'
import { routeBodies } from './routeBodies'
import { webWrites } from './webWrites'

const WEB = join(__dirname, '../../../../../..'), API = join(WEB, '../api/src'), SHARED = join(WEB, '../../packages/shared'), ADS = join(__dirname, '../..')

/** What does not fit in the words of the code, and is right all the same. Each with its reason: the reader checks it, not the test. */
const RIGHT: ReadonlyArray<[place: string, says: RegExp, why: string]> = [
  ['_overview/_windows/GapWindow.tsx POST /api/advertising/../ebay-ads/automation/rules/:x', /why/, 'an answer with a reason is never sent: the page stops before'],
  ['budget-manager/_model/month.ts POST budget-manager/plans', /marketplace|month/, 'with an id the server needs neither'],
  ['health/repair.ts POST /api/advertising/budget-manager/plans', /marketplace|month|body\.id/, 'with an id the server needs neither'],
  ['campaigns/_manager/send.ts POST /api/advertising/press', /PUT|stopWindow/, 'only what waits its 20 seconds goes in a press, and that is never a PUT; sendPress adds the seconds'],
  ['letter/_letter/Decisions.tsx POST /api/advertising/press', /stopWindow/, 'sendPress adds it'],
  ['suggestions/useQuestions.ts POST /api/advertising/press', /stopWindow/, 'sendPress adds it'],
  ['campaigns/_manager/small.ts PATCH /api/advertising/ad-groups/:x', /releaseKeptPaused/, 'sent for a keyword only'],
  ['campaigns/_manager/small.ts PATCH /api/advertising/product-ads/:x', /releaseKeptPaused/, 'sent for a keyword only'],
  ['campaigns/_one/Waiting.tsx POST /api/ebay-ads/automation/proposals/decide', /ids|decision/, 'the whole body is given by the function around it'],
  ['campaigns/_one/windows/words.ts POST /api/ebay-ads/campaigns/:x/negatives', /BROAD/, 'a blocked word is exact or a phrase: the window offers nothing else'],
  ['create/_makers/after.ts POST /api/advertising/budget-manager/scenario/commit', /applyImmediately/, 'a stop goes at once there, without being asked'],
  ['create/copy/CopyMaker.tsx POST /api/advertising/blueprints/plan-preview', /setId|portfolioId/, 'the look does not need them; the start sends the same body and reads them'],
  ['reporting/reportWindows.tsx PATCH /api/advertising/reporting/custom-metrics/:x', /reportId/, 'the report of a number never changes'],
  ['rules-automation/negative-targeting/waste/wasteApi.ts POST /api/advertising/waste/waiting/decide', /reason/, 'the log has no reason then; the decision is right'],
  ['rules-automation/negative-targeting/waste/wasteApi.ts POST /api/advertising/waste/skip', /30/, 'two numbers in a union: 7 or 30'],
  ['suggestions/send.ts POST /api/advertising/today/ideas', /stamp/, 'only a question of a rule has a stamp'],
  // "Send anyway": it goes out only after the server asked, and these never ask.
  ...['_today/back.ts POST /api/ebay-ads/reconciliation/repair', 'campaigns/_manager/adds.ts POST /api/advertising/negative-keywords', 'rules-automation/bid/bids/bidsApi.ts PATCH /api/advertising/campaigns/:x/pins', 'suggestions/send.ts POST /api/advertising/ai-decisions/bulk', 'suggestions/send.ts POST /api/advertising/today/ideas'].map((p): [string, RegExp, string] => [p, /confirmOwnLimits/, 'the server never asks there']),
]

describe('the ads pages and their server', () => {
  let out: Checked, unread: string[]
  beforeAll(() => { const web = webWrites(WEB, ADS); out = check(web.writes, routeBodies(API, SHARED)); unread = web.unread }, 300_000)
  it('are both read: hundreds of writes, each with its route', () => { expect(out.seen).toBeGreaterThan(450) })
  it('every write fits: no name that the server refuses or drops, nothing that it needs is missing', () => {
    expect(out.faults.filter((f) => !RIGHT.some(([place, says]) => placeOf(f) === place && says.test(f)))).toEqual([])
  })
  it('every exception is still needed', () => { expect(RIGHT.filter(([place, says]) => !out.faults.some((f) => placeOf(f) === place && says.test(f))).map(([p, s]) => `${p} ${s}`)).toEqual([]) })
  it('no new write hides its names from this check, and one that shows them leaves the list', () => {
    const now = [...new Set([...out.blind.map(placeOf), ...unread.map(named)])].sort()
    expect({ new: now.filter((x) => !BLIND.includes(x)), better: BLIND.filter((x) => !now.includes(x)) }).toEqual({ new: [], better: [] })
  })
})

describe('what it finds, with made-up pages and routes', () => {
  const page = join(ADS, 'made-up.ts'), helper = join(ADS, 'made-up-call.ts'), route = join(API, 'routes/made-up.routes.ts'), service = join(API, 'services/made-up.service.ts')
  const CALL = `export async function call(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown) { return fetch(\`/api/advertising/\${path}\`, { method, body: JSON.stringify(body) }) }`
  const ROUTES = `import { z } from 'zod'
    const GOAL = z.object({ target: z.object({ kind: z.enum(['ACOS', 'TACOS']), pct: z.number() }).strict().nullable().optional() }).strict()
    export default async (app: any) => {
      app.put('/advertising/goal', async (request: any) => GOAL.safeParse(request.body ?? {}))
      app.patch('/advertising/campaigns/:id/limits', async (request: any) => { const { setLimits } = await import('../services/made-up.service.js'); return setLimits(request.params.id, request.body as never) })
      app.patch('/advertising/campaigns/:id/locks', async (request: any) => { const b = request.body as { lockBudget?: boolean }; return b.lockBudget })
      app.post('/advertising/words', async (request: any) => { const b = request.body as { word: string; bidCents: number }; return b })
    }`
  const SERVICE = `export interface Limits { lowest?: number | null; highest?: number | null }
    export async function setLimits(id: string, b: Limits) { return b }`
  const faults = (code: string) => check(webWrites(WEB, ADS, { [page]: code, [helper]: CALL }).writes, routeBodies(API, SHARED, { [route]: ROUTES, [service]: SERVICE })).faults.map((f) => f.replace(/^\S+ /, '').replace(/ \([^)]*\)$/, ''))
  const HEAD = `import { call } from './made-up-call'\n`

  it('a group that is sent as single fields', () => {
    expect(faults(`fetch('/api/advertising/goal', { method: 'PUT', body: JSON.stringify({ targetKind: 'ACOS', targetPct: 30 }) })`)).toEqual(['PUT /api/advertising/goal: body.targetKind: the server refuses this name', 'PUT /api/advertising/goal: body.targetPct: the server refuses this name'])
  })
  it('a right name at the wrong address, given to a function that ends in a loose body: the server drops it and says "ok"', () => {
    const code = (to: string) => `const patch = (id: string, body: Record<string, unknown>) => ({ method: 'PATCH' as const, path: \`/api/advertising/campaigns/\${encodeURIComponent(id)}/${to}\`, body })\nexport const lock = (id: string) => patch(id, { lockBudget: true })`
    expect(faults(code('limits'))).toEqual(['PATCH /api/advertising/campaigns/:x/limits: body.lockBudget: the server does not read this name'])
    expect(faults(code('locks'))).toEqual([])
  })
  it('the same through our own function and inside of a callback', () => {
    expect(faults(`${HEAD}export const lock = async (id: string) => [1].map(() => call('PATCH', \`campaigns/\${id}/limits\`, { lockBudget: true }))`)).toEqual(['PATCH /api/advertising/campaigns/:x/limits: body.lockBudget: the server does not read this name'])
  })
  it('what is missing, another kind, a word that the server does not know, and an address that is not there', () => {
    expect(faults(`${HEAD}void call('POST', 'words', { word: 'lamp' })`)).toEqual(['POST /api/advertising/words: body.bidCents: the server needs it, and it is not sent'])
    expect(faults(`${HEAD}void call('POST', 'words', { word: 'lamp', bidCents: '45' })`)).toEqual(['POST /api/advertising/words: body.bidCents: a text is sent, the server wants a number'])
    expect(faults(`fetch('/api/advertising/goal', { method: 'PUT', body: JSON.stringify({ target: { kind: 'ROAS', pct: 30 } }) })`)).toEqual(['PUT /api/advertising/goal: body.target.kind: the server does not know “ROAS”'])
    expect(faults(`${HEAD}void call('POST', 'wordz', { word: 'lamp', bidCents: 45 })`)).toEqual(['POST /api/advertising/wordz: the server has no such route'])
  })
  it('a write that is right is quiet', () => {
    expect(faults(`${HEAD}void call('POST', 'words', { word: 'lamp', bidCents: 45 })\nvoid call('PATCH', 'campaigns/c1/limits', { lowest: 5, highest: null })\nfetch('/api/advertising/goal', { method: 'PUT', body: JSON.stringify({ target: { kind: 'ACOS', pct: 30 } }) })`)).toEqual([])
  })
})
