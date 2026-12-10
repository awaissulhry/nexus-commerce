/** The Amazon "Edit address" refusal is visible text, not only a hover tooltip (phone and keyboard; 2026-12-10 browser check). */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ShipToSection } from './ShipToSection'
import { AMAZON_ADDRESS_REASON, type ShipTo } from './shipToModel'

const shipTo: ShipTo = { name: 'Test Receiver', company: null, line1: 'Via Test 1', line2: null, city: 'Testville', state: null, postalCode: '00100', countryCode: 'IT', phone: null, edited: false }
const render = (channel: string) => renderToStaticMarkup(createElement(ShipToSection, {
  order: { id: 'order-test-1', channel, status: 'PENDING', shipments: [] },
  shipTo, activity: [], onChanged: () => undefined, notify: { success: () => undefined, error: () => undefined },
}))
const visibleText = (html: string) => html.replace(/<[^>]*>/g, ' ')

describe('ship-to section', () => {
  it('Amazon: the refusal is rendered as text, without hovering', () => {
    const html = render('AMAZON')
    expect(html).toMatch(/<p[^>]*>Amazon orders ship to the address on the Amazon order/)
    expect(visibleText(html)).toContain(AMAZON_ADDRESS_REASON)
  })

  it('eBay before a label: Edit address runs and no refusal text shows', () => {
    expect(visibleText(render('EBAY'))).not.toContain('Amazon orders ship to')
  })
})
