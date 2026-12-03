import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../lib/api/client'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { basketRead, FRAME, STITCHING } from './fixtures'
import { helpTakeBasket, takeNeedsReason, takeReasonReady } from './help-take'
import { deptOf, dockOf, elsewhereOf, qualityOf, stepBarOf, viewOf } from './model'
import { BasketPageView, type BasketPageViewModel } from './page/view/BasketPageView'
import { STEPS_READY } from './steps'

/**
 * owr-s5-ov-c1 (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C47, a BUG) — "Help: take it" on a skill WARNING. Before, the take
 * answered 409 and the phone said "This cannot be done now. Ask your team leader." with no way on (the server passed no reason). Now the
 * answer OVERRIDE_REASON_NEEDED opens the Help: take it window: the warning in the floor's words, a reason field, "Take it anyway" (the
 * take again WITH the reason, as Give to… sends its reason) and Back. KEEP: a hold (NOT_QUALIFIED) and an authorisation stay refusals.
 */

// fl8's help parts read the floor app: a page drawn alone draws their places empty.
vi.mock('./help', () => ({ HELP_READY: false, ProblemTile: () => null, AskTile: () => null, PhotoTile: () => null, NotesTile: () => null, AskWindow: () => null, ProblemCard: () => null, AskCard: () => null }))
// The DS Modal draws into a portal once hydrated (nothing in a server render): here an open window draws its title and body in place.
vi.mock('../../lib/i18n/ds-parts', async (original) => ({
  ...(await original<typeof import('../../lib/i18n/ds-parts')>()),
  Modal: ({ open, title, children }: { readonly open: boolean; readonly title: ReactNode; readonly children: ReactNode }) => (open ? createElement('section', { 'data-window': 'open' }, createElement('h2', null, title), children) : null),
}))

const draw = (element: ReactElement, locale: 'en' | 'it' = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket']) }, element))
const other = basketRead({ restricted: 'OTHER_TEAM' })
const pageModel = (extra: Partial<BasketPageViewModel> = {}): BasketPageViewModel => {
  const v = viewOf(other)!
  const quality = qualityOf(v.quality, v.quality?.steps ?? [])
  const dock = dockOf({ view: v, scanned: false, leader: false, designPending: false, stepsReady: STEPS_READY, quality })
  return {
    frame: { ...FRAME, title: 'Basket B-0431' },
    state: 'ready',
    refusal: null,
    read: other,
    view: v,
    bar: stepBarOf(v, 'en'),
    readAt: 0,
    speechLang: 'en-GB',
    scanned: false,
    leader: false,
    stepsReady: STEPS_READY,
    helpReady: true,
    designWords: null,
    designPending: false,
    elsewhere: elsewhereOf(v),
    dock: { dock, next: deptOf(v.next.department, 'en'), here: deptOf(STITCHING, 'en'), canAsk: true, busy: false, problem: null },
    qc: null,
    stepsOpen: false,
    askOpen: false,
    photo: null,
    online: true,
    ...extra,
  }
}

describe('owr-s5-ov-c1 (C47) — the take answers a warning: the window asks why', () => {
  it('only OVERRIDE_REASON_NEEDED opens the window; a hold, an authorisation and the rest stay refusals', () => {
    expect(takeNeedsReason({ kind: 'refused', code: 'OVERRIDE_REASON_NEEDED', message: 'x', fix: null })).toBe(true)
    expect(takeNeedsReason({ kind: 'refused', code: 'NOT_QUALIFIED', message: 'x', fix: null })).toBe(false)
    expect(takeNeedsReason({ kind: 'refused', code: 'NOT_AUTHORISED', message: 'x', fix: null })).toBe(false)
    expect(takeNeedsReason({ kind: 'offline' })).toBe(false)
  })

  it('sends a few words: blank or two letters hold the button', () => {
    expect(takeReasonReady('')).toBe(false)
    expect(takeReasonReady('  ab  ')).toBe(false)
    expect(takeReasonReady('The team is short.')).toBe(true)
  })

  it('the take sends the reason (trimmed) only when there is one, each time with a fresh client id', async () => {
    const request = vi.fn(async () => ({ bundleId: 'bnd-0431', code: 'BN-7K-000431-Q', already: false }))
    const api = { get: vi.fn(async () => undefined), request } as unknown as ApiClient
    await helpTakeBasket(api, 'bnd-0431')
    await helpTakeBasket(api, 'bnd-0431', '  The team is short today.  ')
    const [first, second] = request.mock.calls as unknown as [string, string, { body: { clientEventId: string; overrideReason?: string } }][]
    expect(first![1]).toBe('/production/baskets/bnd-0431/help-take')
    expect(first![2].body).not.toHaveProperty('overrideReason')
    expect(second![2].body).toMatchObject({ overrideReason: 'The team is short today.' })
    expect(second![2].body.clientEventId).not.toBe(first![2].body.clientEventId)
  })
})

describe('owr-s5-ov-c1 (C47) — the Help: take it window on the other team\'s card', () => {
  it('draws the warning, the reason field, "Take it anyway" (held until a few words) and Back; the dock\'s words are not drawn twice', () => {
    const html = draw(createElement(BasketPageView, { model: pageModel({ takeAnyway: { words: '' }, dock: { ...pageModel().dock, problem: 'This cannot be done now.' } }), onAction: () => undefined }))
    expect(html).toContain('data-window="open"')
    expect(html).toContain('Take it anyway?')
    expect(html).toContain('Your skills do not fully cover this step yet.')
    expect(html).toContain('Why')
    expect(html.split('Take it anyway').length - 1).toBeGreaterThanOrEqual(2)
    expect(html).toContain('Write why first.')
    expect(html).toContain('Back')
    // The take's own problem: inside the window in the place of the card's line (as often as with the window closed).
    const said = (page: string) => page.split('This cannot be done now.').length - 1
    const shut = draw(createElement(BasketPageView, { model: pageModel({ dock: { ...pageModel().dock, problem: 'This cannot be done now.' } }), onAction: () => undefined }))
    expect(said(html)).toBe(said(shut))
    expect(html.indexOf('This cannot be done now.')).toBeGreaterThan(html.indexOf('data-window="open"'))
    // Closed: no window, the card as before.
    const closed = draw(createElement(BasketPageView, { model: pageModel(), onAction: () => undefined }))
    expect(closed).not.toContain('data-window="open"')
    expect(closed).toContain('Help: take it')
  })

  it('in Italian too (the floor says "tu")', () => {
    const html = draw(createElement(BasketPageView, { model: pageModel({ takeAnyway: { words: 'Manca una persona.' } }), onAction: () => undefined }), 'it')
    expect(html).toContain('Prenderlo comunque?')
    expect(html).toContain('Prendilo comunque')
    expect(html).not.toContain('Prima scrivi il perché.')
  })
})
