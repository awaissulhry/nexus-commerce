/** The look before a limit is saved, as it is drawn, when the older limit of the market goes with it: what is said, the tick and the right. Made-up names and numbers. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { AdsOlderAnswer, AdsOlderLook } from '@nexus/shared/ads-settings'

vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), usePathname: () => '/w/business_a/marketing/ads/settings', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: () => undefined, replace: () => undefined }) }))
vi.mock('@/design-system/components', async (original) => ({ ...(await original<typeof import('@/design-system/components')>()), Modal: (p: { title?: unknown; children?: unknown; footer?: unknown }) => createElement('section', null, p.title as never, p.children as never, p.footer as never) }))
const { LookAndSave } = await import('./LimitWindow')

const same: AdsOlderLook = { plain: [{ side: 'max', fromCents: 90, toCents: 90, up: false }], moves: [], total: 0, up: 0 }
const wider: AdsOlderLook = { ...same, plain: [{ side: 'max', fromCents: 90, toCents: 200, up: true }] }, none: AdsOlderLook = { ...same, plain: [{ side: 'max', fromCents: 90, toCents: null, up: true }] }
const low: AdsOlderLook = { ...same, total: 12, up: 12, moves: Array.from({ length: 12 }, (_, i) => ({ campaignId: `c${i}`, campaign: `Lamp ${i}`, side: 'min' as const, fromCents: 5, toCents: 30, up: true, by: 'campaign' as const, name: null })) }
/** As the strategy itself sees it: a highest bid where none was, so "less". */
const preview = { op: 'set', changes: [{ field: 'maxBidCents', label: 'Highest bid (cents)', from: null, to: 200, effectiveFrom: null, effectiveTo: 200, direction: 'lower' }], readBy: {}, scope: { market: 'IT' }, affects: { campaigns: 3 }, mayRaise: false }
const draw = (look: AdsOlderLook, o: { mayRaise?: boolean; bare?: boolean } = {}) => { const older: AdsOlderAnswer = { look, mayRaise: o.mayRaise ?? true }; return renderToStaticMarkup(createElement(LookAndSave, { look: (o.bare ? { body: null, preview: null, older } : { body: {}, preview, older }) as never, name: 'Italy', currency: 'EUR', onClose: () => undefined })) }
const button = (html: string) => html.match(/<button[^>]*>(?:(?!<\/button>)[^])*Save<\/button>/)![0], text = (html: string) => html.replace(/<[^>]+>/g, ' ')

describe('the look before the save, with the older limit', () => {
  it('🔴 another number than the older one: more, from the limit that holds now, with the tick', () => {
    const html = draw(wider); expect(text(html)).toMatch(/Highest bid\s+€0\.90\s+€2\.00\s+More/); expect(html).toContain('I understand: bids can go higher after this.'); expect(button(html)).toMatch(/disabled/)
    expect(text(html)).not.toMatch(/Not set\s+€2\.00/)
  })
  it('🔴 an emptied number: no limit is left, and it asks too, also when nothing else is saved', () => { for (const bare of [false, true]) { const html = draw(none, { bare }); expect(text(html)).toMatch(/€0\.90\s+No limit is left\s+More/); expect(html).toContain('type="checkbox"') } })
  it('has a place for what is said after a press that can get the focus, and it is the first thing in the window', () => expect(draw(same)).toMatch(/<section>[^<]*<div class="ads-col ads-gap"><div tabindex="-1" class="ads-news">/))
  it('🔴 without the right to let more happen it stays closed, and says why', () => { const html = draw(wider, { mayRaise: false }); expect(html).toContain('permission for security settings') })
  it('taken over as it is, and nobody has a limit of its own: no tick, and the button is open', () => { const html = draw(same); expect(text(html)).toMatch(/€0\.90\s+€0\.90\s+The same/); expect(html).not.toContain('type="checkbox"'); expect(button(html)).not.toMatch(/disabled/) })
  it('🔴 the campaigns with a limit of their own stand there by name, the first ones and how many there are', () => {
    const html = text(draw(low)); expect(html).toContain('12 campaigns have a limit of their own'); expect(html).toMatch(/Lamp 0\s+Its own limit\s+Lowest bid\s+€0\.05\s+€0\.30\s+More/); expect(html).toContain('Lamp 7'); expect(html).not.toContain('Lamp 8'); expect(html).toContain('Show all 12')
  })
})
