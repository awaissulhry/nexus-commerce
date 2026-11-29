import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from '../../../lib/record-thread/parts/testing'
import type { Locale } from '../../../lib/i18n/locales'
import type { PortalBand } from '../../shell/frame'
import { shellOf } from './design-data'
import { CustomerCase, type CustomerCaseModel } from './view/CustomerCase'

/**
 * owb-po-f4b (S1's browser golden stop cp-portal-draft; design `orderBand('portal')`: Chat on every order's band, a draft's too) — a draft
 * order's own page (`/orders/requests/<id>`) docked no conversation and offered no door to it: its band now carries the request's Chat
 * (PortalOrderRequest, where "Ask <name>, factory designer" sits), which opens the top bar's Chat panel at the request, as the order's
 * (owb-po6.4). Its "Ask a question" is that same Chat: no ⋯ of its own. Run through heavy.sh.
 */

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const REQUEST = { type: 'PortalOrderRequest', id: '00000000-0000-7000-8000-000000000777', label: 'Draft · Team jackets' }
const draw = (band: PortalBand) =>
  render(createElement(CustomerCase, { model: (at: Locale): CustomerCaseModel => ({ shell: shellOf(at, band, { path: `/orders/requests/${REQUEST.id}`, chat: { count: 0, open: false, here: 0 } }), body: { kind: 'noAccess', admins: [] } }) }), 'en')

describe('owb-po-f4b — the draft order’s band has its Chat', () => {
  it('the request page puts its own record in the band’s Chat and Ask', () => {
    const page = read('./RequestOrderPage.tsx')
    expect(page).toContain("chat: { type: 'PortalOrderRequest', id, label: shown.title },")
    expect(page).toContain("ask: { type: 'PortalOrderRequest', id, label: shown.title },")
  })

  it('such a band draws the Chat button and no ⋯ (its Ask a question is that Chat)', () => {
    const html = draw({ title: REQUEST.label, chat: REQUEST, ask: REQUEST })
    expect(html).toContain('fw-pband-thread')
    expect(html).not.toContain('fw-pmore')
    // Without its Chat the band would offer the question in a ⋯ (the account's): the Chat is the one door.
    expect(draw({ title: REQUEST.label, ask: REQUEST })).toContain('fw-pmore')
  })
})
