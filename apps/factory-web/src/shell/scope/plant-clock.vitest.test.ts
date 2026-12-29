import { describe, expect, it } from 'vitest'
import { plantDayOf, plantTimeZone, setPageTimeZone, setPlantTimeZone } from '../../lib/i18n/clock'
import { plantClockOf } from './scope-model'

const milan = { id: 'm', name: 'Milan', timeZone: 'Europe/Rome' }
const lahore = { id: 'l', name: 'Lahore', timeZone: 'Asia/Karachi' }

describe('the clock of the plant', () => {
  it('is the chosen plant’s; with none chosen the one they share; else nobody’s, and the page keeps its company’s', () => {
    expect(plantClockOf({ site: lahore, sites: [milan, lahore] })).toBe('Asia/Karachi')
    expect(plantClockOf({ site: null, sites: [lahore, { ...lahore, id: 'l2' }] })).toBe('Asia/Karachi')
    expect(plantClockOf({ site: null, sites: [milan, lahore] })).toBeUndefined()
    expect(plantClockOf({ site: null, sites: [] })).toBeUndefined()
  })

  it('gives the day a window about people or goods offers: at 21:00 in Italy it is the next day in Lahore', () => {
    const evening = new Date('2026-11-30T20:00:00.000Z')
    const browser = globalThis as unknown as { window?: unknown }
    const before = browser.window
    browser.window = {}
    try {
      setPageTimeZone('Europe/Rome')
      setPlantTimeZone('Asia/Karachi')
      expect([plantTimeZone(), plantDayOf(evening)]).toEqual(['Asia/Karachi', '2026-12-01'])
      setPlantTimeZone(undefined)
      expect([plantTimeZone(), plantDayOf(evening)]).toEqual(['Europe/Rome', '2026-11-30'])
    } finally {
      setPlantTimeZone(null)
      setPageTimeZone(null)
      if (before === undefined) delete browser.window
      else browser.window = before
    }
  })
})
