/**
 * "Raise the limit" puts the pointer into the box of a market, and what a person types there must replace the old limit. Drawn in a page of
 * elements in memory, with the two rules of a browser that count here: a number that changes after it was selected is not selected any
 * more, and typing goes behind what is not selected. Every number is made up.
 */
import { act, createElement } from 'react'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { smallPage, type SmallElement } from '@/lib/testing/small-dom'
import { raiseHref, raiseMarket } from '../../_shared/ebayMonth'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push() {} }), usePathname: () => '/', useSearchParams: () => new URLSearchParams(), useParams: () => ({}) }))
let page: ReturnType<typeof smallPage>, root: { render: (x: unknown) => void; unmount: () => void }, Band: typeof import('./PostureBand').PostureBand, SITES: readonly string[]
const chosen = new Map<SmallElement, string>()
beforeAll(async () => {
  const keep = { Event: globalThis.Event, CustomEvent: globalThis.CustomEvent }; page = smallPage('http://localhost/'); Object.assign(globalThis, keep, { IS_REACT_ACT_ENVIRONMENT: true })
  ;({ PostureBand: Band, SITES } = await import('./PostureBand')); const { createRoot } = await import('react-dom/client')
  const at = page.document.body.appendChild(page.document.createElement('div')); root = createRoot(at as never) as never
  vi.spyOn(Object.getPrototypeOf(at) as { select(): void }, 'select').mockImplementation(function (this: SmallElement) { chosen.set(this, valueOf(this)) })
}, 120_000)
afterAll(async () => { await act(async () => root.unmount()); vi.restoreAllMocks() })

const valueOf = (e: SmallElement) => String((e as unknown as { value: string }).value)
const ceilings = [{ marketplace: 'EBAY_IT', pct: 50, mtdCents: 2_000, capCents: 4_000, halted: false }, { marketplace: 'EBAY_DE', pct: 104, mtdCents: 7_300, capCents: 7_000, halted: true, since: '2031-12-27T10:00:00.000Z' }]
const state = { state: { globalMode: 'AUTO', halted: false, haltReason: null }, ceilings }
const draw = async (raise: { market: string; n: number } | null) => { await act(async () => root.render(createElement(Band, { state, busy: false, act: async () => {}, raise }))) }
const box = () => page.document.querySelectorAll('input').find((x) => x.getAttribute('aria-label')?.startsWith('Limit of a month'))!
/** What the box holds after a person has typed. */
const typing = (words: string): string => { const b = box(); return page.document.activeElement !== b ? 'no pointer' : chosen.get(b) === valueOf(b) ? words : valueOf(b) + words }

it('🔴 for each market, and at a second press, typing replaces the old limit', async () => {
  await draw(null); expect([valueOf(box()), typing('90')]).toEqual(['40', 'no pointer'])
  await draw({ market: 'EBAY_DE', n: 1 }); expect([box().getAttribute('aria-label'), valueOf(box()), typing('90')]).toEqual(['Limit of a month, Germany', '70', '90'])
  await draw({ market: 'EBAY_IT', n: 2 }); expect([box().getAttribute('aria-label'), valueOf(box()), typing('90')]).toEqual(['Limit of a month, Italy', '40', '90'])
  chosen.clear(); await draw({ market: 'EBAY_IT', n: 3 }); expect(typing('90')).toBe('90')
  // A market without a limit: the box is empty, so nothing can stand before the number.
  await draw({ market: 'EBAY_FR', n: 4 }); expect([box().getAttribute('aria-label'), typing('90')]).toEqual(['Limit of a month, France', '90'])
})
it('🔴 the address names the market: a market that was asked for is never another one', () => {
  const held = ceilings.slice(0, 1); expect([raiseHref(), raiseHref('DE')].map((h) => h.split('?')[1])).toEqual(['raise=first', 'raise=DE'])
  expect(['first', 'IT', 'DE', 'UK', 'GB', 'XX', null].map((m) => raiseMarket(m, held, SITES))).toEqual(['EBAY_IT', 'EBAY_IT', 'EBAY_DE', 'EBAY_GB', 'EBAY_GB', undefined, undefined]); expect(raiseMarket('first', [], SITES)).toBeUndefined()
})
