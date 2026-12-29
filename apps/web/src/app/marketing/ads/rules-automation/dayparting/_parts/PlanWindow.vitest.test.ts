/**
 * "Take back" in the window of an hourly plan. A bid that was set in one of its hours goes back, and only the normal bid does: the page says what the hour does
 * until the plan looks again. Drawn in a page of elements in memory; every request is caught here. Made-up names and numbers.
 */
import { act, createElement } from 'react'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { smallPage } from '@/lib/testing/small-dom'
import { emptyWeek } from '../_model/week'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push() {}, replace() {} }), usePathname: () => '/', useSearchParams: () => new URLSearchParams(), useParams: () => ({}) }))
let page: ReturnType<typeof smallPage>, root: { render: (x: unknown) => void; unmount: () => void } | null = null, undo: { status: number; body: object } = { status: 200, body: {} }, pressed: string[] = []
const line = { id: 'c1', at: '2027-01-04T10:05:00.000Z', campaign: { id: 'k1', name: 'Test lamps' }, entity: { type: 'AD_TARGET', name: 'red lamp' }, field: 'bid', oldValue: '42', newValue: '45', reason: 'set by hand', delivery: { state: 'APPLIED', lastError: null }, undoable: true, undoActionLogId: 'log-1' }
const plan = { id: 'p1', name: 'Test evenings', on: true, size: 1, markets: ['IT'], timezone: 'Europe/Rome', stored: { campaignIds: ['k1'] }, levels: [], rest: '', next: null, now: { day: 0, hour: 11 }, week: emptyWeek(), special: [] }
beforeAll(async () => {
  const keep = { Event: globalThis.Event, CustomEvent: globalThis.CustomEvent }; page = smallPage('http://localhost/'); Object.assign(globalThis, keep, { IS_REACT_ACT_ENVIRONMENT: true })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal('fetch', async (u: string, i?: RequestInit) => {
    const path = String(u).replace(/^.*\/api\/advertising\//, ''), say = (body: object, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (path.startsWith('changes?')) return say({ items: [line] })
    if (path.endsWith('/undo-preview')) return say({ eligible: true, groupedWith: 1 })
    if (path.endsWith('/undo')) { pressed.push(`${i?.method} ${path}`); return say(undo.body, undo.status) }
    return say(path.endsWith('/events') ? { items: [] } : {})
  })
  await import('react-dom/client'); await import('./PlanWindow')
}, 120_000)
beforeEach(() => { pressed = [] })
afterAll(async () => { await act(async () => root?.unmount()); vi.unstubAllGlobals(); vi.restoreAllMocks() })
const settle = () => act(async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 8)) }), words = () => page.document.body.textContent
const press = async (label: string) => {
  const b = page.document.querySelectorAll('button').find((x) => x.textContent.trim() === label); expect(b, label).toBeTruthy()
  await act(async () => { b!.dispatchEvent({ type: 'click', bubbles: true, cancelable: true, button: 0, preventDefault() {}, stopPropagation() {} } as never) }); await settle()
}
/** Opens "What it did", takes the one line back and says yes. What stands on the page then? */
const takeBack = async (status: number, body: object): Promise<string> => {
  const { createRoot } = await import('react-dom/client'), { PlanWindow } = await import('./PlanWindow'), nothing = () => {}
  undo = { status, body }; if (root) await act(async () => root!.unmount()); page.document.body.replaceChildren(); root = createRoot(page.document.body.appendChild(page.document.createElement('div')) as never) as never
  await act(async () => root!.render(createElement(PlanWindow, { plan, board: {}, rows: [], campaigns: [], writes: null, tab: 'did', onTab: nothing, nav: { ids: ['p1'], onGo: nothing }, may: true, onClose: nothing, onChanged: nothing, onCopy: nothing, onEdit: nothing } as never))); await settle()
  await press('Take back'); expect(words()).toContain('Take this change back?'); await press('Yes, take it back'); expect(pressed).toEqual(['POST changes/log-1/undo']); return words()
}

it('a bid of an hour: the normal bid is back, and the page says what the hour does until the plan looks again', async () => {
  const said = await takeBack(200, { ok: true, reversed: 1, normalBack: { plan: 1, schedule: 0, stop: 0, normalBidCents: 35, currency: 'EUR' } })
  expect(said).toContain('1 change is taken back. Your normal bid is €0.35 again. This hour’s own bid stays until the plan looks again, at most 15 minutes.'); expect(said).not.toContain('It lasts until')
}, 60_000)
it('without the right to see money: the same without the number', async () => {
  const said = await takeBack(200, { ok: true, reversed: 1, normalBack: { plan: 1, schedule: 0, stop: 0 } }); expect(said).toContain('Your normal bid is the old one again. This hour’s own bid stays until the plan looks again'); expect(said).not.toContain('0.35')
}, 60_000)
it('the old value itself went out: it lasts until the next level, as before', async () => { expect(await takeBack(200, { ok: true, reversed: 1 })).toContain('1 change is taken back. It lasts until the next level starts.') }, 60_000)
it('somebody set a newer one: it stays, and the page says so', async () => {
  const said = await takeBack(409, { ok: false, reversed: 0, reason: 'Changed since: now normal bid €0.50, set by Lee. Undo would overwrite that newer change, so nothing was put back.' }); expect(said).toContain('Not taken back'); expect(said).toContain('Lee changed it meanwhile'); expect(said).not.toContain('is taken back.')
}, 60_000)
