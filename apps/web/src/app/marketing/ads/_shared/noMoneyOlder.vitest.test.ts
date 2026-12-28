/**
 * Three places that ask an older read of the ads, for a person who may not see the money of the ads: the limits of a day, the sales that
 * only came from ads, and the letter of the week. The server closes the read, or leaves the amount out (apps/api,
 * services/advertising/older-money.ts); the page may not make "not set" or "no sale" of it, and its switch may not delete a limit.
 */
import { act, createElement, type ReactElement, type ReactNode } from 'react'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { read, smallPage, type SmallElement, type SmallNode } from '@/lib/testing/small-dom'
import { NEEDS_MONEY } from './whole'

const page = vi.hoisted(() => ({ sees: true }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push() {}, replace() {}, prefetch() {} }), usePathname: () => '/marketing/ads', useSearchParams: () => new URLSearchParams(), useParams: () => ({}) }))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: unknown; children?: ReactNode }) => createElement('a', { href: String(href) }, children) }))
// The grid as a plain table: every column of every row, drawn by the page's own words.
vi.mock('@/design-system/grid/datagrid', () => ({ DataGrid: ({ rows, columns }: { rows: object[]; columns: Array<{ key: string; render: (r: object) => ReactNode }> }) => createElement('div', null, rows.flatMap((r) => columns.map((c) => createElement('p', { key: c.key }, c.render(r))))) }))
vi.mock('@/lib/auth/AuthProvider', () => ({ usePermission: () => page.sees, useAuth: () => ({ user: null, permissions: [] }) }))

const NO = 'You need the permission to see the money of the ads for this.'
const limit = { id: 'l', grain: 'MARKET', scopeId: 'IT', label: 'the IT market', enabled: true, note: null }
let dom: ReturnType<typeof smallPage>, root: { render(x: ReactElement): void; unmount(): void } | null = null, sent: Array<{ method: string; path: string; body: unknown }> = [], cap: object = {}
beforeAll(() => {
  dom = smallPage('http://localhost:3000/marketing/ads')
  vi.stubGlobal('fetch', async (input: unknown, init: { method?: string; body?: string } = {}) => {
    const path = new URL(String(input), 'http://localhost:3000').pathname.replace(/^\/backend/, ''), method = init.method ?? 'GET', say = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (method !== 'GET') { sent.push({ method, path, body: JSON.parse(init.body ?? 'null') }); return say({}) }
    if (path.endsWith('/spend-ceilings')) return say({ ceilings: [{ ...limit, ...cap }] })
    if (path.endsWith('/write-refusals')) return say({ recordStarts: '2026-01-01', windowDays: 7, byKind: [], recent: [] })
    if (path.endsWith('/incrementality')) return page.sees ? say({ rows: [] }) : say({ error: NO, code: 'forbidden' }, 403)
    if (path.endsWith('/digest/weekly')) return say({ window: { label: 'the last week' }, gates: { state: 'live', recipientCount: 2 } })
    return say({ error: `nobody expected ${path}` }, 503)
  })
})
beforeEach(() => { sent = []; page.sees = true; cap = {} })
afterAll(async () => { if (root) await act(async () => root!.unmount()); vi.unstubAllGlobals() })
const draw = async (of: ReactElement, until: RegExp) => {
  const { createRoot } = await import('react-dom/client')
  if (root) await act(async () => root!.unmount())
  dom.document.body.replaceChildren(); root = createRoot(dom.document.body.appendChild(dom.document.createElement('div')) as unknown as Element)
  await act(async () => root!.render(of))
  await vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)) }); expect(all()).toMatch(until) }, { timeout: 20_000 })
  return all()
}
const all = () => { const got = read(dom.document.body as SmallNode); return [got.words, ...got.said].join('\n') }
const find = (hit: (e: SmallElement) => boolean, from: SmallNode = dom.document.body as SmallNode): SmallElement[] => from.childNodes.flatMap((n) => [...('tagName' in n && hit(n as SmallElement) ? [n as SmallElement] : []), ...find(hit, n)])

describe('without the right to see the money of the ads', () => {
  it('🔴 a limit of a day says that it is hidden, not that it is not set, and its switch sends no amount', async () => {
    const { LimitsView } = await import('../rules-automation/automations/LimitsView'), it = createElement(LimitsView, { scopeOptions: null, global: null } as never)
    cap = { dailyCapCents: 5_000 }; expect(await draw(it, /the IT market/)).toMatch(/50\.00/)
    cap = { dailyCapCents: null }; const open = await draw(it, /the IT market/); expect(open).not.toMatch(/Hidden/)
    cap = {}; expect(await draw(it, /the IT market/)).toMatch(/Hidden/)
    const flip = find((e) => e.getAttribute('role') === 'switch')[0]!; await act(async () => { flip.click() })
    await vi.waitFor(() => expect(sent).toEqual([{ method: 'PUT', path: '/api/advertising/spend-ceilings', body: { grain: 'MARKET', scopeId: 'IT', label: 'the IT market', enabled: false } }]))
  }, 60_000)
  it('🔴 the sales that only came from ads: why they are not there, and no "no sale"', async () => {
    const { OnlyByAds } = await import('../reporting/BesideShop'), it = createElement(OnlyByAds)
    expect(await draw(it, /No sale from ads/)).not.toContain(NO.slice(0, -1))
    page.sees = false; expect(await draw(it, /permission/)).not.toMatch(/No sale/)
  }, 60_000)
  it('the letter of the week cannot be opened, and the button says why', async () => {
    const { MailWindow } = await import('../_overview/_windows/Small'), it = createElement(MailWindow, { held: null, onClose() {} }), links = () => find((e) => e.tagName.toLowerCase() === 'a' && /weekly\/preview/.test(e.getAttribute('href') ?? '')).length
    await draw(it, /2 people/); expect(links()).toBe(1)
    page.sees = false; expect(await draw(it, /2 people/)).toContain(NEEDS_MONEY); expect(links()).toBe(0)
  }, 60_000)
})
