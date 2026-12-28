/**
 * A scan while no field has the focus: no letter of the code is a key of the page (06-11). On 25 December one such scan
 * bought a label: the "P" in "ZZ-06-PAN-S" was "Pack + print label".
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createScanGuard, KEY_PAUSE_MS } from './scanGuard'

/** What a page's keys and its scan box get of keys typed `gap` ms apart. A key runs when it stood alone for the pause. */
function typed(keys: string[], gap: number, start = 1_000) {
  const guard = createScanGuard()
  const steps = keys.map((key, i) => ({ key, at: start + i * gap, ...guard.key(key, start + i * gap) }))
  const letters = steps.filter((s) => s.key.length === 1)
  const ran = letters.filter((s) => !s.together && !steps.some((n) => n.at > s.at && n.at - s.at < KEY_PAUSE_MS && n.together)).map((s) => s.key)
  const enter = steps.find((s) => s.key === 'Enter')
  return { ran, codes: steps.flatMap((s) => (s.code ? [s.code] : [])), enterIsFree: enter ? !enter.together : null }
}
const scan = (code: string) => [...code, 'Enter']

describe('a scan without the focus in the scan box', () => {
  it('no letter is a key, the code comes whole, and Enter presses nothing', () => {
    expect(typed(scan('ZZ-06-PAN-S'), 8)).toEqual({ ran: [], codes: ['ZZ-06-PAN-S'], enterIsFree: false })
  })
  it('a code that starts with the key itself, and an EAN', () => {
    expect(typed(scan('PM-1'), 12)).toEqual({ ran: [], codes: ['PM-1'], enterIsFree: false })
    expect(typed(scan('8051234567890'), 5).codes).toEqual(['8051234567890'])
  })
  it('capital letters come with Shift: it changes nothing', () => {
    expect(typed(['Shift', 'P', 'Shift', 'A', 'Shift', 'N', 'Enter'], 6)).toEqual({ ran: [], codes: ['PAN'], enterIsFree: false })
  })
  it('a slow scanner (80 ms) is a scan too; slower than that no letter is a key either', () => {
    expect(typed(scan('PAN-S'), 80)).toEqual({ ran: [], codes: ['PAN-S'], enterIsFree: false })
    expect(typed(scan('PAN-S'), 180)).toEqual({ ran: [], codes: [], enterIsFree: false })
  })
})

describe('a person', () => {
  it('one key alone runs, with or without Shift', () => {
    expect(typed(['p'], 0).ran).toEqual(['p'])
    expect(typed(['Shift', 'P'], 30).ran).toEqual(['P'])
  })
  it('two keys with time between them both run; Enter later keeps its own meaning', () => {
    expect(typed(['s', 'p', 'Enter'], 600)).toEqual({ ran: ['s', 'p'], codes: [], enterIsFree: true })
  })
  it('after a field had the focus the letters start again', () => {
    const guard = createScanGuard()
    guard.key('p', 0)
    guard.reset()
    expect(guard.key('m', 20).together).toBe(false)
  })
})

describe('the pages where a letter spends money or sends a parcel', () => {
  // The run of a letter goes through the guard, or one scan beside the box presses it.
  const letterRuns = (path: string) => [...readFileSync(new URL(path, import.meta.url), 'utf8').matchAll(/\{ key: '([a-z/])', label: [^,]+, run: ([^\n]+)/g)].map((m) => ({ key: m[1], guarded: m[2].startsWith('alone(') }))
  it('the pack station: every key', () => {
    const keys = letterRuns('../_pack/PackStation.tsx')
    expect(keys.map((k) => k.key)).toEqual(['/', 's', 'p', 'm', 'h'])
    expect(keys.filter((k) => !k.guarded)).toEqual([])
  })
  it.each(['../shipments/_ship/ShipmentsScreen.tsx', '../_queue/ShipQueueClient.tsx', '../_pick/PickListScreen.tsx', '../end-of-day/_eod/EndOfDayScreen.tsx'])('%s: the whole list of keys goes through the guard', (path) => {
    expect(readFileSync(new URL(path, import.meta.url), 'utf8')).toMatch(/useGridShortcuts\(hostRef, aloneKeys\(alone, shortcuts\)/)
  })
})
