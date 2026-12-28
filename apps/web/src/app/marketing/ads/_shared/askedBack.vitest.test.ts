/** "Take back" to a value that is past a limit of the person now: one question for a press, with the count, and the yes brings exactly the old value. Made-up names and numbers. */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { act, createElement } from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { smallPage } from '@/lib/testing/small-dom'
import { askedBack, askedBacks, wasBefore, type BackAnswer, type BackYes } from './askedBack'
import { askSendAnyway, setSendAnywayAsker, type SendAnywayAsk } from './sendAnyway'

const over = (was: number, top: number, changes = 1, currency: string | null = 'EUR'): BackAnswer => ({ status: 409, body: { reversed: 0, reason: 'x', needsConfirmation: { limits: [{ limit: 'entity_bounds', reason: `bid ${was}¢ exceeds the ${top}¢ ceiling (Campaign.maxBidCents on c${was})` }], changes, currency } } }), done: BackAnswer = { status: 200, body: { reversed: 1 } }
/** A server that asks about some, and a person with this answer. */
const press = async (keys: string[], asks: Record<string, BackAnswer>, answer: boolean, inTurn = false) => {
  const sent: Array<[string, BackYes]> = [], seen: SendAnywayAsk[] = [], steps: number[] = []; setSendAnywayAsker(async (a) => { seen.push(a); return answer })
  const out = await askedBacks(keys, async (k, yes) => { sent.push([k, yes]); return asks[k] && !yes.confirmOwnLimits ? asks[k]! : done }, { inTurn, step: () => steps.push(1) }); return { out, sent, seen, steps: steps.length }
}
afterEach(() => { setSendAnywayAsker(null); vi.unstubAllGlobals() })

describe('the question', () => {
  it('🔴 one value in one sentence; many with their count; a money that is not the same for all has no sign', () => {
    const l = (r: BackAnswer) => (r.body as { needsConfirmation: { limits: Array<{ limit: string; reason: string }> } }).needsConfirmation.limits
    expect(wasBefore(l(over(142, 70)), 1, 'EUR')).toEqual({ says: 'It was €1.42 before, over your highest bid, €0.70.', lines: [] })
    expect(wasBefore([...l(over(142, 70)), ...l(over(150, 70))], 2, 'EUR')).toEqual({ says: '2 values of before go past limits you set yourself:', lines: ['€1.42 is over your highest bid, €0.70', '€1.50 is over your highest bid, €0.70'] })
    expect(wasBefore(l(over(142, 70)), 3, null)).toEqual({ says: '3 values of before go past limits you set yourself:', lines: ['1.42 is over your highest bid, 0.70'] })
  })
  it('🔴 who may not see money reads which limit it is, says yes, and it goes', async () => {
    const blind: BackAnswer = { status: 409, body: { reversed: 0, reason: 'This goes past your bid or budget limit. It is your own limit, so you can send it anyway.', needsConfirmation: { limits: [{ limit: 'entity_bounds', reason: 'It is past your bid or budget limit' }], changes: 1, currency: 'EUR' } } }
    expect(wasBefore([{ limit: 'entity_bounds', reason: 'It is past your bid or budget limit' }], 1, 'EUR')).toEqual({ says: 'The value of before goes past a limit you set yourself:', lines: ['It is past your bid or budget limit'] })
    const { sent, seen, out } = await press(['a'], { a: blind }, true); expect(seen).toMatchObject([{ changes: 1, limits: [{ reason: 'It is past your bid or budget limit' }] }]); expect(sent).toEqual([['a', {}], ['a', { confirmOwnLimits: true }]]); expect(out.get('a')!.status).toBe(200)
  })
  it('🔴 many in one press: one question, what went already is named, and only what waited is sent again with the yes', async () => {
    for (const inTurn of [false, true]) {
      const { out, sent, seen, steps } = await press(['a', 'b', 'c'], { a: over(142, 70), c: over(150, 70, 2) }, true, inTurn)
      expect(seen.map((s) => [s.changes, s.limits.length, s.back, s.gone?.[0]?.n])).toEqual([[3, 2, { currency: 'EUR' }, 1]]); expect(sent).toEqual([['a', {}], ['b', {}], ['c', {}], ['a', { confirmOwnLimits: true }], ['c', { confirmOwnLimits: true }]]); expect([...out.values()].every((a) => a.status === 200)).toBe(true); expect(steps).toBe(inTurn ? 3 : 0)
    }
  })
  it('🔴 a no sends nothing more, and the line keeps the reason; without a page to ask it is a no', async () => {
    const { out, sent } = await press(['a', 'b'], { a: over(142, 70) }, false); expect(sent).toHaveLength(2); expect([out.get('a')!.status, out.get('b')!.status]).toEqual([409, 200])
    setSendAnywayAsker(null); const send = vi.fn(async () => over(142, 70)); expect((await askedBack(send)).status).toBe(409); expect(send).toHaveBeenCalledTimes(1)
  })
  it('nothing is past a limit, or it is refused for another reason: nobody is asked', async () => { const { seen, sent } = await press(['a', 'b'], { a: { status: 409, body: { reversed: 0, reason: 'Changed since: now bid €0.60' } } }, true); expect([seen.length, sent.length]).toEqual([0, 2]) })
  it('🔴 two questions at the same time: the second one waits for the answer of the first, and none is lost', async () => {
    const open: Array<(yes: boolean) => void> = [], seen: SendAnywayAsk[] = []; setSendAnywayAsker((a) => { seen.push(a); return new Promise((r) => open.push(r)) })
    const first = askedBack(async (yes) => (yes.confirmOwnLimits ? done : over(142, 70))), second = askSendAnyway([{ limit: 'bid', reason: 'bid 90¢ exceeds the 70¢ ceiling' }]); await new Promise((r) => setTimeout(r, 90)); expect(seen).toHaveLength(1)
    open[0]!(true); expect((await first).status).toBe(200); await new Promise((r) => setTimeout(r, 20)); expect(seen).toHaveLength(2); open[1]!(true); expect(await second).toBe(true)
  })
})

describe('🔴 as it is drawn', () => {
  let page: ReturnType<typeof smallPage>, root: { render: (x: unknown) => void; unmount: () => void }
  beforeAll(() => { const keep = { Event: globalThis.Event, CustomEvent: globalThis.CustomEvent }; page = smallPage('http://localhost/'); Object.assign(globalThis, keep, { IS_REACT_ACT_ENVIRONMENT: true }); vi.spyOn(console, 'error').mockImplementation(() => {}) })
  afterAll(async () => { await act(async () => root?.unmount()); vi.restoreAllMocks() })
  const settle = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 8)) }), button = (label: string) => page.document.querySelectorAll('button').find((x) => x.textContent.trim() === label)!
  const press_ = async (label: string) => { const b = button(label); if (b.getAttribute('aria-disabled') === 'true') return false; await act(async () => { b.dispatchEvent({ type: 'click', bubbles: true, cancelable: true, button: 0, preventDefault() {}, stopPropagation() {} } as never) }); await settle(); return true }
  it('the yes is open only with the tick', async () => {
    const { createRoot } = await import('react-dom/client'), { SendAnywayHost } = await import('./SendAnywayHost'); root = createRoot(page.document.body.appendChild(page.document.createElement('div')) as never) as never; await act(async () => root.render(createElement(SendAnywayHost)))
    const sent: BackYes[] = [], p = askedBack(async (yes) => { sent.push(yes); return yes.confirmOwnLimits ? done : over(142, 70) }); await settle()
    const says = page.document.body.textContent; expect(says).toContain('Put it back all the same?'); expect(says).toContain('It was €1.42 before, over your highest bid, €0.70.'); expect(says).toContain('Yes, exactly this value, over my own limit')
    expect(await press_('Put it back')).toBe(false); expect(sent).toHaveLength(1)
    const box = page.document.querySelectorAll('input')[0]!; await act(async () => { (box as unknown as { checked: boolean }).checked = true; box.dispatchEvent({ type: 'click', bubbles: true, cancelable: true, button: 0, preventDefault() {}, stopPropagation() {} } as never) }); await settle()
    expect(await press_('Put it back')).toBe(true); expect((await p).status).toBe(200); expect(sent).toEqual([{}, { confirmOwnLimits: true }]); expect(page.document.body.textContent).not.toContain('Put it back all the same?')
  })
})

it('🔴 every way back of the ads pages goes through the question', () => {
  const root = fileURLToPath(new URL('..', import.meta.url)), files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !e.name.includes('.test.') ? [join(dir, e.name)] : []))
  const back = /(?:changes\/\$\{[^`]*\}\/undo`|keyword-actions\/undo`|actions\/\$\{[^`]*\}\/rollback`|bulk\/import\/\$\{[^`]*\}\/rollback`)/
  const found = files(root).map((f) => ({ f: relative(root, f), text: readFileSync(f, 'utf8') })).filter(({ text }) => back.test(text.replace(/\/api\/claude\/changes\/[^`]*`/g, '')))
  expect(found.length).toBeGreaterThan(9); expect(found.filter(({ text }) => !/askedBacks?[<(]/.test(text)).map((x) => x.f)).toEqual([])
})
