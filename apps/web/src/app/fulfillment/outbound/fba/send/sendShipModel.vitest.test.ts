import { describe, expect, it } from 'vitest'

import type { FbaPlanView } from '@nexus/shared/fba-send'

import { shippedPayload, shippedText, trackingHeld, trackingRows } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { shipAsk } from '../fbaShipments'
import { sendPill, sendRail } from './sendFrameModel'
import { checkedWords, confirmShip, confirmable, footerNote, nextScan, shipCards, shipEvents, shipTitle } from './sendShipModel'

/** FBA v3 FW-34 — the send window's Ship & track step, with the numbers of board F56. */

const NOW = Date.parse('2026-12-16T09:30:00Z')
const ids = (conf: string, n: number) => Array.from({ length: n }, (_, i) => `${conf}U${String(i + 1).padStart(6, '0')}`)
const UPS = { transportationOptionId: 't1', carrierName: 'UPS', carrierCode: 'UPSN', shippingMode: 'GROUND_SMALL_PARCEL', shippingSolution: 'AMAZON_PARTNERED_CARRIER', quote: null, deliveryWindow: null }
const GLS = { ...UPS, carrierName: 'GLS', carrierCode: 'GLS', shippingSolution: 'USE_YOUR_OWN_CARRIER', deliveryWindow: { start: '2026-12-18T08:00:00Z', end: '2026-12-24T08:00:00Z' } }
const shipment = (conf: string, fc: string, n: number, units: number, over: Record<string, unknown> = {}) => ({
  id: `fs-${fc}`, amazonShipmentId: conf, shipmentConfirmationId: conf, destinationFc: fc, status: 'WORKING', amazonStatus: null as string | null, amazonStatusAt: null as string | null, units,
  boxes: ids(conf, n).map((boxId) => ({ boxId, kind: null, lengthCm: 60, widthCm: 40, heightCm: 40, weightKg: 11, items: [{ msku: 'GALE', quantity: 4 }] })),
  transport: UPS, tracking: null as unknown, shippedAt: null as string | null, shippedBy: null, ...over,
})
const track = (conf: string, n: number, source = 'AMAZON') => ({ boxes: ids(conf, n).map((boxId, i) => ({ boxId, trackingId: `1Z${i + 1}` })), sentAt: '2026-12-15T10:00:00Z', source })
const plan = (shipments: unknown[], over: Record<string, unknown> = {}) => ({
  id: 'p1', name: 'IT restock', status: 'READY_TO_SHIP', step: null, steps: [], units: 217, skus: 5, lines: [], problems: [], choice: null, options: null, from: { id: 'l', code: 'IT-MAIN', name: 'Main' },
  holdEndsAt: '2027-01-28T09:30:00Z', can: { edit: false, send: false, discard: false, choose: false, newOptions: false, retry: false, cancel: true }, shipments, ...over,
}) as unknown as FbaPlanView

const mxp = shipment('FBA15K2XQ7RM', 'MXP5', 8, 175, { tracking: track('FBA15K2XQ7RM', 8), amazonStatus: 'IN_TRANSIT', amazonStatusAt: '2026-12-16T09:30:00Z', shippedAt: '2026-12-16T08:00:00Z' })
const fco = shipment('FBA15K2XQ8TN', 'FCO1', 7, 42)
const lej = shipment('FBA15K2WW3LP', 'LEJ1', 7, 60, { transport: GLS })

describe('partnered: Amazon gives the tracking', () => {
  const p = plan([mxp, fco])
  const cards = shipCards(p, {}, NOW)
  it('a card a shipment, the one still here first; boxes keep their number in the plan', () => {
    expect(cards.map((c) => c.title)).toEqual(['FCO1 · FBA15K2XQ8TN · UPS partnered · 7 boxes', 'MXP5 · FBA15K2XQ7RM · UPS partnered · 8 boxes'])
    expect(cards[0].rows.map((r) => r.n)).toEqual([9, 10, 11, 12, 13, 14, 15])
    expect(cards[1].trackedWords).toBe('8 of 8 boxes have tracking · nobody typed it')
    expect(cards[1].trackingColumn).toBe('UPS tracking (from Amazon)')
    expect(cards.map((c) => c.state.words)).toEqual(['Ready to ship', 'In transit'])
  })
  it('never waits on a typed number, and sends none', () => {
    expect(cards[0].missing).toBeNull()
    expect(confirmShip(p, cards)).toMatchObject({ label: 'Confirm FCO1 shipped', held: null })
    const s = p.shipments[1]
    expect([trackingRows(s, {}), trackingHeld(s, {}), shippedPayload(s, { x: '1' })]).toEqual([[], null, {}])
    expect(shipAsk(p, s).subtitle).toContain('nothing to type')
    expect(shipAsk(p, s).aside).not.toContain('The tracking goes to Amazon')
    expect(shippedText({ ...s, shippedAt: '2026-12-16T08:00:00Z' })).toContain('Amazon gives the tracking')
  })
  it('the hold only on what is still here', () => {
    expect(cards[0].hold).toMatchObject({ before: 'Hold on 42 units at IT-MAIN · ', left: '43 d', used: 2, rest: 43 })
    expect(cards[1].hold).toBeNull()
  })
  it('the frame: pill, rail note, events, footer words', () => {
    expect(sendPill(p, { now: NOW }).words).toBe('In transit · 1 of 2')
    expect(sendRail(p, { now: NOW })[6].note).toBe('MXP5 shipped')
    expect(shipEvents(p, NOW)).toEqual([expect.objectContaining({ title: 'MXP5 marked shipped · 8 boxes', detail: 'Own stock moved: 175 units left IT-MAIN. The hold became a shipment.' })])
    expect(footerNote(cards)).toBe('Partnered: tracking comes from Amazon, nobody types it')
    const gone = plan([mxp], { status: 'SHIPPED' })
    expect(footerNote(shipCards(gone, {}, NOW))).toBe('Partnered: nothing to confirm or type')
    expect(confirmShip(gone, shipCards(gone, {}, NOW))).toBeNull()
    expect(shipTitle(gone, [])).toBe('Now · on the way')
    expect(checkedWords(gone, NOW)).toBe("Amazon's status read 10:30")
  })
})

describe('own carrier: one number per box', () => {
  const five = Object.fromEntries(ids('FBA15K2WW3LP', 5).map((id, i) => [id, `GLS${i}`]))
  const p = plan([lej], { amazonAhead: { shipmentId: 'fs-LEJ1', shipmentConfirmationId: 'FBA15K2WW3LP', amazonStatus: 'IN_TRANSIT', since: '2026-12-16T07:00:00Z' } })
  const card = (typed: Record<string, string>) => shipCards(p, { 'fs-LEJ1': typed }, NOW)[0]
  it('Confirm waits for every box and says which', () => {
    const c = card(five)
    expect([c.trackedWords, c.missing, c.ahead]).toEqual(['5 of 7 boxes have tracking', 'Boxes 6 and 7 need tracking', true])
    expect(confirmShip(p, [c])).toMatchObject({ label: 'Confirm LEJ1 shipped', held: 'Boxes 6 and 7 need tracking' })
    expect(c.note).toMatch(/^Amazon's delivery window .*18.*24 Dec\.$/)
    expect(shipTitle(p, [c])).toBe('Now · ready to ship · own carrier')
    expect(footerNote([c])).toBeNull()
    expect(card({ ...five, [ids('FBA15K2WW3LP', 7)[5]]: ' ' }).tracked).toBe(5)
  })
  it('a scan goes to the next box without one; a number twice, or Amazon’s own box label, is refused', () => {
    expect(nextScan(card(five), five, ' GLS9 ')).toEqual({ typed: { ...five, FBA15K2WW3LPU000006: 'GLS9' }, n: 6 })
    expect(nextScan(card(five), five, 'GLS2')).toEqual({ refused: 'Box 3 already has GLS2' })
    expect(nextScan(card(five), five, 'FBA15K2WW3LPU000006')).toHaveProperty('refused')
    const all = { ...five, FBA15K2WW3LPU000006: 'A', FBA15K2WW3LPU000007: 'B' }
    expect(nextScan(card(all), all, 'C')).toEqual({ refused: 'Every box has tracking' })
    expect(confirmShip(p, [card(all)])?.held).toBeNull()
  })
})

describe('edges', () => {
  it('several still here: each card confirms its own, no footer confirm', () => {
    const p = plan([fco, lej])
    const cards = shipCards(p, {}, NOW)
    expect(confirmable(p, cards)).toHaveLength(2)
    expect(confirmShip(p, cards)).toBeNull()
    expect(shipTitle(p, cards)).toBe('Now · ready to ship')
  })
  it('a shipment Amazon cancelled has no card; one without boxes shows its confirm, held with why; an ended hold says so', () => {
    const p = plan([{ ...fco, amazonStatus: 'CANCELLED' }, { ...lej, boxes: [] }], { holdEndsAt: '2026-12-16T09:00:00Z' })
    const cards = shipCards(p, {}, NOW)
    expect(cards.map((c) => c.fc)).toEqual(['LEJ1'])
    expect(confirmShip(p, cards)).toMatchObject({ label: 'Confirm LEJ1 shipped', held: 'Amazon has not given this shipment\'s boxes yet: wait for the labels.' })
    expect(cards[0].hold).toMatchObject({ tone: 'bad', before: 'The hold on 60 units at IT-MAIN ended: they are free again' })
  })
})
