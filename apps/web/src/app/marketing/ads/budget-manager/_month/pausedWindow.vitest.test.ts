/**
 * "Paused at the month limit": what each button says, the one question before a campaign stays off, and what the window says after a press. Drawn in a page of
 * elements in memory; every name is made up.
 */
import { act, createElement, Fragment, type ReactNode } from 'react'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { smallPage, type SmallElement } from '@/lib/testing/small-dom'
import type { AdsMonthBrands, AdsMonthPaused, AdsMonthPlan, AdsMonthRow } from '@nexus/shared/ads-month'

const sent = vi.hoisted(() => ({ asked: [] as Array<[string, unknown]>, refused: null as string | null, gone: false }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push() {} }), usePathname: () => '/', useSearchParams: () => new URLSearchParams(), useParams: () => ({}) }))
vi.mock('../../rules-automation/dayparting/_data/api', async (original) => ({ ...(await original<object>()), call: async (_m: string, path: string, body: { campaignIds: string[] }) => { sent.asked.push([path, body.campaignIds]); return { ok: true, body: { items: (sent.gone ? [] : body.campaignIds).map((id) => ({ campaignId: id, name: NAMES[id], ok: !sent.refused, why: sent.refused })) } } } }))
// The window of the design system draws into the page itself; here its parts stand one after the other.
vi.mock('@/design-system/components', async (original) => ({ ...(await original<object>()), Modal: (p: { title?: ReactNode; subtitle?: ReactNode; footer?: ReactNode; children?: ReactNode }) => createElement('section', null, createElement('h2', null, p.title), createElement('p', null, p.subtitle), createElement(Fragment, null, p.children), createElement('footer', null, p.footer)) }))
const NAMES: Record<string, string> = { a: 'Lamp | Brand', b: 'Tent | Video', w: 'Rope | Views', l: 'Boot | Brand', k: 'Hat | Brand' }

let page: ReturnType<typeof smallPage>, root: { render: (x: unknown) => void; unmount: () => void }, Window: typeof import('./PausedWindow').PausedWindow, changed = 0
beforeAll(async () => {
  const keep = { Event: globalThis.Event, CustomEvent: globalThis.CustomEvent }; page = smallPage('http://localhost/'); Object.assign(globalThis, keep, { IS_REACT_ACT_ENVIRONMENT: true })
  ;({ PausedWindow: Window } = await import('./PausedWindow')); const { createRoot } = await import('react-dom/client')
  root = createRoot(page.document.body.appendChild(page.document.createElement('div')) as never) as never
}, 120_000)
afterAll(async () => { await act(async () => root.unmount()); vi.restoreAllMocks() })
beforeEach(() => { sent.asked.length = 0; sent.refused = null; sent.gone = false; changed = 0 })

const plan: AdsMonthPlan = { id: 'p', budgetCents: 100_000, pace: false, stop: true, calendar: [] }
const row = (brands: Partial<AdsMonthBrands>): AdsMonthRow => ({ id: 'amazon-IT', place: 'amazon-IT', channel: 'AMAZON', market: 'IT', name: 'Italy', currency: 'EUR', tag: null, standing: false, plan, next: null, last: { spendCents: null, budgetCents: null }, settingsLimitCents: null, spendCents: 104_000, dailySpendCents: [], campaigns: 4, withBudget: 4, withLimit: 0, closed: 0, noWrite: null, stopped: null, goesOn: null, brands: { on: true, campaigns: 0, paused: null, ...brands } })
const one = (id: string, x: Partial<AdsMonthPaused['campaigns'][number]> = {}) => ({ id, name: NAMES[id]!, since: '2031-12-27T10:00:00.000Z', arrived: true, coming: false, late: false, ...x }), paused = (...campaigns: AdsMonthPaused['campaigns']): AdsMonthPaused => ({ since: '2031-12-27T10:00:00.000Z', backOn: '2032-01-01', campaigns })
const draw = async (brands: Partial<AdsMonthBrands>) => { await act(async () => root.render(null)); await act(async () => root.render(createElement(Window, { rows: [row(brands)], held: null, waits: false, onChanged: () => { changed++ }, onClose: () => {} }))) }
/** The month was read again: the same window, with what is true now. */
const again = async (brands: Partial<AdsMonthBrands>) => { await act(async () => root.render(createElement(Window, { rows: [row(brands)], held: null, waits: false, onChanged: () => { changed++ }, onClose: () => {} }))) }
const words = (e: SmallElement) => (e.textContent ?? '').replace(/\s+/g, ' ').trim(), said = () => words(page.document.body), buttons = () => page.document.querySelectorAll('button').map(words), press = async (name: string) => { const b = page.document.querySelectorAll('button').find((x) => words(x) === name); if (!b) throw new Error(`no button “${name}” in ${buttons().join(' | ')}`); await act(async () => { b.click() }) }

it('🔴 the button of a paused campaign says until when Nexus would have held it off; one that waits for a person keeps its two answers', async () => {
  await draw({ paused: paused(one('a'), one('w', { asks: true }), one('l', { late: true, coming: true })) })
  expect(buttons()).toEqual(['Switch it on', 'Leave it off', 'Bring back', 'Keep it off after 1 January too', 'Ask again', 'Keep it off', 'Close'])
})
it('🔴 it asks once before, and says where it can be switched on again; “Cancel” sends nothing', async () => {
  await draw({ paused: paused(one('a')) }); await press('Keep it off after 1 January too')
  expect(sent.asked).toEqual([]); expect(said()).toContain('Keep “Lamp | Brand” off after 1 January too?'); expect(said()).toContain('Nexus does not switch it on again. You can do that only at Amazon.')
  await press('Cancel'); expect([sent.asked, changed, said().includes('only at Amazon')]).toEqual([[], 0, false])
  await press('Keep it off after 1 January too'); await press('Keep it off'); expect([sent.asked, changed]).toEqual([[['money-pages/month/keep-off', ['a']]], 1])
  expect(said()).toContain('“Lamp | Brand” stays off'); expect(said()).toContain('Nexus does not switch it on again. You can do that only at Amazon.')
})
it('🔴 for one that waits for a person the button is the answer itself: no second question', async () => {
  await draw({ paused: paused(one('w', { asks: true })) }); await press('Leave it off'); expect(sent.asked).toEqual([['money-pages/month/keep-off', ['w']]]); expect(said()).toContain('“Rope | Views” stays off')
})
it('🔴 after “Bring back” the green line names the campaigns too', async () => {
  await draw({ paused: paused(one('a'), one('b')) }); await press('Bring back'); expect(said()).toContain('“Lamp | Brand” comes back now')
  await press('Bring all 2 back'); expect(said()).toContain('“Lamp | Brand” and “Tent | Video” come back now'); expect(said()).toContain('They stay on for the rest of the month, also over the limit.')
})
it('when Amazon does not take it, the line says which one and why, as before', async () => {
  sent.refused = 'Amazon has not switched it off yet: try again in a minute'; await draw({ paused: paused(one('w', { asks: true })) }); await press('Leave it off'); expect(said()).toContain('Rope | Views: Amazon has not switched it off yet: try again in a minute'); expect(said()).not.toContain('” stays off')
})
it('🔴 Nexus let go of the campaign while the window was open: no green line, but what is true now', async () => {
  sent.gone = true; const a = one('a'), b = one('b'), never = /0 campaigns|” stays off|back now|does not switch it on again/
  for (const [press_, on] of [[async () => { await press('Keep it off after 1 January too'); await press('Keep it off') }, 'Nothing was changed. To keep it off, switch it off there.'], [() => press('Bring back'), 'Nothing was changed.']] as const) {
    // Until the month is read again nobody here knows more.
    await draw({ paused: paused(a) }); await press_(); expect(said()).toContain('Nothing was changedNexus does not hold it off any more.'); expect(said()).not.toMatch(never)
    await again({}); expect(said()).toContain(`“Lamp | Brand” is on again at Amazon${on}`); expect(said()).not.toMatch(never)
    // Somebody else was faster with the same press: it is off, and stays off.
    await again({ keptOff: [{ id: 'a', name: NAMES.a!, since: '2031-12-27T10:00:00.000Z' }] }); expect(said()).toContain('“Lamp | Brand” is off alreadyNothing was changed: somebody chose to keep it off.'); expect(said()).not.toMatch(/on again at Amazon/)
  }
  await draw({ paused: paused(a, b) }); await press('Bring all 2 back'); await again({}); expect(said()).toContain('Nothing was changedNexus does not hold them off any more.'); expect(said()).not.toMatch(never)
})
it('🔴 what somebody keeps off stands in the list, with where to switch it on, and with no button', async () => {
  const keptOff = [{ id: 'k', name: NAMES.k!, since: '2031-12-26T10:00:00.000Z' }]
  await draw({ paused: paused(one('a')), keptOff }); expect(said()).toMatch(/Lamp \| Brand.*Hat \| Brand.*Stays off.*Switch it on at Amazon/); expect(buttons()).toEqual(['Bring back', 'Keep it off after 1 January too', 'Close'])
  await draw({ keptOff }); expect(said()).toContain('Nexus holds no campaign off now.'); expect(said()).toContain('Hat | Brand'); expect(buttons()).toEqual(['Close'])
})
