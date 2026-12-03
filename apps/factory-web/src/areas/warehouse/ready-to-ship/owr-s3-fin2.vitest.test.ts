import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { designScreen } from './fixtures'
import type { ShipmentLine } from './model'
import { ReadyToShipView, type ReadyToShipViewModel } from './view/ReadyToShipView'

/**
 * owr-s3-fin2 — the finish audit 2026-12-03 (PEOPLE-SHIP-SHELL.md) rows 24 and 25 of lane S3 (prototype ship.js:136-140 shRow, :56
 * destWord, :134 shDates): on Ready to ship › Shipments a row says where it goes, a hold, "sent on", its dates, and has its next step —
 * Ship it (packed), It arrived at the warehouse / Mark delivered (shipped); a held row has none. Made-up data (./fixtures.ts).
 */

const base = designScreen.cases[0]!.model
const line = (over: Partial<ShipmentLine>): ShipmentLine => ({ id: 'sh-9', number: 'SH-2026-0090', status: 'SHIPPED', customer: 'Brand Alpha', orders: ['SO-2026-0101'], garments: 4, parcels: 1, carrier: 'GLS', at: '2026-11-25T09:00:00.000Z', to: { kind: 'customer', name: 'Alpha' }, leftAt: '2026-11-25T09:00:00.000Z', tracking: [], held: false, leg: null, expectedAt: '2026-11-28T09:00:00.000Z', arrivedAt: null, deliveredAt: null, ...over })
const rowOf = (row: ShipmentLine, model: Partial<ReadyToShipViewModel> = {}) => {
  const html = render(createElement(ReadyToShipView, { model: { ...base, ...model, shipments: { state: 'ready', value: [row] } } }))
  return html.slice(html.indexOf('class="fw-rts-ship"'))
}
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => textOf(m[1]!)).filter(Boolean)

describe('owr-s3-fin2 row 25 (ship.js:136-140): where it goes, the hold, "sent on", the dates', () => {
  it('straight to the customer: "To Alpha", the carrier, Left · Expected', () => {
    const text = textOf(rowOf(line({})))
    expect(text).toMatch(/To Alpha · GLS · Carries SO-2026-0101 · Left .+ · Expected /)
  })

  it('directly to the brand\'s customer; our warehouse on its way; arrived there (its chip, its day, no Expected); sent on', () => {
    expect(textOf(rowOf(line({ to: { kind: 'direct', name: 'Rider Shop' } })))).toContain('Directly to Rider Shop')
    expect(textOf(rowOf(line({ to: { kind: 'warehouse', name: 'Milan warehouse' }, leg: 'ON_THE_WAY' })))).toContain('To our Milan warehouse')
    const there = rowOf(line({ to: { kind: 'warehouse', name: 'Milan warehouse' }, leg: 'AT_OUR_WAREHOUSE', arrivedAt: '2026-11-27T09:00:00.000Z' }))
    expect(textOf(there)).toContain('At our warehouse')
    expect(textOf(there)).toMatch(/Arrived /)
    expect(textOf(there)).not.toContain('Expected')
    expect(textOf(rowOf(line({ to: { kind: 'warehouse', name: 'Milan warehouse' }, leg: 'SENT_ON', arrivedAt: '2026-11-27T09:00:00.000Z' })))).toContain('To our Milan warehouse · sent on to the customer')
    expect(textOf(rowOf(line({ status: 'DELIVERED', deliveredAt: '2026-11-29T09:00:00.000Z' })))).toMatch(/Delivered /)
  })

  it('a hold in force: the red "On hold" flag before the chip', () => {
    const html = rowOf(line({ held: true }))
    expect(textOf(html)).toContain('On hold')
    expect(html.indexOf('On hold')).toBeLessThan(html.indexOf('Shipped'))
  })
})

describe('owr-s3-fin2 row 24 (ship.js:139): the row\'s next step', () => {
  it('shipped straight to the customer: Mark delivered; on its way to our warehouse: It arrived at the warehouse; at our warehouse: none', () => {
    expect(buttons(rowOf(line({})))).toContain('Mark delivered')
    expect(buttons(rowOf(line({ to: { kind: 'warehouse', name: 'Milan warehouse' }, leg: 'ON_THE_WAY' })))).toContain('It arrived at the warehouse')
    const there = buttons(rowOf(line({ to: { kind: 'warehouse', name: 'Milan warehouse' }, leg: 'AT_OUR_WAREHOUSE' })))
    expect(there).not.toContain('It arrived at the warehouse')
    expect(there).not.toContain('Mark delivered')
  })

  it('packed: Ship it; held: no next step at all; a planner without pack and send: none for a shipped row', () => {
    expect(buttons(rowOf(line({ status: 'PACKED', leftAt: null })))).toContain('Ship it')
    const held = textOf(rowOf(line({ held: true })))
    expect(held).not.toContain('Mark delivered')
    expect(textOf(rowOf(line({ status: 'DRAFT', held: true, leftAt: null })))).not.toContain('Pack it…')
    expect(buttons(rowOf(line({}), { send: false }))).not.toContain('Mark delivered')
  })

  it('the page opens the shipment window at once (Ship it / Mark delivered) and the leg\'s window (It arrived)', () => {
    const page = readFileSync(new URL('./ReadyToShipPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("shipAtOnce={rowAct.act === 'ship'}")
    expect(page).toContain("deliverAtOnce={rowAct.act === 'delivered'}")
    expect(page).toContain('<LegActWindow open act="ARRIVED" shipmentId={rowAct.shipmentId}')
  })
})
