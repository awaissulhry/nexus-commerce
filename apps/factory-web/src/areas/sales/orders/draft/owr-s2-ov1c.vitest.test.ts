import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { DRAFT_AGAIN_TERM, DRAFT_FROM_TERM, draftLandingHref } from '../../inquiries/model'

const SRC = join(__dirname, '..', '..', '..', '..')
const read = (path: string): string => readFileSync(join(SRC, path), 'utf8')

// owr-s2-ov1c (BLOCKS A3; od-: an order starts "with almost nothing"; prototype core.js:548 — a request is an order that "came as text"):
// a request's "Make order" starts the office's DRAFT order and lands on its page, which says so ONCE.
describe('owr-s2-ov1c — Make order lands on the draft order with one notice', () => {
  it('the landing address and the page read the SAME terms (from, again); the page says it once, then drops them from the address', () => {
    const href = draftLandingHref('/w/DEMO', { draft: { id: 'd-1', made: false } }, 'INQ-1')
    const search = new URLSearchParams(href.slice(href.indexOf('?') + 1))
    expect(search.get('draft')).toBe('d-1')
    expect(search.get(DRAFT_FROM_TERM)).toBe('INQ-1')
    expect(search.get(DRAFT_AGAIN_TERM)).toBe('1')
    const page = read('areas/sales/orders/draft/OfficeDraftPage.tsx')
    expect(page).toContain('const fromRequest = search?.get(DRAFT_FROM_TERM) ?? null')
    expect(page).toContain("const againAsked = search?.get(DRAFT_AGAIN_TERM) === '1'")
    expect(page).toContain("setNotice(ti(againAsked ? 'order.again' : 'order.started', { number: fromRequest }))")
    expect(page).toContain('next.delete(DRAFT_FROM_TERM)')
    expect(page).toContain('next.delete(DRAFT_AGAIN_TERM)')
  })

  it('the request no longer opens a window for Make order: it calls the API and goes to the draft (a file not carried keeps it on the request)', () => {
    const hook = read('areas/sales/inquiries/use-inquiry.tsx')
    expect(hook).toContain("else if (verb === 'order') void startDraft()")
    expect(hook).toContain('const made = await orderInquiry(api, now.id, { version: now.version }, verbKey.current)')
    expect(hook).toContain('router.push(href)')
    expect(read('areas/sales/inquiries/view/Dialogs.tsx')).not.toContain('OrderDialog')
    expect(read('areas/sales/inquiries/record-model.ts')).not.toContain("kind: 'order'")
  })

  it('the notice in both languages names the request', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale]['sales-inquiries']!
      expect(words['order.started'], locale).toContain('{number}')
      expect(words['order.again'], locale).toContain('{number}')
    }
  })
})
