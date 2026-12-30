/** A listing whose earnings nobody knows: the tick that the start asks for stands where the rate is chosen, whichever way it is chosen. Made-up names. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { EbayForm, Listing } from './ebay'

vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), usePathname: () => '/w/business_a/marketing/ads/create/ebay-general', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: () => {}, replace: () => {} }) }))
const { Rates } = await import('./General'), { ebayStart, ebayStops } = await import('./ebay')

const l = (itemId: string, o: Partial<Listing> = {}): Listing => ({ itemId, title: `Alfa ${itemId}`, priceCents: 5000, quantity: 3, imageUrl: null, productId: 'p1', productName: 'Alfa', breakEvenPct: 40, breakEvenTax: { withTax: 50, withoutTax: 40, held: null }, trailingSales30dCents: 10_000, conflict: null, ...o })
const NO_COST = l('2', { breakEvenPct: null, breakEvenTax: undefined }), NO_RATE = l('3', { breakEvenPct: null, breakEvenTax: undefined, economicsStatus: 'MISSING_RATE' } as Partial<Listing>)
const form = (o: Partial<EbayForm>): EbayForm => ({ ...ebayStart('general'), market: 'IT', name: 'Mine', got: ['1', '2'], ...o })
const drawn = (f: EbayForm, picked: Listing[]) => renderToStaticMarkup(createElement(Rates, { f, set: () => undefined, picked, currency: 'EUR', place: 'Italy', onCost: () => undefined })), ticks = (html: string) => html.match(/I know: for /g)?.length ?? 0
const stops = (f: EbayForm, picked: Listing[]) => ebayStops('general', f, picked, { today: '2026-12-25', account: '', many: false, seen: false })

describe('the tick "I know"', () => {
  for (const way of ['own', 'dyn'] as const) for (const [what, one] of [['no cost', NO_COST], ['no exchange rate', NO_RATE]] as const) {
    it(`${way === 'own' ? 'my own rates' : 'eBay’s rate, up to a limit'}, ${what}: the start asks for it, and it stands there once`, () => {
      const f = form({ way }), picked = [l('1'), one]
      expect(stops(f, picked)).toMatchObject([{ id: 'blind', step: 'rates', words: expect.stringContaining('“I know”') }]); expect(ticks(drawn(f, picked))).toBe(1)
      expect(stops({ ...f, ack: true }, picked)).toEqual([]); expect(drawn({ ...f, ack: true }, picked)).toMatch(/<input[^>]*checked=""[^>]*>(?:(?!<input)[^])*I know: for /)
    })
  }
  it('what every listing earns is known, or none is picked: no tick', () => { for (const way of ['own', 'dyn'] as const) { expect(ticks(drawn(form({ way }), [l('1')]))).toBe(0); expect(ticks(drawn(form({ way, got: [] }), []))).toBe(0) } })
})
