import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { designScreen } from './fixtures'
import { mayLeave, type ShipmentLine } from './model'
import { ReadyToShipView, type ReadyToShipViewModel } from './view/ReadyToShipView'
import { bringsPaper, stopsOf, toLookAt, toReadAgain } from './use-lacks'

/**
 * owr-s3-fin2 — the finish audit 2026-12-03 (PEOPLE-SHIP-SHELL.md) rows 24 and 25 of lane S3 (prototype ship.js:136-140 shRow, :56
 * destWord, :134 shDates): on Shipping a row says where it goes, a hold, "sent on", its dates, and has ONE next step — Pack… (started),
 * It left (packed), It arrived at the warehouse / Mark delivered (on its way); a held row has none; the rest stands behind ⋯. Made-up
 * data (./fixtures.ts).
 */

const base = designScreen.cases[0]!.model
const line = (over: Partial<ShipmentLine>): ShipmentLine => ({ newLabelsMissing: [], id: 'sh-9', siteId: 'site-1', partyId: 'party-1', number: 'SH-2026-0090', status: 'SHIPPED', customer: 'Brand Alpha', orders: ['SO-2026-0101'], garments: 4, parcels: 1, carrier: 'GLS', at: '2026-11-25T09:00:00.000Z', to: { kind: 'customer', name: 'Alpha' }, leftAt: '2026-11-25T09:00:00.000Z', tracking: [], held: false, leg: null, expectedAt: '2026-11-28T09:00:00.000Z', arrivedAt: null, deliveredAt: null, noWayBack: false, noteDay: null, note: null, labelled: false, arrived: false, fetched: false, by: { kind: 'COURIER', name: 'GLS' }, trackingLink: null, pack: null, paper: 'THERE', weightKg: '4.2000', packedAt: '2026-11-25T08:00:00.000Z', version: 3, ...over })
const rowOf = (row: ShipmentLine, model: Partial<ReadyToShipViewModel> = {}) => {
  const html = render(createElement(ReadyToShipView, { model: { ...base, tab: row.status === 'DRAFT' || row.status === 'PACKED' ? 'send' : 'way', groups: { state: 'ready', value: [] }, ...model, shipments: { state: 'ready', value: [row] } } }))
  return html.slice(html.indexOf('class="fw-rts-ship is-'))
}
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => textOf(m[1]!)).filter(Boolean)

describe('owr-s3-fin2 row 25 (ship.js:136-140): where it goes, the hold, "sent on", the dates', () => {
  it('straight to the customer: its name on top, then what is in it, the carrier, Left · Expected', () => {
    const text = textOf(rowOf(line({})))
    expect(text).toMatch(/^.*Brand Alpha\s*SH-2026-0090 · 4 pieces · 1 box · 4\.2 kg · GLS · Left .+ · Expected /)
    expect(textOf(rowOf(line({ pack: { id: 'pack-6', seq: 6 } })))).toContain('Brand Alpha · Package 6')
  })

  it('directly to the brand\'s customer; our warehouse on its way; arrived there (its chip, its day, no Expected); sent on', () => {
    expect(textOf(rowOf(line({ to: { kind: 'direct', name: 'Rider Shop' } })))).toContain('Directly to Rider Shop')
    expect(textOf(rowOf(line({ to: { kind: 'warehouse', name: 'Milan warehouse' }, leg: 'ON_THE_WAY' })))).toContain('To our Milan warehouse')
    const there = rowOf(line({ to: { kind: 'warehouse', name: 'Milan warehouse' }, leg: 'AT_OUR_WAREHOUSE', arrivedAt: '2026-11-27T09:00:00.000Z' }), { tab: 'all' })
    expect(textOf(there)).toContain('At our warehouse')
    expect(textOf(there)).toMatch(/Arrived /)
    expect(textOf(there)).not.toContain('Expected')
    expect(textOf(rowOf(line({ to: { kind: 'warehouse', name: 'Milan warehouse' }, leg: 'SENT_ON', arrivedAt: '2026-11-27T09:00:00.000Z' })))).toContain('To our Milan warehouse · sent on to the customer')
    expect(textOf(rowOf(line({ status: 'DELIVERED', deliveredAt: '2026-11-29T09:00:00.000Z' })))).toMatch(/Delivered /)
  })

  it('sent on from our warehouse without its new label: red, with the one button that prints it; printed, both are gone', () => {
    const sent = { to: { kind: 'warehouse' as const, name: 'Milan warehouse' }, leg: 'SENT_ON' as const }
    const red = rowOf(line({ ...sent, newLabelsMissing: [2] }), { pack: true })
    expect(textOf(red)).toContain('Box 2 has no new label')
    expect(buttons(red)).toContain('Print the new label')
    // Who may not print reads it, and gets no button.
    expect(buttons(rowOf(line({ ...sent, newLabelsMissing: [2] }), { pack: false }))).not.toContain('Print the new label')
    expect(textOf(rowOf(line(sent), { pack: true }))).not.toContain('new label')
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
    // Sent on from there it is on its way to the customer, and arrives like any other.
    const sentOn = { to: { kind: 'warehouse' as const, name: 'Milan warehouse' }, leg: 'SENT_ON' as const }
    expect(buttons(rowOf(line(sentOn)))).toContain('Mark delivered')
    expect(buttons(rowOf(line(sentOn), { send: false }))).not.toContain('Mark delivered')
    // Its pieces left on their own: each arrives by itself, and nobody may say it of all.
    expect(buttons(rowOf(line({ ...sentOn, apart: true })))).not.toContain('Mark delivered')
    // Its new label comes first; that it arrived then stands behind the dots.
    expect(buttons(rowOf(line({ ...sentOn, newLabelsMissing: [1] }), { pack: true }))).not.toContain('Mark delivered')
  })

  it('what lies in our warehouse has its own tab: On the way does not show it', () => {
    expect(rowOf(line({ to: { kind: 'warehouse', name: 'Milan warehouse' }, leg: 'AT_OUR_WAREHOUSE' }))).not.toContain('SH-2026-0090')
  })

  it('packed: It left; its paper missing: Make the paper; started: Pack…; held: no next step at all; without the right: none', () => {
    expect(buttons(rowOf(line({ status: 'PACKED', leftAt: null })))).toContain('It left')
    const paperless = rowOf(line({ status: 'PACKED', leftAt: null, paper: 'MISSING' }))
    expect(textOf(paperless)).toContain('paper is missing')
    expect(buttons(paperless)).toContain('Make the paper…')
    expect(buttons(paperless)).not.toContain('It left')
    expect(buttons(rowOf(line({ status: 'DRAFT', leftAt: null })))).toContain('Pack…')
    expect(textOf(rowOf(line({ held: true })))).not.toContain('Mark delivered')
    expect(buttons(rowOf(line({ status: 'DRAFT', held: true, leftAt: null })))).not.toContain('Pack…')
    expect(buttons(rowOf(line({}), { send: false }))).not.toContain('Mark delivered')
    expect(buttons(rowOf(line({ status: 'PACKED', leftAt: null }), { send: false }))).not.toContain('It left')
  })

  it('papers of the law that are missing are said on the row, before the press, with who makes them; "It left" stands behind the dots', () => {
    const packed = line({ status: 'PACKED', leftAt: null })
    const red = rowOf(packed, { lacks: new Map([[packed.id, 2]]) })
    expect(textOf(red)).toContain('2 papers of the law are missing')
    expect(textOf(red)).toContain('Who makes them…')
    expect(buttons(red)).not.toContain('It left')
    expect(textOf(rowOf(packed, { lacks: new Map([[packed.id, 0]]) }))).toContain('waits for the driver')
    // Looked at: packed boxes with their note, that no hold keeps.
    const rows = [packed, line({ id: 'a', status: 'PACKED', paper: 'MISSING' }), line({ id: 'b', status: 'PACKED', held: true }), line({ id: 'c' })]
    expect(toLookAt(rows).map((row) => row.id)).toEqual([packed.id])
    const paper = { paper: 'DECLARATION', state: 'MISSING', by: 'QUALITY', stops: true, mine: false, product: null, number: null, asked: null }
    expect(stopsOf({ papers: [paper, { ...paper, passable: true }, { ...paper, stops: false }] } as unknown as Parameters<typeof stopsOf>[0])).toBe(1)
  })

  it('a paper that Quality files moves no version of the box: who lacked one is looked at again, then and when the page gets the focus back', () => {
    expect(toReadAgain(new Map([['a', 2], ['b', 0], ['c', 1]]))).toEqual(['a', 'c'])
    expect(['style.compliance_document_issued', 'style.compliance_document_taken_back', 'certificate.changed', 'shipment.created'].map(bringsPaper)).toEqual([true, true, true, false])
    const [page, hook] = ['./ReadyToShipPage.tsx', './use-lacks.ts'].map((file) => readFileSync(new URL(file, import.meta.url), 'utf8'))
    expect(page).toContain('if (bringsPaper(change.type)) lacksAgain()')
    expect(hook).toContain("window.addEventListener('focus', again)")
  })

  it('several that wait for the driver leave with one press; a held one and one without its paper are not counted', () => {
    const packed = (id: string, over: Partial<ShipmentLine> = {}) => line({ id, number: id, status: 'PACKED', leftAt: null, ...over })
    const rows = [packed('A'), packed('B'), packed('C', { held: true }), packed('D', { paper: 'MISSING' }), packed('E', { paper: 'NONE' })]
    const html = render(createElement(ReadyToShipView, { model: { ...base, shipments: { state: 'ready', value: rows } } }))
    expect(buttons(html)).toContain('All 3 with GLS left')
    expect(rows.map(mayLeave)).toEqual([true, true, false, false, true])
  })

  it('a row that waits for the credit limit alone has "It left": the press asks for the yes, or says who said no; the press for many leaves it out', () => {
    const held = line({ status: 'PACKED', leftAt: null, held: true, waitsForCredit: true })
    expect(textOf(rowOf(held))).toContain('On hold')
    expect(buttons(rowOf(held))).toContain('It left')
    expect(mayLeave(held)).toBe(false)
    // Another hold, no paper yet, not packed: nothing to press, as before.
    for (const over of [{ waitsForCredit: false }, { paper: 'MISSING' as const }, { status: 'DRAFT' as const }]) expect(buttons(rowOf({ ...held, ...over }))).not.toContain('It left')
  })

  it('It left is one press with Undo; Mark delivered opens the shipment window at once, It arrived the leg\'s window', () => {
    const page = readFileSync(new URL('./ReadyToShipPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('onLeft: leaving.left,')
    expect(page).toContain("{rowAct?.act === 'delivered' ? (")
    expect(page).toContain('deliverAtOnce')
    expect(page).toContain('<LegActWindow open act="ARRIVED" shipmentId={rowAct.shipmentId}')
  })
})
