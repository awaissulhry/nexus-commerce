import { describe, expect, it } from 'vitest'
import { CATALOGUE, URDU } from '../../lib/i18n/messages'

/**
 * Fix round 21 Dec (FR-4, R3 #5 and #6). The tablet's set-up screen named a "Set-up code" under "the device › Set-up code", which the
 * office does not have: the office says "Enrol a device" (Admin › Devices & printers), and a device's "New enrolment code". The floor
 * now says the office's own path words and calls the code what the office calls it. And the Italian floor said "Sede" where the office's
 * field that chose the tablet's site says "Stabilimento": the floor now says the office's word.
 */
const floor = (locale: 'en' | 'it') => CATALOGUE[locale].floor!
const admin = (locale: 'en' | 'it') => CATALOGUE[locale].admin!
const shell = (locale: 'en' | 'it') => CATALOGUE[locale].shell!

describe('FR-4 R3 #5 — the floor names the enrolment code with the office\'s own words', () => {
  for (const locale of ['en', 'it'] as const) {
    it(`${locale}: "where" walks the office's own path — area, Devices & printers, Enrol a device, New enrolment code`, () => {
      const where = floor(locale)['enrol.scan.where']!
      expect(where).toContain(shell(locale)['nav.admin.area']!)
      expect(where).toContain(admin(locale)['nav.devices']!)
      expect(where).toContain(shell(locale)['nav.admin.devices']!)
      expect(where).toContain(admin(locale)['devices.enrol']!)
      expect(where).toContain(admin(locale)['devices.newCode']!)
    })

    it(`${locale}: the code's name is the office's ("enrolment code" / "codice di registrazione"), never "set-up code"`, () => {
      const label = floor(locale)['enrol.scan.label']!
      expect(admin(locale)['devices.enrolCreate']!.toLowerCase()).toContain(label.toLowerCase())
      expect(floor(locale)['enrol.scan.title']!.toLowerCase()).toContain(label.toLowerCase())
      for (const key of ['enrol.scan.title', 'enrol.scan.where', 'enrol.scan.label']) {
        expect(floor(locale)[key], `${locale} ${key}`).not.toMatch(/set-?up code|codice di configurazione/i)
      }
    })
  }

  it('ur: the office has no Urdu, so the path keeps the office\'s English words; the code is not a "set-up" code', () => {
    const where = URDU.floor!['enrol.scan.where']!
    expect(where).toContain(admin('en')['nav.devices']!)
    expect(where).toContain(admin('en')['devices.enrol']!)
    expect(where).toContain(admin('en')['devices.newCode']!)
    expect(where).not.toMatch(/set-?up code/i)
    for (const key of ['enrol.scan.title', 'enrol.scan.label']) expect(URDU.floor![key], key).not.toContain('سیٹ اپ کوڈ')
  })
})

describe('FR-4 R3 #6 — the Italian floor says "Stabilimento", as the office', () => {
  it('the tablet\'s site field says the office\'s word for it', () => {
    expect(floor('it')['enrol.binding.site']).toBe(admin('it')['devices.field.site'])
    expect(floor('it')['enrol.binding.site']).toBe('Stabilimento')
  })

  it('no floor string says "sede" any more', () => {
    const left = Object.entries(floor('it')).filter(([, text]) => /\bsede\b/i.test(text))
    expect(left).toEqual([])
    // The page that has nobody to pick says the plant by its own name.
    expect(floor('it')['signIn.names.empty']).toContain('{site}')
    expect(floor('it')['signIn.problem.pinNeeded']).toContain('questo stabilimento')
  })
})
