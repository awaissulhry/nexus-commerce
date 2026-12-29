/**
 * The saving of a draft send. The rule it keeps: Amazon is never asked for a number that the person does not see.
 * "Send" here is what FbaDraftEditor's sendNow does: `if (await saver.flush(plan)) ask Amazon for what the server holds`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FbaDraftUpdateRequest } from '@nexus/shared/fba-send'
import { draftSaver, type SaveAnswer, type SaveState } from './draftSaver'

const units = (n: number, id = 'p1'): FbaDraftUpdateRequest => ({ lines: [{ productId: id, cases: [], looseUnits: n }] })
const refused: SaveAnswer = { ok: false, message: 'The server is busy', code: null }

/** A stand-in server: what it holds of each draft, what it answers next, and what Amazon was asked. */
function stage() {
  const held: Record<string, FbaDraftUpdateRequest> = { A: units(50), B: units(5) }
  const answers: Array<'yes' | 'no' | 'lost' | (() => Promise<void>)> = []
  const writes: string[] = []
  const said: Array<[string, SaveState]> = []
  const asked: Array<FbaDraftUpdateRequest> = []
  const saver = draftSaver({
    delayMs: 600,
    tell: (plan, state) => { said.push([plan, state]) },
    write: async (plan, change) => {
      const answer = answers.shift() ?? 'yes'
      writes.push(`${plan}:${change.lines?.map((l) => l.looseUnits).join('+') ?? change.from}`)
      if (typeof answer === 'function') await answer()
      if (answer === 'lost') throw new Error('Failed to fetch')
      if (answer === 'no') return refused
      held[plan] = { ...held[plan], ...change }
      return { ok: true }
    },
  })
  const send = async (plan: string) => { const go = await saver.flush(plan); if (go) asked.push(held[plan]); return go }
  return { held, answers, writes, said, asked, saver, send, last: () => said.at(-1) }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('a save that failed, then Send', () => {
  for (const how of ['no', 'lost'] as const) {
    it(`${how === 'no' ? 'refused' : 'no answer'}: Send saves first; while that fails, Amazon is not asked`, async () => {
      const t = stage()
      t.answers.push(how, how)
      t.saver.change('A', units(30))
      await vi.advanceTimersByTimeAsync(600)
      expect(t.last()).toEqual(['A', expect.objectContaining({ state: 'error', waits: true })])

      expect(await t.send('A')).toBe(false)
      expect(t.asked).toEqual([])

      expect(await t.send('A')).toBe(true)
      expect(t.asked).toEqual([units(30)])
      expect(t.writes).toEqual(['A:30', 'A:30', 'A:30'])
      expect(t.last()).toEqual(['A', { state: 'saved' }])
    })
  }

  it('a SKU taken out that was not saved does not go to Amazon', async () => {
    const t = stage()
    t.held.A = { lines: [...units(50).lines!, ...units(8, 'p2').lines!] }
    t.answers.push('no')
    expect(await t.saver.save('A', units(50))).toBe(false)
    expect(await t.send('A')).toBe(true)
    expect(t.asked).toEqual([units(50)])
  })

  it('a delete that was refused forgets nothing', async () => {
    const t = stage()
    t.saver.change('A', units(30))
    await t.saver.hold('A')
    await vi.advanceTimersByTimeAsync(5000)
    expect(t.writes).toEqual([])
    expect(await t.send('A')).toBe(true)
    expect(t.asked).toEqual([units(30)])
  })
})

describe('the order of the writes', () => {
  it('a slow older save never lands on top of a newer one, and Send waits for both', async () => {
    const t = stage()
    t.answers.push(() => new Promise((done) => { setTimeout(done, 3000) }))
    t.saver.change('A', units(40))
    await vi.advanceTimersByTimeAsync(700)
    t.saver.change('A', units(30))
    const sent = t.send('A')
    await vi.advanceTimersByTimeAsync(3000)
    expect(await sent).toBe(true)
    expect(t.writes).toEqual(['A:40', 'A:30'])
    expect(t.asked).toEqual([units(30)])
  })

  it('typing saves once, a moment after the last key', async () => {
    const t = stage()
    for (const n of [3, 30, 300]) { t.saver.change('A', units(n)); await vi.advanceTimersByTimeAsync(200) }
    await vi.advanceTimersByTimeAsync(600)
    expect(t.writes).toEqual(['A:300'])
  })
})

describe('two drafts, From and To', () => {
  it('what draft A could not save never goes into draft B', async () => {
    const t = stage()
    t.answers.push('no')
    t.saver.change('A', units(30))
    expect(await t.saver.flush('A')).toBe(false)
    expect(await t.send('B')).toBe(true)
    expect(t.asked).toEqual([units(5)])
    expect(t.writes).toEqual(['A:30'])
  })

  it('a draft that is opened again tries once more, then the numbers of the server count', async () => {
    const t = stage()
    t.answers.push('no', 'no')
    t.saver.change('A', units(30))
    await t.saver.flush('A')
    await t.saver.settle('A')
    expect(await t.send('A')).toBe(true)
    expect(t.asked).toEqual([units(50)])
  })

  it('another From: not before the typed numbers are saved; a refused one is not tried again by Send', async () => {
    const t = stage()
    t.answers.push('no')
    t.saver.change('A', units(30))
    expect(await t.saver.move('A', { from: 'OTHER' })).toBe(false)
    expect(t.writes).toEqual(['A:30'])
    t.answers.push('yes', 'no')
    expect(await t.saver.move('A', { from: 'OTHER' })).toBe(false)
    expect(t.last()).toEqual(['A', expect.objectContaining({ state: 'error', waits: false })])
    expect(await t.send('A')).toBe(true)
    expect(t.writes).toEqual(['A:30', 'A:30', 'A:OTHER'])
  })
})
