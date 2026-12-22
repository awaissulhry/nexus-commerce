import { describe, expect, it } from 'vitest'
import { COUNTRY_CODES } from './geo'
import { allZones, zoneOfCountry, zonesOfCountry } from './zones'

/** The clock of a new company or site: every country the forms offer has its zone in the list. */
describe('the time zones of a country', () => {
  it('Pakistan has Karachi, and a country with one zone gives it by itself', () => {
    expect(zonesOfCountry('PK')).toEqual(['Asia/Karachi'])
    expect([zoneOfCountry('PK'), zoneOfCountry('it'), zoneOfCountry('GB')]).toEqual(['Asia/Karachi', 'Europe/Rome', 'Europe/London'])
    expect(zonesOfCountry('US').length).toBeGreaterThan(4)
    expect(zoneOfCountry('US')).toBeNull()
    expect([zonesOfCountry('ZZ'), zonesOfCountry(''), zonesOfCountry(null)]).toEqual([[], [], []])
  })
  it('every zone of every country a form offers is in the list, once, and is a real one', () => {
    const all = allZones()
    expect(new Set(all).size).toBe(all.length)
    const here = new Set(all)
    // A rock without people has no clock of its own.
    const without = COUNTRY_CODES.filter((code) => zonesOfCountry(code).length === 0)
    expect(without.filter((code) => !['BV', 'HM'].includes(code))).toEqual([])
    for (const code of COUNTRY_CODES) for (const zone of zonesOfCountry(code)) expect(here.has(zone), `${code} ${zone}`).toBe(true)
    for (const zone of ['Asia/Karachi', 'Europe/Rome', 'Asia/Dhaka', 'Asia/Shanghai']) expect(() => new Intl.DateTimeFormat('en', { timeZone: zone })).not.toThrow()
  })
})
