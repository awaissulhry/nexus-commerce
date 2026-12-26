import { describe, expect, it } from 'vitest'
import { saveSchedule } from './save'

describe('campaigns that move from one budget schedule to another', () => {
  const moves = [{ id: 'a', name: 'Nights', n: 1, keep: ['x'], all: ['x', 'c1'] }, { id: 'b', name: 'Sale', n: 1, keep: [], all: ['c2'] }]
  const run = async (o: { no?: RegExp; lost?: RegExp } = {}) => {
    const held: Record<string, unknown> = { a: moves[0]!.all, b: moves[1]!.all }, sent: string[] = [], count: Record<string, number> = {}
    const out = await saveSchedule(async (_m, path, b) => { const id = path.split('/')[1] ?? 'new'; count[id] = (count[id] ?? 0) + 1; const what = `${id} ${count[id]}`; sent.push(what); if (o.no?.test(what)) return { ok: false, status: 409, body: null, error: 'Not now.' }; if (id !== 'new') held[id] = (b as { campaigns: unknown }).campaigns; else held.new = true; return o.lost?.test(what) ? { ok: false, status: 0, body: null, error: 'No answer.' } : { ok: true, status: 200, body: { restore: { restored: 1, kept: 0, refused: 0 } }, error: '' } }, { id: null, body: {}, moves })
    return { held, sent, out }
  }
  it('the new one is refused: they are back in the old ones, and it says so', async () => { const r = await run({ no: /new/ }); expect(r.held).toEqual({ a: ['x', 'c1'], b: ['c2'] }); expect(r.out.words).toBe('Not now. The campaigns are back in “Nights” and “Sale”.') })
  it('one does not let go, or its answer is lost: the others are back too', async () => {
    const no = await run({ no: /b 1/ }); expect(no.held).toEqual({ a: ['x', 'c1'], b: ['c2'] }); expect(no.out).toMatchObject({ reply: null, words: 'Nothing is saved: “Sale” did not let go of 1 campaign. Not now. The campaigns are back in “Nights”.' })
    const lost = await run({ lost: /b 1/ }); expect(lost.held).toEqual({ a: ['x', 'c1'], b: ['c2'] })
  })
  it('one does not take them back: it says which', async () => { const r = await run({ no: /new|a 2/ }); expect(r.held).toEqual({ a: ['x'], b: ['c2'] }); expect(r.out.words).toBe('Not now. The campaigns are back in “Sale”. “Nights” did not take 1 campaign back: it is in no schedule now, and keeps its own budget.') })
  it('the answer of the new one is lost: it may be there, so nothing is put back', async () => { const r = await run({ lost: /new/ }); expect(r.held).toMatchObject({ a: ['x'], b: [], new: true }); expect(r.out.words).toBe('No answer. Nexus does not know if it is saved. The campaigns left “Nights” and “Sale” already: look in the list before you save again.') })
  it('all goes well: the budgets that went back are counted', async () => expect((await run()).out).toMatchObject({ words: null, back: { restored: 3, kept: 0, refused: 0 } }))
})
