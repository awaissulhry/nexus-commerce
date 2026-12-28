/** The old page of the eBay rules: one press never lets eBay do more, also when the page is older than the server. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ebayWrite, haltNow, pressRule, pressSwitch, startEbay } from './press'

afterEach(() => vi.unstubAllGlobals())
const server = (state: { globalMode: string; halted?: boolean; haltReason?: string | null }, rules: Array<{ id: string; enabled: boolean; mode: string }> = [], unread = false, ceilings: unknown[] = [], answer: unknown = { ok: true }) => {
  const sent: unknown[] = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = String(url).replace(/^.*\/api\/ebay-ads/, ''), json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    if (init?.method === 'POST') { sent.push([path, JSON.parse(String(init.body))]); return json(answer) }
    if (path === '/automation/state') return json({ state: { halted: false, haltReason: null, ...state }, ceilings })
    if (path === '/automation/rules') return unread ? json({ error: 'x' }, 500) : json({ rules })
    return json(rules.find((r) => path.endsWith(`/${r.id}`)))
  })
  return sent
}
describe('the switch of eBay', () => {
  it('up is measured at the server: the page may still show Auto when somebody else put it on Off', async () => {
    for (const [now, next] of [['OFF', 'SUGGEST'], ['OFF', 'AUTO'], ['SUGGEST', 'AUTO']] as const) { const sent = server({ globalMode: now }); expect(await pressSwitch(next)).toEqual({ up: now }); expect(sent).toEqual([]) }
  })
  it('down goes at once', async () => { const sent = server({ globalMode: 'AUTO' }); expect(await pressSwitch('SUGGEST')).toBeNull(); expect(sent).toEqual([['/automation/state', { globalMode: 'SUGGEST' }]]) })
})
describe('one rule of eBay', () => {
  it('up is measured at the server, also for a rule that the page shows as off', async () => {
    const on = server({ globalMode: 'AUTO' }, [{ id: 'r', enabled: true, mode: 'PROPOSE' }]); expect(await pressRule('r', { mode: 'AUTOPILOT' })).toEqual({ up: { now: 'ASK', next: 'AUTO' } }); expect(on).toEqual([])
    const off = server({ globalMode: 'AUTO' }, [{ id: 'r', enabled: false, mode: 'AUTOPILOT' }]); expect(await pressRule('r', { enabled: true })).toEqual({ up: { now: 'OFF', next: 'AUTO' } }); expect(off).toEqual([])
  })
  it('down goes at once, and a rule that is off may learn its step', async () => {
    const on = server({ globalMode: 'AUTO' }, [{ id: 'r', enabled: true, mode: 'AUTOPILOT' }]); expect(await pressRule('r', { enabled: false })).toBeNull(); expect(on).toEqual([['/automation/rules/r', { enabled: false }]])
    const off = server({ globalMode: 'AUTO' }, [{ id: 'r', enabled: false, mode: 'PROPOSE' }]); expect(await pressRule('r', { mode: 'AUTOPILOT' })).toBeNull(); expect(off).toEqual([['/automation/rules/r', { mode: 'AUTOPILOT' }]])
  })
})
describe('start eBay again', () => {
  const rules = [{ id: 'a', enabled: true, mode: 'AUTOPILOT' }, { id: 'b', enabled: false, mode: 'AUTOPILOT' }, { id: 'c', enabled: true, mode: 'PROPOSE' }]
  it('says how many rules are on Auto, and what the switch of eBay lets them do', async () => {
    server({ globalMode: 'AUTO', halted: true, haltReason: 'too much' }, rules); expect(await haltNow()).toEqual({ reason: 'too much', note: '1 of 3 rules is on Auto. It changes your eBay ads by itself again, from its next check' })
    server({ globalMode: 'SUGGEST', halted: true }, rules); expect((await haltNow())!.note).toBe('1 of 3 rules is on Auto. eBay stands on Suggest, so rules only ask')
    server({ globalMode: 'OFF', halted: true }, rules); expect((await haltNow())!.note).toBe('1 of 3 rules is on Auto. eBay stands on Off, so no rule works until you put it higher')
    server({ globalMode: 'AUTO', halted: true }, [], true); expect((await haltNow())!.note).toBe('Nexus could not read how many rules are on Auto. They change your eBay ads by themselves again, from their next check')
  })
  it('a market over its month limit is told before the press', async () => {
    server({ globalMode: 'AUTO', halted: true, haltReason: 'spend ceiling breached for EBAY_DE' }, rules, false, [{ marketplace: 'EBAY_DE', mtdCents: 7, capCents: 7 }])
    expect((await haltNow())!.note).toMatch(/^The money of the month for eBay Germany is used up, so it stops again at once: raise the limit first\. 1 of 3 rules/)
  })
  it('it is started only when the answer says that it runs', async () => {
    const sent = server({ globalMode: 'AUTO', halted: true }, rules, false, [], { halted: false, haltReason: null }); expect(await startEbay()).toBeNull(); expect(sent).toEqual([['/automation/state', { halted: false }]])
    server({ globalMode: 'AUTO', halted: true }, rules, false, [], { halted: true, haltReason: 'spend ceiling breached for EBAY_DE' }); expect(await startEbay()).toContain('for eBay Germany is used up')
  })
  it('somebody started it already: nothing to ask', async () => { server({ globalMode: 'AUTO' }, rules); expect(await haltNow()).toBeNull() })
})
it('a write without a clear answer is never a no', async () => {
  for (const f of [() => { throw new TypeError('Failed to fetch') }, () => new Response('<html>', { status: 502 })]) { vi.stubGlobal('fetch', async () => f()); expect(await ebayWrite('/automation/state', {})).toMatchObject({ lost: true }) }
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: 'You may not do this' }), { status: 403 })); expect(await ebayWrite('/automation/state', {})).toBe('You may not do this')
})
