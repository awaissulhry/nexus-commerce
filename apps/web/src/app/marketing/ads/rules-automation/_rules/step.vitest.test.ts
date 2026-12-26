/** A step of a rule from a page that is not the list of its rules: one press may only make it do less. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setRuleStep, upWays } from './step'

afterEach(() => vi.unstubAllGlobals())
/** A small server that keeps one rule: its level, and its own switch. `lose`: it does it, and the answer never comes. */
const server = (level: string, control: 'manual' | 'automate', o: { refuse?: string; lose?: boolean } = {}) => {
  const rule = { level, control }, sent: string[] = [], how = { ...o }
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null, json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    if (!body) return json({ rule: { id: 'r', enabled: rule.level !== 'OFF', autonomyLevel: rule.level, actions: [{ type: 'bid', control: rule.control }] } })
    sent.push(body.level ?? 'switch'); if (body.level === how.refuse) return json({ error: 'It must run 14 days first.' }, 409)
    if (body.level) rule.level = body.level; else rule.control = body.actions[0].control
    if (how.lose) throw new TypeError('network')
    return json({ ok: true })
  })
  return { rule, sent, how }
}
describe('one press', () => {
  it('a step up sends nothing: it says from what to what, as the rule stands at the server and not as the page shows it', async () => {
    for (const [level, control, to, up] of [['PROPOSE', 'automate', 'AUTO', { now: 'ASK', next: 'AUTO' }], ['OBSERVE', 'automate', 'ASK', { now: 'WATCH', next: 'ASK' }], ['OFF', 'automate', 'WATCH', { now: 'OFF', next: 'WATCH' }], ['OFF', 'manual', 'AUTO', { now: 'OFF', next: 'ASK' }]] as const) { const s = server(level, control); expect(await setRuleStep('r', to)).toEqual({ up }); expect(s.sent).toEqual([]) }
  })
  it('a step down goes at once, and its own switch stays', async () => { const s = server('AUTO', 'automate'); expect(await setRuleStep('r', 'ASK')).toEqual({ runs: 'ASK' }); expect(s.rule).toEqual({ level: 'PROPOSE', control: 'automate' }) })
  it('refused, or without an answer, it says why', async () => {
    server('AUTO', 'automate', { refuse: 'OFF' }); expect(await setRuleStep('r', 'OFF')).toEqual({ no: expect.stringContaining('It must run 14 days first') }); server('AUTO', 'automate', { lose: true }); expect(await setRuleStep('r', 'OFF')).toEqual({ no: expect.stringContaining('No answer') })
  })
})
describe('after the look and its tick', () => {
  it('the step up is saved, from Off over Ask me, and "Take back" puts back exactly what stood there', async () => { const s = server('OFF', 'automate'), w = upWays('r', 'AUTO'); expect(await w.save()).toBeNull(); expect(s.sent).toEqual(['PROPOSE', 'AUTO']); expect(await w.back()).toBeNull(); expect(s.rule).toEqual({ level: 'OFF', control: 'automate' }) })
  it('refused in the middle, it says where the rule stands; a lost answer can be taken back too', async () => {
    const s = server('OFF', 'automate', { refuse: 'AUTO' }), w = upWays('r', 'AUTO'); expect(await w.save()).toMatchObject({ words: expect.stringMatching(/^It is on Ask me now, not on Auto/), now: 'Ask me' }); expect(await w.back()).toBeNull(); expect(s.rule.level).toBe('OFF')
    const l = server('PROPOSE', 'automate', { lose: true }), x = upWays('r', 'AUTO'); expect(await x.save()).toMatchObject({ lost: true }); expect(l.rule.level).toBe('AUTO'); l.how.lose = false; expect(await x.back()).toBeNull(); expect(l.rule.level).toBe('PROPOSE')
  })
})
