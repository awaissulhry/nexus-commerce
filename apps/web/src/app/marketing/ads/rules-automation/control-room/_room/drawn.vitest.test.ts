/** The Control room as it is drawn: the card on top, the jobs with their helpers, the window of one, and Claude. No browser. */
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { AdsRoom, AdsRoomHelper, AdsRoomStep } from '@nexus/shared/ads-room'

vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), usePathname: () => '/w/business_a/marketing/ads/rules-automation/control-room', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: () => {}, replace: () => {} }) }))
vi.mock('next/link', () => ({ default: ({ href, children, prefetch: _p, ...rest }: { href: string; children?: unknown; prefetch?: boolean }) => createElement('a', { href, ...rest }, children as never) }))
vi.mock('@/design-system/components', async (original) => ({ ...(await original<typeof import('@/design-system/components')>()), Modal: (p: { title?: unknown; subtitle?: unknown; children?: unknown; footer?: unknown }) => createElement('section', null, p.title as never, p.subtitle as never, p.children as never, p.footer as never) }))
const { HeldByLimit } = await import('../../../_parts/HeldByLimit'), { Helpers } = await import('./Helpers'), { Dials, DialWindow } = await import('./Dials'), { headOf, NONE, claudeLines } = await import('./model')

const h = (id: string, o: Partial<AdsRoomHelper> = {}): AdsRoomHelper => ({
  id, job: 'bids', kind: 'rule', channel: 'amazon', name: `Helper ${id}`, key: null, step: 'ASK', steps: ['OFF', 'WATCH', 'ASK'], switchedAt: 'rule', closed: { why: 'proof', daysLeft: 5 }, atMost: null, onlyTells: false, canAsk: true, reach: { n: 2, of: 9 }, market: 'IT', perDay: 10,
  lastAt: '2026-05-10T06:00:00Z', week: 3, waits: 2, trouble: null, ready: false, madeBy: 'person', order: 100, href: '/marketing/ads/x', rule: null, ...o,
})
const dial = { step: 'AUTO' as const, stopped: false, why: null, by: null, since: null, bySelf: false }
const helpers = [h('rule:a'), h('plan:w', { job: 'hours', kind: 'plan', switchedAt: 'own', steps: [], step: 'AUTO', closed: null, canAsk: false }), h('engine:anomaly-guard', { job: 'guards', kind: 'nexus', key: 'anomaly-guard', switchedAt: 'fixed', steps: [], step: 'AUTO', reach: null, closed: null, waits: 0 }), h('seen:automation:odd', { job: 'guards', kind: 'seen', switchedAt: 'own', steps: [], step: 'AUTO', reach: null, week: 1, waits: 0 })]
const room: AdsRoom = { at: '2026-05-10T12:00:00Z', amazon: { ...dial, test: false, serverStop: false }, ebay: dial, campaigns: 9, helpers, jobs: [{ job: 'bids', days: [0, 1, 0, 0, 2, 0, 0] }], noWords: false, unread: [] }
const no = () => undefined
const list = (o: Partial<ComponentProps<typeof Helpers>> = {}) => renderToStaticMarkup(createElement(Helpers, { room, list: helpers, claude: [], claudeHeld: false, claudeUnread: null, show: null, onShow: no, chosen: { ...NONE, q: 'e' }, onChosen: no, draft: {}, onStep: no, onMany: no, onArchive: no, held: null, onOpen: no, onClaude: no, onNew: no, ...o }))

describe('the list', () => {
  it('has each helper under its job, its reach, its questions, and why a step is closed', () => {
    const html = list(); for (const t of ['Helper rule:a', '2 of 9 campaigns', 'at most 10 a day', 'Auto opens in 5 days', '2 wait', 'Hourly bids', 'Emergency brake', 'Always on', 'It has no switch', 'Switch it there']) expect(html, t).toContain(t)
    expect(html).toContain('/marketing/ads/suggestions?rule=a')
  })
  it('a closed step is there and cannot be pressed; without the right nothing can', () => { expect(list().match(/<button[^>]*disabled=""[^>]*>[^]*?Auto<\/button>/)?.[0]).toBeTruthy(); expect(list({ held: 'No right' })).toMatch(/aria-label="Step of Helper rule:a"[^>]*/) })
  it('a stop says so beside each helper, and the guard goes on', () => { const html = list({ room: { ...room, amazon: { ...room.amazon!, stopped: true } } }); expect(html).toContain('Now stopped'); expect(html).toContain('Always on') })
  it('nothing fits: it says how many there are, not that there are none', () => expect(list({ chosen: { ...NONE, q: 'zzz' } })).toMatch(/No helper fits[^]*see all 4/))
  it('what is picked and not saved is said in the row', () => expect(list({ draft: { 'rule:a': 'WATCH' } })).toContain('Not saved'))
  it('Claude has four lines, and one that could not be read is no "nothing"', () => { const tools = [{ name: 'set-target-bid', level: 'ask', title: 'x' }] as never; expect(list({ claude: claudeLines({ tools }), chosen: { ...NONE, q: 'claude' } })).toContain('1 asks you'); expect(list({ claudeUnread: 'no' })).toContain('What Claude may do could not be read') })
})
describe('the card on top', () => {
  const card = (r: AdsRoom | null, held: string | null = null) => renderToStaticMarkup(createElement(Dials, { head: headOf(r, { alone: 1, ask: 1, today: 2 }, null), room: r, claude: null, claudeUnread: true, held, heldClaude: null, onDial: no, onClaude: no, onStop: no, onStart: no }))
  it('says that it is on, and offers one stop', () => { const html = card(room); expect(html).toContain('Nexus is on'); expect(html).toContain('2 changes today'); expect(html).toContain('Stop everything'); expect(html).not.toContain('Start again') })
  it('one shop stopped: both buttons; both stopped: only Start', () => { const stop = { ...dial, stopped: true }; expect(card({ ...room, ebay: stop })).toMatch(/Start again[^]*Stop everything/); expect(card({ ...room, ebay: stop, amazon: { ...room.amazon!, stopped: true } })).not.toContain('Stop everything') })
  it('🔴 one market of eBay at its month limit: eBay is not called stopped, the market is named, and the way to raise it stands there', () => {
    const markets = [{ market: 'IT', since: '2031-12-28T10:00:00.000Z' }], html = card({ ...room, ebay: { ...dial, markets } }); expect(html).toContain('Italy stopped'); expect(html).not.toMatch(/eBay is stopped|Start again/)
    const says = renderToStaticMarkup(createElement(HeldByLimit, { markets })); expect(says).toContain('eBay Italy is stopped by its month limit'); expect(says).toMatch(/href="[^"]*\/marketing\/ads\/ebay\/automation\?raise=first"[^>]*>Raise the limit…/); expect(says).toMatch(/It starts again by itself on 1 \w+, or when you raise the limit\./)
    expect(renderToStaticMarkup(createElement(HeldByLimit, { markets: undefined }))).toBe('')
    const both = renderToStaticMarkup(createElement(HeldByLimit, { markets, allStopped: true })); expect(both).toContain('eBay is stopped by a person too'); expect(both).not.toMatch(/starts again by itself|goes on too/)
  })
  it('the emergency switch of the server: it says who holds it, and Start is held with the reason', () => { const html = card({ ...room, amazon: { ...room.amazon!, stopped: true, serverStop: true }, ebay: { ...dial, stopped: true } }); expect(html).toContain('Everything is stopped for all of Nexus'); expect(html).not.toMatch(/NEXUS_/); expect(html).toMatch(/<button[^>]*(?:disabled=""|aria-disabled="true")[^>]*>(?:(?!<\/button>)[^])*Start again/) })
  it('another step for a shop is asked first: up needs the tick, down does not, and a stop stays a stop', () => {
    const ask = (from: AdsRoomStep, to: AdsRoomStep, o: object = {}) => renderToStaticMarkup(createElement(DialWindow, { shop: 'amazon', dial: { ...dial, step: from, ...o } as never, to, held: null, onClose: no, onDone: no })), shut = /<button[^>]*(?:disabled=""|aria-disabled="true")[^>]*>(?:(?!<\/button>)[^])*Put Amazon on/
    const up = ask('ASK', 'AUTO'), down = ask('AUTO', 'OFF'), stopped = ask('OFF', 'AUTO', { stopped: true })
    expect(up).toContain('Amazon: from Ask me to Auto?'); expect(up).toContain('I understand'); expect(up).toMatch(shut); expect(down).toContain('Amazon: from Auto to Off?'); expect(down).not.toContain('I understand'); expect(down).not.toMatch(shut); expect(stopped).toContain('The new step counts only after Start.'); expect(stopped).toMatch(/<button[^>]*(?:disabled=""|aria-disabled="true")[^>]*>(?:(?!<\/button>)[^])*Start only Amazon/); expect(stopped).toContain('What starts'); expect(stopped).toContain('after Start, helpers on Auto change my ads'); expect(ask('AUTO', 'OFF')).not.toContain('What starts')
  })
  it('a switch nobody could read has no place that looks chosen', () => { const html = card({ ...room, ebay: null }); expect(html).toContain('Not sure if eBay is on'); expect(html).not.toContain('eBay, at most'); expect(html).toContain('Not read') })
})
