/** The windows of the tab Campaigns as they are drawn, and what a person types. No browser. */
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Line } from '../../../campaigns/_manager/changes'

vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), usePathname: () => '/w/business_a/marketing/ads/rules-automation/control-room', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: () => {}, replace: () => {} }) }))
vi.mock('next/link', () => ({ default: ({ href, children, prefetch: _p, ...rest }: { href: string; children?: unknown; prefetch?: boolean }) => createElement('a', { href, ...rest }, children as never) }))
// A window is drawn only in a browser: here it is a plain box with its title, its body and its foot.
vi.mock('@/design-system/components', async (original) => ({ ...(await original<typeof import('@/design-system/components')>()), Modal: (p: { title?: unknown; subtitle?: unknown; children?: unknown; footer?: unknown }) => createElement('section', null, p.title as never, p.subtitle as never, p.children as never, p.footer as never) }))
const { typed } = await import('./CampWindows'), { campsOf } = await import('./camps')

const who = { kind: 'nobody', name: null, id: null, also: [] }
const line = (id: string, currency = 'EUR'): Line => ({ key: `amazon|${id}`, id, channel: 'AMAZON', market: 'IT', place: 'amazon-IT', currency, name: `Lamp ${id}`, status: 'on', kind: 'sp_manual', access: { mayWrite: 'yes', why: null }, setBy: who, low: null, portfolio: null, products: { count: 0, first: [] }, settings: { budgetCents: 1000, minBidCents: 5, maxBidCents: 150, minBudgetCents: null, maxBudgetCents: null, targetAcosPct: 25 }, delivery: { shop: 'shows' }, auto: { rules: [], locks: ['budget'], budgetSetBy: who, ebay: null } }) as unknown as Line
const camps = campsOf([line('a'), line('b')], { own: {}, locks: { a: { by: 'Bea', at: '2026-05-01T00:00:00Z', note: 'agreed' } } }, () => []), no = () => undefined
const draw = (x: ReactElement) => renderToStaticMarkup(x)

describe('a number a person types', () => {
  it('in the money of the campaign; yen have no cents; nothing is "none", a word is no number', () => { expect([typed('1,50', 'hi', 'EUR'), typed('150', 'hi', 'JPY'), typed('25', 'target', 'EUR'), typed('', 'hi', 'EUR'), typed('abc', 'hi', 'EUR'), typed('1.234,5', 'hi', 'EUR')]).toEqual([150, 150, 25, null, NaN, NaN]) })
})
describe('the windows', async () => {
  const w = await import('./CampWindows')
  it('all limits of one campaign: its numbers, its lock with the note, and that nobody helps', () => { const html = draw(createElement(w.CampaignWindow, { c: camps[0]!, draft: {}, held: null, onEdit: no, onLook: no, onOpen: no, onClose: no })); for (const t of ['Lamp a', 'value="1.50"', 'value="25"', 'Locked by Bea, 1 May: “agreed”', 'Nobody. No helper reaches this campaign.', 'Nothing is changed yet']) expect(html, t).toContain(t) })
  it('locks for many: "As it is" is the normal choice', () => { const html = draw(createElement(w.LockWindow, { camps, draft: {}, onKeep: no, onClose: no })); expect(html).toContain('2 campaigns'); expect(html).toContain('2 of 2 locked now'); expect(html.match(/As it is/g)).toHaveLength(3) })
  it('one number for campaigns with different money is refused', () => { const two = campsOf([line('a'), line('c', 'GBP')], null, null); expect(draw(createElement(w.NumberWindow, { kind: 'bids', camps: two, onKeep: no, onClose: no }))).toContain('Different money'); expect(draw(createElement(w.NumberWindow, { kind: 'target', camps: two, onKeep: no, onClose: no }))).not.toContain('Different money') })
  it('a pause is never the first choice', () => { const html = draw(createElement(w.StatusWindow, { camps, onKeep: no, onClose: no })); expect(html.indexOf('Stop with low bids')).toBeLessThan(html.indexOf('Pause')); expect(html).toMatch(/checked=""[^>]*>[^]*?Stop with low bids/) })
})
