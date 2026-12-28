import Fastify from 'fastify'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const warn = vi.hoisted(() => vi.fn())
vi.mock('../../utils/logger.js', () => ({ logger: { warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
import { namesOf, noteUnknownFields, OnceAnHour, TAKES, unknownNames } from './known-fields.js'

beforeEach(() => warn.mockReset())

describe('the names of a write', () => {
  const names = namesOf('changes(id budget) reason override(reason) shown')
  it('reads a line, with what a list or a group holds', () => {
    expect([...names.keys()]).toEqual(['changes', 'reason', 'override', 'shown']); expect([...names.get('changes')!.keys()]).toEqual(['id', 'budget']); expect(names.get('shown')).toBeNull()
  })
  it.each([
    [{ changes: [{ id: 'a', budget: 1 }], reason: 'x', shown: { any: { thing: 1 } } }, []],
    [{ changes: [{ id: 'a', cents: 4 }, { id: 'b', cents: 5, why: '' }], pinBudget: true }, ['changes[].cents', 'changes[].why', 'pinBudget']],
    [{ override: { why: 'x' } }, ['override.why']],
    [{ pressId: 'p', stopWindow: 'person' }, []],
    [{ changes: [{ id: 'a', pressId: 'p' }] }, ['changes[].pressId']],
    [null, []], ['text', []], [{ changes: null }, []],
  ])('%j', (body, fields) => expect(unknownNames(body, names)).toEqual(fields))
  it('every line can be read: brackets close, and no name stands twice', () => {
    for (const [route, line] of Object.entries(TAKES)) {
      expect([route, (line.match(/\(/g) ?? []).length]).toEqual([route, (line.match(/\)/g) ?? []).length])
      const flat = line.replace(/\([^)]*\)/g, '').split(/\s+/).filter(Boolean); expect([route, new Set(flat).size]).toEqual([route, flat.length])
      expect(route).toMatch(/^(?:POST|PUT|PATCH) \/(?:advertising|ebay-ads)\//)
    }
  })
  it('the same one once an hour; a sender with ever new names does not fill the memory', () => {
    const once = new OnceAnHour(), H = 3_600_000
    expect([once.may('a', 0), once.may('a', H - 1), once.may('b', 5), once.may('a', H), once.may('a', H + 1)]).toEqual([true, false, true, true, false])
    let n = 0; for (let i = 0; i < 5_000; i++) if (once.may(`x${i}`, H + 2)) n++
    expect(n).toBeLessThan(1_001); expect(once.may('later', 3 * H)).toBe(true)
  })
})

describe('the note beside the routes', () => {
  const PINS = 'PATCH /advertising/campaigns/:id/pins'
  const app = async () => {
    const a = Fastify(), got: unknown[] = []
    await a.register(async (f) => {
      noteUnknownFields(f)
      f.patch('/advertising/campaigns/:id/pins', async (r) => { got.push(r.body); return { ok: true } })
      f.post('/advertising/something-else', async (r) => { got.push(r.body); return { ok: true } })
    }, { prefix: '/api' })
    const send = (payload?: object, url = '/api/advertising/campaigns/c1/pins', method: 'PATCH' | 'POST' = 'PATCH') => a.inject({ method, url, ...(payload ? { payload } : {}) })
    return { send, got }
  }
  it('🔴 writes down the route and the name, never the value; the write goes on as before', async () => {
    const { send, got } = await app(), r = await send({ pinBids: true, pinnedBudget: 'secret-7' })
    expect([r.statusCode, r.json()]).toEqual([200, { ok: true }]); expect(got).toEqual([{ pinBids: true, pinnedBudget: 'secret-7' }])
    expect(warn.mock.calls).toEqual([[expect.stringContaining('[ads-unknown-field]'), { route: PINS, field: 'pinnedBudget' }]]); expect(JSON.stringify(warn.mock.calls)).not.toContain('secret-7')
  })
  it('the same name of the same route once, another one again; a name that could be a value is not told', async () => {
    const { send } = await app()
    await send({ pinnedBudget: 1 }); await send({ pinnedBudget: 2 }); await send({ other: 1 }); await send({ 'anna@example.test bought 7': 1 })
    expect(warn.mock.calls.map((c) => (c[1] as { field: string }).field)).toEqual(['pinnedBudget', 'other', '(not a name)'])
  })
  it('is quiet for what the route knows, for a write without a body and for a route that is not in the list', async () => {
    const { send } = await app()
    await send({ pinBudget: true, pinNote: null }); await send(); await send({ anything: 1 }, '/api/advertising/something-else', 'POST')
    expect(warn).not.toHaveBeenCalled()
  })
  it('a log that fails stops no write', async () => {
    warn.mockImplementationOnce(() => { throw new Error('disk full') })
    const { send, got } = await app(); expect((await send({ pinnedBudget: 1 })).statusCode).toBe(200); expect([got.length, warn.mock.calls.length]).toEqual([1, 1])
  })
})
