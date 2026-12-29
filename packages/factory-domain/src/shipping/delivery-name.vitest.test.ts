import { describe, expect, it } from 'vitest'
import { packFileName, packPaper, type PackFacts } from '../compliance/declarations/pack'
import { deliveryInBrackets, deliveryNumber, ourSeriesIn, type DeliveryName } from './delivery-name'

const LOCALES = ['it', 'en'] as const
/** What a delivery can be to its customer: with a note and an order, with one of them, with none. */
const NAMES: readonly DeliveryName[] = [{ noteNumber: '148/2026', orderRef: '#12' }, { noteNumber: '148/2026', orderRef: null }, { noteNumber: null, orderRef: '4500-1234' }, { noteNumber: null, orderRef: null }]

describe('how a delivery is named to its customer', () => {
  it('by its delivery note and by the order as they count it; without both by neither', () => {
    expect(NAMES.map((name) => deliveryInBrackets(name, 'en'))).toEqual([' (delivery note 148/2026, your order #12)', ' (delivery note 148/2026)', ' (your order 4500-1234)', ''])
    expect(NAMES.map((name) => deliveryInBrackets(name, 'it'))).toEqual([' (DDT 148/2026, vostro ordine #12)', ' (DDT 148/2026)', ' (vostro ordine 4500-1234)', ''])
    expect(NAMES.map(deliveryNumber)).toEqual(['148/2026', '148/2026', '4500-1234', null])
  })

  it('knows our series in a text, and never takes a number of the customer for one', () => {
    expect(['Shipment SH-00041', 'ordine SO-2026-0101.', '(SEED-SH-0001)', 'QT-7 v2', 'RQ-0012', 'SR-3', 'RMA-9'].map(ourSeriesIn)).toEqual(['SH-00041', 'SO-2026-0101', 'SEED-SH-0001', 'QT-7', 'RQ-0012', 'SR-3', 'RMA-9'])
    expect(['your order 4500-1234', 'PO-2026/ABB-0042', 'delivery note 148/2026', '#12', 'GP1-SHELL'].map(ourSeriesIn)).toEqual([null, null, null, null, null])
  })

  it('the conformity pack: neither its paper nor its file name says a number of our series', () => {
    const facts = (over: Partial<PackFacts>): PackFacts => ({ shipment: { id: 's', number: 'SH-00041', status: 'PACKED', shippedOn: null }, customer: { name: 'Demo Customer' }, order: { number: 'SO-00041', customerRef: null, customerSeq: 7 }, noteNumber: '148/2026', wantedLanguage: 'it', day: '2026-11-10', sender: 'Demo Factory S.r.l.', styles: [], ...over })
    for (const locale of LOCALES) {
      for (const over of [{}, { noteNumber: null }, { noteNumber: null, order: null }]) expect(ourSeriesIn(JSON.stringify(packPaper(facts(over), locale, [], 'fp', 2)))).toBeNull()
    }
    expect([{}, { noteNumber: null }, { noteNumber: null, order: null }].map((over) => packFileName(facts(over), 2, 'en'))).toEqual(['148-2026 compliance pack v2', '7 compliance pack v2', 'compliance pack v2'])
  })
})
