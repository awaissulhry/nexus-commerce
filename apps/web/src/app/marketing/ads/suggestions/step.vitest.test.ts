import { afterEach, describe, expect, it, vi } from 'vitest'
import { askMeToo } from '../_today/back'
import { setRuleStep, upWays } from '../rules-automation/_rules/step'

afterEach(() => vi.unstubAllGlobals())
/** A small server that keeps one rule: its level, and its own switch. */
const server = (level: string, control: 'manual' | 'automate', refuse?: string) => {
  const rule = { level, control }
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null, json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    if (!body) return json({ rule: { id: 'r', enabled: rule.level !== 'OFF', autonomyLevel: rule.level, actions: [{ type: 'budget', control: rule.control }] } })
    if (body.level === refuse) return json({ error: 'It must run 14 days first.' }, 409)
    if (body.level) rule.level = body.level; else rule.control = body.actions[0].control
    return json({ ok: true })
  })
  return rule
}
describe('a level of the change log, set back', () => {
  it('that list knows the level only: a rule whose own switch asks goes on asking, and it says so', async () => { const rule = server('PROPOSE', 'manual'); expect(await setRuleStep('r', 'AUTO')).toEqual({ runs: 'ASK' }); expect(rule).toEqual({ level: 'AUTO', control: 'manual' }) })
  it('a step down is one press', async () => { const rule = server('AUTO', 'automate'); expect(await setRuleStep('r', 'WATCH')).toEqual({ runs: 'WATCH' }); expect(rule).toEqual({ level: 'OBSERVE', control: 'automate' }) })
  it('a step up is never sent by it: it says from what to what, as the rule stands now and not as the list says', async () => {
    for (const [level, control, to, up] of [['PROPOSE', 'automate', 'AUTO', { now: 'ASK', next: 'AUTO' }], ['OFF', 'manual', 'AUTO', { now: 'OFF', next: 'ASK' }], ['OFF', 'automate', 'WATCH', { now: 'OFF', next: 'WATCH' }], ['OBSERVE', 'automate', 'ASK', { now: 'WATCH', next: 'ASK' }]] as const) { const rule = server(level, control); expect(await setRuleStep('r', to)).toEqual({ up }); expect(rule).toEqual({ level, control }) }
  })
})
describe('the look of a step up', () => {
  it('saves it, over Ask me from Off, and puts back exactly what stood there', async () => {
    const rule = server('OFF', 'automate'), w = upWays('r', 'AUTO'); expect(await w.save()).toBeNull(); expect(rule).toEqual({ level: 'AUTO', control: 'automate' }); expect(await w.back()).toBeNull(); expect(rule).toEqual({ level: 'OFF', control: 'automate' })
  })
  it('refused in the middle, it says where the rule stands, and it can be put back', async () => {
    const rule = server('OFF', 'automate', 'AUTO'), w = upWays('r', 'AUTO'); expect(await w.save()).toMatchObject({ words: expect.stringMatching(/It is on Ask me now, not on Auto: It must run 14 days first/), now: 'Ask me' }); expect(rule.level).toBe('PROPOSE'); expect(await w.back()).toBeNull(); expect(rule.level).toBe('OFF')
  })
})
it('"Ask me too" stops a rule that works alone, and never makes one do more that somebody put lower since', async () => {
  const rule = server('AUTO', 'automate'); expect(await askMeToo('r')).toBeNull(); expect(rule.level).toBe('PROPOSE')
  for (const level of ['OFF', 'OBSERVE']) { const low = server(level, 'automate'); expect(await askMeToo('r')).toMatch(/does less than that already/); expect(low.level).toBe(level) }
})
