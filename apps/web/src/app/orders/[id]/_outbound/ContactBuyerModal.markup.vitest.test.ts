/**
 * Outbound v2 R8 — the Contact buyer modal's optional start (Node, no DOM): the order page opens it as before (an empty
 * box, the order's own hint); Shipments › Exceptions starts it with the exception's draft and the honest English hint.
 * The DS Modal draws through a portal after mount, so here it draws its children in place.
 */
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/design-system/components', async (real) => ({
  ...(await real<Record<string, unknown>>()),
  Modal: ({ children, footer }: { children?: ReactNode; footer?: ReactNode }) => createElement('div', null, children, footer),
}))

import { ContactBuyerModal } from './ContactBuyerModal'
import { contactView, type ContactOrder } from './orderDetailOutbound'

const noop = () => {}
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim()
const order: ContactOrder = { id: 'ord_d', channel: 'EBAY', marketplace: 'IT', customerName: 'Carla Esposito' }
const HINT = 'In English. Change it to the buyer’s language before it is sent if needed.'

describe('Contact buyer modal: a starting draft and hint are optional (R8)', () => {
  it('the order page opens it as before: an empty box and the order’s own hint', () => {
    const m = renderToStaticMarkup(createElement(ContactBuyerModal, { order, onClose: noop, onSaved: noop }))
    expect(m).toMatch(/<textarea[^>]*><\/textarea>/)
    expect(text(m)).toContain(text(contactView(order).hint))
    expect(text(m)).not.toContain('In English. Change it')
    expect(text(m)).toContain('Save draft')
  })
  it('Exceptions starts it with the exception’s draft and the honest hint', () => {
    const m = renderToStaticMarkup(createElement(ContactBuyerModal, { order, onClose: noop, onSaved: noop, draft: 'Hello, your parcel is late.', hint: HINT }))
    expect(m).toMatch(/<textarea[^>]*>Hello, your parcel is late\.<\/textarea>/)
    expect(text(m)).toContain('In English. Change it')
    expect(text(m)).not.toContain(text(contactView(order).hint))
  })
})
