import { afterEach, describe, expect, it, vi } from 'vitest'
import { saveAll } from './LookAndSave'
import { archiveHeld, haltShop, lookNowEbay, putDial, runNow, saveDial, saveStep, shelve } from './saves'

const sent: Array<{ method: string; path: string; body: unknown }> = []
let answer: (path: string) => { status: number; body: unknown } = () => ({ status: 200, body: { ok: true } })
vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => { const path = String(url).replace(/^.*\/api\//, ''); sent.push({ method: init?.method ?? 'GET', path, body: init?.body ? JSON.parse(String(init.body)) : null }); const a = answer(path); return new Response(JSON.stringify(a.body), { status: a.status }) })
afterEach(() => { sent.length = 0; answer = () => ({ status: 200, body: { ok: true } }) })
const wrote = () => sent.filter((s) => s.method !== 'GET').map((s) => [s.method, s.path, s.body])

describe('each switch goes where it always went', () => {
  it('the shops', async () => {
    await saveDial('amazon', 'ASK'); await saveDial('ebay', 'AUTO'); await haltShop('amazon', true); await haltShop('amazon', false); await haltShop('ebay', true); await haltShop('ebay', false)
    expect(wrote()).toEqual([['POST', 'advertising/automation/autonomy', { level: 'SUGGEST' }], ['POST', 'ebay-ads/automation/state', { globalMode: 'AUTO' }], ['POST', 'advertising/automation/halt', { reason: 'Amazon stopped in the Control room' }], ['POST', 'advertising/automation/resume', {}], ['POST', 'ebay-ads/automation/state', { halted: true, haltReason: 'eBay stopped in the Control room' }], ['POST', 'ebay-ads/automation/state', { halted: false }]])
  })
  it('eBay that stops itself again at once over its month limit is not "started again"', async () => {
    answer = () => ({ status: 200, body: { globalMode: 'AUTO', halted: true, haltReason: 'spend ceiling breached for EBAY_IT' } })
    expect(await haltShop('ebay', false)).toContain('the money of the month for eBay Italy is used up'); expect(await haltShop('ebay', true)).toBeNull()
    answer = () => ({ status: 200, body: { globalMode: 'AUTO', halted: false, haltReason: null } }); expect(await haltShop('ebay', false)).toBeNull()
  })
  it('a helper of Nexus: up says "confirm", down does not', async () => {
    const h = { id: 'engine:auto-bid', key: 'auto-bid', switchedAt: 'engine' as const, name: 'x' }; await saveStep(h, 'OFF', 'AUTO'); await saveStep(h, 'AUTO', 'OFF')
    expect(wrote()).toEqual([['POST', 'advertising/automation/engine-switch/auto-bid', { mode: 'AUTO', confirm: true }], ['POST', 'advertising/automation/engine-switch/auto-bid', { mode: 'OFF' }]])
  })
  it('a rule of eBay, and a rule of Amazon with its belt', async () => {
    await saveStep({ id: 'ebay:r', key: null, switchedAt: 'ebay', name: 'x' }, 'ASK', 'AUTO'); expect(wrote()).toEqual([['POST', 'ebay-ads/automation/rules/r', { enabled: true, mode: 'AUTOPILOT' }]]); sent.length = 0
    answer = (path) => ({ status: 200, body: path.startsWith('advertising/automation-rules/') ? { rule: { id: 'a', name: 'x', actions: [{ type: 'adjust_ad_bid' }] } } : { ok: true } }); await saveStep({ id: 'rule:a', key: null, switchedAt: 'rule', name: 'x' }, 'ASK', 'WATCH'); expect(wrote()).toContainEqual(['PATCH', 'advertising/autonomy/rules/a', { level: 'OBSERVE' }])
  })
  it('one that has its switch on its own page is never written here', async () => { expect(await saveStep({ id: 'plan:x', key: null, switchedAt: 'own', name: 'x' }, 'AUTO', 'OFF')).toMatch(/own page/); expect(sent).toEqual([]) })
  it('a look by hand, and the archive of each kind', async () => {
    await runNow('ads-auto-bid'); await lookNowEbay('r'); for (const job of ['bids', 'budgets', 'places', 'harvest', 'blocks'] as const) await shelve({ id: 'rule:a', job }); await shelve({ id: 'rule:a', job: 'bids' }, true)
    expect(wrote().map((w) => w[1])).toEqual(['sync-logs/cron/ads-auto-bid/trigger', 'ebay-ads/automation/evaluate', 'advertising/bid-rules/a/archive', 'advertising/money-pages/rules/budget/a/archive', 'advertising/money-pages/rules/placement/a/archive', 'advertising/harvest/rules/a/archive', 'advertising/waste/rules/a/archive', 'advertising/bid-rules/a/unarchive'])
    expect(archiveHeld({ kind: 'rule', channel: 'amazon', job: 'guards' })).toMatch(/planned/); expect(archiveHeld({ kind: 'rule', channel: 'amazon', job: 'bids' })).toBeNull()
  })
  it('a shop: up without the tick is measured at the server, also when the page still shows a higher step', async () => {
    for (const [shop, path, body] of [['amazon', 'advertising/automation/state', { autonomy: 'OFF' }], ['ebay', 'ebay-ads/automation/state', { state: { globalMode: 'OFF' } }]] as const) {
      sent.length = 0; answer = (p) => ({ status: 200, body: p === path ? body : { ok: true } }); expect(await putDial(shop, 'ASK', false)).toEqual({ up: 'OFF' }); expect(wrote()).toEqual([]); expect(await putDial(shop, 'ASK', true)).toBeNull(); expect(wrote()).toHaveLength(1); expect(await putDial(shop, 'OFF', false)).toBeNull()
    }
    sent.length = 0; answer = () => ({ status: 502, body: null }); expect(await putDial('ebay', 'ASK', false)).toMatch(/could not be read/); expect(wrote()).toEqual([])
  })
  it('a no of the server comes back in words, and an answer that got lost never says "saved"', async () => {
    answer = () => ({ status: 403, body: { error: 'forbidden' } }); expect(await saveDial('amazon', 'AUTO')).toBeTruthy(); vi.stubGlobal('fetch', async () => { throw new TypeError('network') }); expect(await saveDial('amazon', 'AUTO')).toMatch(/^No answer: it may be saved/)
  })
})
it('one that is refused never holds the next one back, and each has its own answer', async () => {
  const change = (id: string) => ({ id, what: 'Step', now: 'Off', next: 'Auto' }), line = (id: string, why: string | null) => ({ change: change(id), save: async () => why, back: async () => null })
  expect(await saveAll([line('a', null), line('b', 'Too young'), line('c', null)], 'save')).toEqual({ a: { ok: true, words: 'Saved', stands: 'new' }, b: { ok: false, words: 'Too young', stands: 'old' }, c: { ok: true, words: 'Saved', stands: 'new' } })
})
