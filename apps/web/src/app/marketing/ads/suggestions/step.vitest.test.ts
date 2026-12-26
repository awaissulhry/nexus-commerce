import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLevelBack } from './step'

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
  it('that list knows the level only: a rule whose own switch asks goes on asking, and it says so', async () => { const rule = server('OBSERVE', 'manual'); expect(await setLevelBack('r', 'AUTO')).toEqual({ runs: 'ASK' }); expect(rule).toEqual({ level: 'AUTO', control: 'manual' }) })
  it('without that switch it is on the level of before; from Off the way to Auto leads over Ask me', async () => { const rule = server('OFF', 'automate'); expect(await setLevelBack('r', 'AUTO')).toEqual({ runs: 'AUTO' }); expect(rule).toEqual({ level: 'AUTO', control: 'automate' }) })
  it('refused in the middle, it says where the rule stands', async () => { const rule = server('OFF', 'automate', 'AUTO'); expect(await setLevelBack('r', 'AUTO')).toEqual({ why: expect.stringMatching(/It is on Ask me now, not on Auto: It must run 14 days first/) }); expect(rule.level).toBe('PROPOSE') })
})
