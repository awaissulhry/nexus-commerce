import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { cardPickup } from './pickup/model'
import { designScreen as pickupScreen } from './pickup/fixtures'

/**
 * owr-gh-s2-test-carrier (glitch hunt 2026-12-07, research-S2.md C2 C3 C6 (P2), C7 (P3); C1 is the API's day sheet): the live server
 * has no Sendcloud connection, so every site stays in test mode — what the TEST carrier makes must never look like a carrier's work, and
 * the words must say who connects a carrier (Nexus support), not a page that cannot.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-gh-s2-test-carrier: TEST is never shown as a carrier booking', () => {
  it('C2: the cut-off card says a TEST pickup books nothing, in the info tone — never a green "Pickup booked"', () => {
    const rows = pickupScreen.cases.find((entry) => entry.id === 'coming-today')!.model.draft
    if (rows.state !== 'ready') throw new Error('not ready')
    const booked = rows.value.alreadyToday[1]!
    expect(cardPickup([booked])?.words).toEqual({ key: 'pickup.card.booked', params: { time: '10:00' } })
    expect(cardPickup([{ ...booked, test: true }])).toEqual({ words: { key: 'pickup.card.test', params: { time: '10:00' } }, tone: 'info' })
    // a failure still comes first; a real pickup beside a TEST one keeps the real words
    expect(cardPickup([{ ...booked, test: true, status: 'FAILED' }])?.tone).toBe('danger')
    expect(cardPickup([{ ...booked, test: true }, { ...booked, test: false }])?.words.key).toBe('pickup.card.many')
  })

  it('C6: the tracking card tags a TEST label and never waits for a carrier that will not come', () => {
    const tab = read('./record/view/TrackingTab.tsx')
    expect(tab).toContain("{parcel.test && <Tag tone=\"warning\">{t('carrier.test')}</Tag>}")
    expect(tab).toContain("t(parcel.test ? 'tracking.testWaiting' : 'tracking.waiting')")
    expect(tab).toContain("t(onlyTest ? 'tracking.testNoEvent' : 'tracking.noEventYet')")
  })

  it('C7: the "Do it anyway" window after "Make N test labels" says the test words', () => {
    expect(read('./record/ShipmentRecord.tsx')).toContain("onRefused: askOverride(t(labels?.value?.testMode ? 'step.buyLabelsTest' : 'step.buyLabels', { count }), (next) => buy(next))")
  })

  it('C3: the carrier connection words name who connects it (Nexus support) and the way to ship now — never a door that is not there', () => {
    for (const locale of ['en', 'it'] as const) {
      const setup = CATALOGUE[locale]['shipping-setup']!
      const body = setup['connection.empty.body']!
      expect(body, `${locale} connection.empty.body`).toMatch(locale === 'en' ? /Nexus support connects one/ : /Lo collega l'assistenza Nexus/)
      expect(body).toMatch(locale === 'en' ? /type its tracking number/ : /numero di tracciamento/)
      expect(setup['connection.where'], `${locale} connection.where`).toMatch(locale === 'en' ? /Nexus support connects it/ : /l'assistenza Nexus lo collega/)
      expect(CATALOGUE[locale]['warehouse-dispatch']!['test.refusal.NO_CARRIER_ACCOUNT'], `${locale} test.refusal.NO_CARRIER_ACCOUNT`).not.toMatch(/Admin › Connessioni e API\)|Admin › Connections & API\)/)
    }
  })

  it('their words exist in both languages', () => {
    for (const locale of ['en', 'it'] as const) {
      expect(CATALOGUE[locale]['warehouse-dispatch']!['pickup.card.test'], `${locale} pickup.card.test`).toEqual(expect.any(String))
      const shipments = CATALOGUE[locale]['shipments']!
      for (const key of ['tracking.testWaiting', 'tracking.testNoEvent', 'carrier.test', 'step.buyLabelsTest_one', 'step.buyLabelsTest_other']) expect(shipments[key], `${locale} ${key}`).toEqual(expect.any(String))
    }
  })
})
