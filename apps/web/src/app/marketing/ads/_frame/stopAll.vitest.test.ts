import { afterEach, describe, expect, it, vi } from 'vitest'

const { pause, resume } = vi.hoisted(() => ({ pause: vi.fn(async (_reason?: string) => ({ ok: true })), resume: vi.fn(async () => ({ ok: true })) }))
vi.mock('@/app/settings/ai/claude/claudeApi', () => ({ claudeApi: { pause, resume, rules: vi.fn(async () => ({ autonomy: { paused: true, reason: null } })) } }))
vi.mock('@/lib/backend-url', () => ({ getBackendUrl: () => 'http://api.test' }))

import { STOP_REASON, press, readSwitches, switchesNow, type EbayState } from './stopAll'
import type { AutomationState } from './frameFacts'

const amazon = (over: Partial<AutomationState> = {}): AutomationState => ({ autonomy: 'AUTO', halted: true, haltedAt: null, haltReason: STOP_REASON, effectivelyStopped: true, degraded: false, ...over })
const ebay = (over: Partial<EbayState> = {}): EbayState => ({ globalMode: 'SUGGEST', halted: true, haltReason: STOP_REASON, haltedBy: 'user-1', ...over })

type Call = [string, { method?: string; body?: string } | undefined]
function answers(byPath: Record<string, { status?: number; body?: unknown }>) {
  const f = vi.fn(async (url: string) => {
    const hit = Object.entries(byPath).find(([p]) => url.endsWith(p))?.[1] ?? { body: {} }
    return { ok: (hit.status ?? 200) < 400, status: hit.status ?? 200, json: async () => hit.body ?? {} }
  })
  vi.stubGlobal('fetch', f)
  return () => (f.mock.calls as unknown as Call[]).map(([url, init]) => ({ url: url.replace('http://api.test/api/', ''), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(init.body) : null }))
}

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('Stop all uses the three stops that exist', () => {
  it('halts Amazon, halts eBay, pauses Claude; no level is touched', async () => {
    const calls = answers({})
    expect(await press('stop', ['amazon', 'ebay', 'claude'])).toEqual([])
    expect(calls()).toEqual([
      { url: 'advertising/automation/halt', method: 'POST', body: { reason: STOP_REASON } },
      { url: 'ebay-ads/automation/state', method: 'POST', body: { halted: true, haltReason: STOP_REASON } },
    ])
    expect(pause).toHaveBeenCalledWith(STOP_REASON)
  })
  it('one that fails does not hold the others back, and says why', async () => {
    answers({ 'ebay-ads/automation/state': { status: 503, body: { error: 'eBay does not answer' } } })
    expect(await press('stop', ['amazon', 'ebay', 'claude'])).toEqual([{ id: 'ebay', why: 'eBay does not answer' }])
    expect(pause).toHaveBeenCalledTimes(1)
  })
  it('a missing right is said in plain words', async () => {
    answers({ 'advertising/automation/halt': { status: 403, body: { error: 'forbidden' } } })
    expect(await press('stop', ['amazon'])).toEqual([{ id: 'amazon', why: 'you may not do this' }])
  })
})

describe('Start lifts only the stops', () => {
  it('starts what it is asked to start', async () => {
    const calls = answers({})
    await press('start', ['amazon', 'ebay'])
    expect(calls().map((c) => [c.url, c.body])).toEqual([['advertising/automation/resume', {}], ['ebay-ads/automation/state', { halted: false }]])
    expect(resume).not.toHaveBeenCalled()
  })
  it('says the level each one goes back to', () => {
    const now = switchesNow({ amazon: amazon(), ebay: ebay(), claude: { paused: true, reason: null } })
    expect(now.map((s) => [s.id, s.starts, s.words])).toEqual([
      ['amazon', true, 'Auto, as before the stop.'],
      ['ebay', true, 'Ask me, as before the stop.'],
      ['claude', true, 'Each kind as before the stop.'],
    ])
  })
  it('another reason for the stop is said before a person lifts it', () => {
    expect(switchesNow({ amazon: amazon({ haltReason: '264 actions in the last hour' }), ebay: null, claude: null })[0]!.words).toContain('It was stopped because: 264 actions in the last hour.')
  })
  it('a stop of all eBay that the version before made for one market: Start lifts it, and says what it was', () => {
    expect(switchesNow({ amazon: null, ebay: ebay({ haltReason: 'spend ceiling breached for EBAY_IT', haltedBy: 'auto:spend-ceiling' }), claude: null })[1]).toEqual({ id: 'ebay', stopped: true, starts: true, words: 'Ask me, as before the stop. It was stopped because: the money of the month for eBay Italy is used up.' })
  })
  it('what runs is left alone; what was not read is not called running', () => {
    const now = switchesNow({ amazon: amazon({ halted: false }), ebay: null, claude: { paused: false, reason: null } })
    expect(now.map((s) => [s.stopped, s.starts])).toEqual([[false, false], [null, false], [false, false]])
    expect(switchesNow({ amazon: amazon({ degraded: true }), ebay: null, claude: null })[0]).toMatchObject({ stopped: null, starts: false })
  })
  it('an answer that says "stopped" is never "started", and says why', async () => {
    answers({ 'ebay-ads/automation/state': { body: ebay({ haltReason: 'spend ceiling breached for EBAY_DE', haltedBy: 'auto:spend-ceiling' }) } })
    const [no] = await press('start', ['ebay'])
    expect(no!.id).toBe('ebay'); expect(no!.why).toContain('the money of the month for eBay Germany is used up')
    answers({ 'ebay-ads/automation/state': { body: ebay({ halted: false, haltReason: null }) } })
    expect(await press('start', ['ebay'])).toEqual([])
  })
  it('🔴 a market over its month limit is told beside the switch: Start lifts the stop of eBay, and that market still waits', async () => {
    const read = async (mtdCents: number, more: object = {}) => { answers({ 'advertising/automation/state': { body: amazon() }, 'ebay-ads/automation/state': { body: { state: ebay(more), ceilings: [{ marketplace: 'EBAY_IT', mtdCents, capCents: 1000, halted: mtdCents >= 1000 }, { marketplace: 'EBAY_ES', mtdCents: 1, capCents: 1000 }] } } }); return (await readSwitches())[1] }
    expect(await read(1200)).toEqual({ id: 'ebay', stopped: true, starts: true, limit: true, words: 'Ask me, as before the stop. Italy waits: its month limit is used up' })
    expect(await read(1200, { halted: false })).toEqual({ id: 'ebay', stopped: false, starts: false, limit: true, words: 'Not stopped. It is on Ask me. Italy waits: its month limit is used up' })
    expect(await read(200)).toEqual({ id: 'ebay', stopped: true, starts: true, words: 'Ask me, as before the stop.' }); expect(await read(200, { halted: false })).toEqual({ id: 'ebay', stopped: false, starts: false, words: 'Not stopped. It is on Ask me' })
  })
  it('reads the three, and one failed read leaves the others', async () => {
    answers({ 'advertising/automation/state': { body: amazon() }, 'ebay-ads/automation/state': { status: 500 } })
    expect((await readSwitches()).map((s) => [s.id, s.stopped])).toEqual([['amazon', true], ['ebay', null], ['claude', true]])
  })
})
