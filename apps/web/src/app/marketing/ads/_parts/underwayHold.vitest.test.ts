/**
 * "Stop them" inside the question about own limits takes a moment. So long the question has no other answer: with "Send anyway" in that
 * moment a line that was just stopped was called "Sent", and one that goes past a limit went while the page said that it waits. Drawn in a
 * page of elements in memory; every request is caught here. Made-up names and numbers.
 */
import { act, createElement } from 'react'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { smallPage } from '@/lib/testing/small-dom'
import type { Outcome } from '../campaigns/_manager/send'
import type { Step } from '../campaigns/_manager/changes'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push() {} }), usePathname: () => '/', useSearchParams: () => new URLSearchParams(), useParams: () => ({}) }))
let page: ReturnType<typeof smallPage>, root: { render: (x: unknown) => void; unmount: () => void } | null = null, letStop = () => {}
let late = (_: string | undefined): boolean => false
const sent: string[] = [], until = () => new Date(Date.now() + 18_000).toISOString(), LIMIT = { limits: [{ limit: 'entity_bounds', reason: 'bid 150¢ exceeds the 100¢ ceiling (Campaign.maxBidCents on c)' }] }
beforeAll(async () => {
  const keep = { Event: globalThis.Event, CustomEvent: globalThis.CustomEvent }; page = smallPage('http://localhost/'); Object.assign(globalThis, keep, { IS_REACT_ACT_ENVIRONMENT: true })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal('fetch', async (u: string, i?: RequestInit) => {
    const path = String(u).replace(/^.*\/api\//, ''), b = JSON.parse(String(i?.body ?? '{}')) as { pressId?: string; confirmOwnLimits?: boolean; entries?: Array<{ adTargetId: string }>; requests?: Array<{ path: string; body: { confirmOwnLimits?: boolean } }> }, answer = (body: object) => new Response(JSON.stringify(body), { status: 200 })
    if (path.includes('mutations/stop')) { if (late(b.pressId)) return new Response(JSON.stringify({ ok: false, error: 'too_late' }), { status: 409 }); await new Promise<void>((r) => { letStop = r }); sent.push('stopped'); return answer({ ok: true }) }
    const over = !!b.confirmOwnLimits || !!b.requests?.some((r) => r.body.confirmOwnLimits); sent.push(over ? 'anyway' : 'first')
    if (b.entries) return answer({ ok: true, outcomes: b.entries.filter((e) => over || e.adTargetId !== 'high').map((e) => ({ ok: true, actionLogId: 'l', outboundQueueId: `q-${e.adTargetId}`, stopUntil: until() })), ...(over ? {} : { needsConfirmation: [{ adTargetId: 'high', ...LIMIT }] }), pressId: b.pressId, stopUntil: until() })
    const one = (p: string) => (/high/.test(p) && !over ? { status: 409, body: { needsConfirmation: LIMIT } } : { status: 200, body: { ok: true, outboundQueueId: `q-${p}`, ...(p.includes('ebay') ? {} : { stopUntil: until() }) } })
    return answer(b.requests ? { answers: b.requests.map((r) => one(r.path)), pressId: b.pressId, stopUntil: until() } : { ...one(path).body, ...(path.includes('ebay') ? {} : { pressId: b.pressId, stopUntil: until() }) })
  })
  // The pages are read here, once: on a busy machine that alone took longer than the first test may.
  await import('react-dom/client'); await import('../_shared/SendAnywayHost'); await import('../rules-automation/bid/bids/bidsApi'); await import('../campaigns/_manager/windows/flow')
}, 120_000)
afterAll(async () => { await act(async () => root?.unmount()); vi.unstubAllGlobals(); vi.restoreAllMocks() })
const settle = () => act(async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 8)) }), words = () => page.document.body.textContent
const draw = async (el: unknown) => { const { createRoot } = await import('react-dom/client'); if (root) await act(async () => root!.unmount()); page.document.body.replaceChildren(); root = createRoot(page.document.body.appendChild(page.document.createElement('div')) as never) as never; await act(async () => root!.render(el)); await settle() }
/** Presses the button of these words; false when it is closed or not there. */
const press = async (label: string): Promise<boolean> => {
  const b = page.document.querySelectorAll('button').find((x) => (x.getAttribute('aria-label') ?? x.textContent).trim().startsWith(label)); if (!b || b.getAttribute('disabled') !== null || b.getAttribute('aria-disabled') === 'true') return false
  await act(async () => { b.dispatchEvent({ type: 'click', bubbles: true, cancelable: true, button: 0, preventDefault() {}, stopPropagation() {} } as never) }); await settle(); return true
}
beforeEach(() => { sent.length = 0; late = () => false })

it('🔴 Bids: while it stops, "Send anyway", "Cancel" and closing wait; after it, what was stopped is called stopped', async () => {
  const { SendAnywayHost } = await import('../_shared/SendAnywayHost'), { sendBids } = await import('../rules-automation/bid/bids/bidsApi'), { HELD } = await import('./stopTime')
  await draw(createElement(SendAnywayHost)); const p = sendBids([{ targetId: 'low', bidCents: 55 }, { targetId: 'high', bidCents: 150 }], 'test', HELD); await settle()
  expect(await press('Stop')).toBe(true); expect([await press('Send anyway'), await press('Cancel')]).toEqual([false, false]); await press('Close'); expect(words()).toContain('This goes past your own limits'); expect(sent).toEqual(['first'])
  await act(async () => letStop()); await settle(); expect(words()).toContain('1 other change was stopped'); expect(await press('Send anyway')).toBe(true); await settle()
  expect(sent).toEqual(['first', 'stopped', 'anyway']); expect((await p).map((x) => [x.targetId, x.ok, x.words])).toEqual([['low', false, 'Stopped. Nothing was sent'], ['high', true, 'Sent']])
})

const step = (id: string, channel: 'AMAZON' | 'EBAY') => ({ id, kind: 'bid', line: { key: id, id, name: id, channel, currency: 'EUR' }, now: '1', next: '2', to: 'shop', req: { method: 'PATCH', path: channel === 'EBAY' ? `/api/ebay-ads/keywords/${id}` : `/api/advertising/ad-targets/${id}`, body: channel === 'EBAY' ? {} : { stopWindow: 'person' } } }) as unknown as Step
async function manager(steps: Step[]) {
  const { useFlow, PastLimits } = await import('../campaigns/_manager/windows/flow'), last: { o: readonly Outcome[] } = { o: [] }
  const Page = () => { const f = useFlow(() => {}); last.o = f.outcomes; return createElement('div', null, createElement('button', { 'aria-label': 'begin', onClick: () => f.start(steps) }), createElement(PastLimits, { flow: f })) }
  await draw(createElement(Page)); await press('begin'); await settle(); return last
}
it('🔴 Ad Manager: the same, and the line past the limit is what the answer says it is', async () => {
  const last = await manager([step('low', 'AMAZON'), step('high', 'AMAZON')]); expect(await press('Stop')).toBe(true); expect([await press('Send anyway'), await press('Do not send')]).toEqual([false, false]); await press('Close'); expect(words()).toContain('This goes past your own limits')
  await act(async () => letStop()); await settle(); expect(await press('Send anyway')).toBe(true); await settle(); expect(last.o.map((o) => [o.step.id, o.state])).toEqual([['low', 'stopped'], ['high', 'on_its_way']])
})
it('🔴 Amazon and eBay in one press: Amazon is stopped, and what went at once is said beside it', async () => {
  const last = await manager([step('low', 'AMAZON'), step('high', 'AMAZON'), step('ebay-1', 'EBAY')]); expect(await press('Stop')).toBe(true); await act(async () => letStop()); await settle()
  expect(words()).toContain('1 other change was stopped. Nothing of it was sent. 1 went at once: take it back after this.'); expect(words()).not.toContain('Not stopped'); expect(Object.fromEntries(last.o.map((o) => [o.step.id, o.state]))).toEqual({ low: 'stopped', high: 'waits', 'ebay-1': 'on_its_way' })
})
it('🔴 one question for two presses, and one of them has left already: the other one is stopped, both are said, and each line says what became of it', async () => {
  const { SendAnywayHost } = await import('../_shared/SendAnywayHost'), { askSendAnyway } = await import('../_shared/sendAnyway'), at = Date.now() + 15_000, q = (id: string, pressId: string) => ({ queueId: `${pressId}:${id}`, pressId, stopAt: at }), stopped: string[] = []
  late = (p) => p === 'press-left-0001'; await draw(createElement(SendAnywayHost))
  const went = [q('a', 'press-left-0001'), q('b', 'press-left-0001'), q('c', 'press-waits-002')], p = askSendAnyway(LIMIT.limits, 1, { n: 3, queued: went, stopped: (was = () => true) => { stopped.push(...went.filter(was).map((x) => x.queueId)) } }); await settle()
  expect(await press('Stop')).toBe(true); await act(async () => letStop()); await settle()
  expect(stopped).toEqual(['press-waits-002:c']); expect(words()).toContain('1 other change was stopped. Nothing of it was sent. 2 had left already: take them back after this.'); await press('Cancel'); expect(await p).toBe(false)
})
