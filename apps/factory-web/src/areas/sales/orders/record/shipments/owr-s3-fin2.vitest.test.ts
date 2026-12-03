import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { designScreen } from './look-lab/fixtures'
import { LookLab, type LookLabModel } from './look-lab/LookLab'

/**
 * owr-s3-fin2 — the finish audit 2026-12-03 (PEOPLE-SHIP-SHELL.md) row 28 of lane S3 (prototype ship.js:162 `qdirect`, round 37 W1-54):
 * the order's Shipments tab names a direct delivery to the customer's own customer — "Deliver directly to {name}", the address, and the
 * blue flag "Shared by the customer" — first in the list, also when no shipment exists yet. Made-up data (./look-lab/fixtures.ts).
 */

const base = designScreen.cases.find((item) => item.id === 'waits')!.model
const draw = (model: LookLabModel, locale: 'en' | 'it' = 'en') => render(createElement(LookLab, { model }), locale)
const direct = { name: 'Rider Shop Torino', line: 'Via Roma 1, 10121 Torino, IT' }

describe('owr-s3-fin2 row 28 (ship.js:162): "Deliver directly to …" on the order\'s Shipments tab', () => {
  it('the row stands first in the shipments, with the address and "Shared by the customer"', () => {
    const html = draw({ ...base, record: { ...base.record, deliverTo: direct } })
    const text = textOf(html)
    expect(text).toContain('Deliver directly to Rider Shop Torino Via Roma 1, 10121 Torino, IT Shared by the customer')
    // first in the Shipments section (the tab's other sections, drawn before it, name the shipments too)
    const section = html.slice(html.indexOf('id="shipments"'))
    expect(section.indexOf('Deliver directly to')).toBeGreaterThan(0)
    expect(section.indexOf('Deliver directly to')).toBeLessThan(section.indexOf(base.order.chain.shipments[0]!.number))
    expect(textOf(draw({ ...base, record: { ...base.record, deliverTo: direct } }, 'it'))).toContain('Consegna diretta a Rider Shop Torino')
  })

  it('no shipment yet: the row stands under the empty answer; no deliver-to: no row', () => {
    const none = { ...base, order: { ...base.order, chain: { ...base.order.chain, shipments: [] } }, legs: [] }
    const text = textOf(draw({ ...none, record: { ...none.record, deliverTo: direct } }))
    expect(text).toContain('Deliver directly to Rider Shop Torino')
    expect(textOf(draw(base))).not.toContain('Deliver directly to')
  })
})
