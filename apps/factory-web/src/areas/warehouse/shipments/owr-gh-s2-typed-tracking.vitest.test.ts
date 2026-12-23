import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { DDT_ROW, documents, labels, shipment } from './_demo/fixtures'
import { abilitiesOf, labelsToBuy, nextStep, readyChecks } from './model'

/**
 * owr-gh-s2-typed-tracking (glitch hunt 2026-12-07, research-S2.md C4 (P1) and C5 (P2)): on the live server there is no Sendcloud
 * connection, so a courier is booked by hand — its tracking number is typed on the shipment or on each parcel. The API's labels view says
 * so (`byHand`: nothing is left to label, labels/store.ts), so the record's main step is "Mark handed over", never "Make N test labels"
 * (which the API refuses beside a typed number), and "Ready to ship" says no label is needed instead of "N parcels without their label".
 */

const WAREHOUSE = abilitiesOf(['shipping.view', 'shipping.manage', 'shipping.pack', 'shipping.ddt.issue', 'shipping.ddt.cancel', 'shipping.labels.buy', 'print.labels', 'files.read', 'shipping.settings.view'])
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-gh-s2-typed-tracking: a carrier booked by hand needs no label', () => {
  const packed = shipment('PACKED')
  const typed = { ...labels(packed), toLabel: 0, byHand: true }

  it('C4: the next step after the DDT is the hand-over, not a label buy', () => {
    expect(nextStep({ shipment: packed, ddt: DDT_ROW, labels: typed, documents: documents('onFile') }, WAREHOUSE)).toEqual({ kind: 'handOver', held: null })
    // Without a number typed it is the same step: the labels can be bought beside it, only here is nothing to buy.
    expect(nextStep({ shipment: packed, ddt: DDT_ROW, labels: labels(packed), documents: documents('onFile') }, WAREHOUSE)).toEqual({ kind: 'handOver', held: null })
    expect([labelsToBuy({ shipment: packed, ddt: DDT_ROW, labels: typed, documents: null }), labelsToBuy({ shipment: packed, ddt: DDT_ROW, labels: labels(packed), documents: null }) > 0]).toEqual([0, true])
  })

  it('C5: "Ready to ship" says the carrier is booked by hand — no label needed, no open check', () => {
    const checks = readyChecks({ shipment: packed, ddt: DDT_ROW, labels: typed, documents: documents('onFile') })
    expect(checks.find((check) => check.code === 'labels')).toMatchObject({ code: 'labels', state: 'notNeeded', words: { key: 'ready.labels.BY_HAND' }, tab: 'carrier' })
    expect(checks.filter((check) => check.state === 'open')).toEqual([])
  })

  it('the Carrier tab says why nothing is to buy: booked by hand, not "every parcel has its label"', () => {
    const tab = read('./record/view/CarrierTab.tsx')
    expect(tab.match(/t\(labels\?\.byHand \? 'held\.byHand' : 'held\.allLabelled'\)/g)?.length).toBe(2)
  })

  it('its words exist in both languages', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale]['shipments']!
      expect(words['ready.labels.BY_HAND'], `${locale} ready.labels.BY_HAND`).toEqual(expect.any(String))
      expect(words['held.byHand'], `${locale} held.byHand`).toEqual(expect.any(String))
    }
  })
})
