import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BasketRead } from '../api'
import type { TaskOutcome } from '../../tasks/shared/task-api'
import { answerLost, asTheLostOne, ASK_AGAIN_MS, ASK_UNTIL_MS, askUntilAnswered, nobodySignsNow } from './lost-sign'
import type { SignHeld } from './model'

/** "Passed and release" whose answer was lost: the office is asked what became of it, under the same id. Made-up data. */

type Answer = TaskOutcome<string>
const lost = (kind: 'offline' | 'unavailable' = 'offline'): Answer => ({ ok: false, problem: { kind } })
const refused: Answer = { ok: false, problem: { kind: 'refused', code: 'RELEASED', message: 'made-up', fix: null } }
const held = (id: string, over: Partial<SignHeld['body']> = {}, act: SignHeld['act'] = 'pass'): SignHeld => ({ act, body: { clientEventId: id, workOrderOperationId: 'op-5', override: { reason: 'It goes on later.', codes: ['LABELS'] }, ...over }, stage: 'sending', busy: true, pinProblem: null })
const check = (over: object): BasketRead['check'] => ({ way: { way: 'TILES' }, rights: { mayPass: true }, standing: null, ...over }) as unknown as BasketRead['check']

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/** What is asked, and when. */
const asked = async (answers: (Answer | 'hangs')[], still: () => boolean = () => true) => {
  const from = Date.now()
  const at: number[] = []
  const said = askUntilAnswered<string>(async () => {
    at.push(Date.now() - from)
    const answer = answers.shift() ?? lost()
    if (answer !== 'hangs') return answer
    await new Promise((resolve) => setTimeout(resolve, 20_000))
    return lost('unavailable')
  }, still)
  await vi.advanceTimersByTimeAsync(120_000)
  return { at, answer: await said }
}

describe('the answer of a signature is lost', () => {
  it('it is asked again after short pauses, until somebody answers; an answer, also a no or "your PIN", is an answer', async () => {
    const [first, second, third] = ASK_AGAIN_MS
    expect(await asked([lost(), lost('unavailable'), { ok: true, value: 'released' }])).toEqual({ at: [0, first, first + second], answer: { ok: true, value: 'released' } })
    expect((await asked([refused])).at).toEqual([0])
    expect((await asked([{ ok: false, problem: { kind: 'stepUp' } }])).at).toEqual([0])
    const never = await asked([])
    expect([never.at, answerLost(never.answer)]).toEqual([[0, first, first + second, first + second + third], true])
  })

  it('a server that hangs holds the press no longer than half a minute and its last try; who left the page asks no more', async () => {
    const { at } = await asked(['hangs', 'hangs', 'hangs', 'hangs'])
    expect(at).toHaveLength(2)
    expect(at.at(-1)!).toBeLessThan(ASK_UNTIL_MS)
    expect((await asked([], () => false)).at).toEqual([0])
  })

  it('the same press later is the same id; another basket, another act or another reason is a press of its own', () => {
    const before = { bundleId: 'b1', held: held('press-1', { notMakerStatement: true }) }
    expect(asTheLostOne(before, 'b1', held('press-2')).body).toEqual({ ...held('press-2').body, clientEventId: 'press-1' })
    for (const [bundleId, next] of [['b2', held('press-2')], ['b1', held('press-2', {}, 'release')], ['b1', held('press-2', { override: { reason: 'It is on it already.', codes: ['LABELS'] } })]] as const) expect(asTheLostOne(before, bundleId, next).body.clientEventId).toBe('press-2')
    expect(asTheLostOne(null, 'b1', held('press-2')).body.clientEventId).toBe('press-2')
  })

  it('the page reads that nobody signs the basket here any more: only then it is asked by itself, never while it still waits for a signature', () => {
    const before = { bundleId: 'b1', held: held('press-1') }
    expect(nobodySignsNow(before, 'b1', check({ way: null, rights: null }))).toBe(true)
    // It did not arrive: the person signs, not the page.
    expect(nobodySignsNow(before, 'b1', check({}))).toBe(false)
    // Checked, and its release still waits: the page says that itself.
    expect(nobodySignsNow(before, 'b1', check({ standing: { release: null } }))).toBe(false)
    expect(nobodySignsNow(before, 'b2', check({ way: null }))).toBe(false)
    expect(nobodySignsNow(null, 'b1', check({ way: null }))).toBe(false)
  })

  it('the basket\'s page does all three, and takes nobody away from the page they went on to', () => {
    const page = readFileSync(new URL('../page/BasketPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('await askUntilAnswered(() => passAndRelease(api, view.basket.id, held.body), () => onPage.current)')
    expect(page).toContain('lostSign.current = answer && answerLost(answer) ? { bundleId: view.basket.id, held } : null')
    expect(page).toContain('asTheLostOne(lostSign.current, view.basket.id, signOpened(')
    expect(page).toMatch(/!nobodySignsNow\(lost, view\.basket\.id, view\.check\)\) return\s+lostSign\.current = null\s+void sendSign\(lost\.held\)/)
    expect(page).toContain('return onPage.current ? goHome() : undefined')
  })
})
