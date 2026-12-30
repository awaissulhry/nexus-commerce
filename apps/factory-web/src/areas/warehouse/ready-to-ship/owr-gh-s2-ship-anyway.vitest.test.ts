import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-gh-s2-ship-anyway (glitch hunt 2026-12-07, research-S2.md row F6): "Ship the whole order" (a way pressed) and Ready to ship's
 * One shipment / Add to SH-… answered a stop the person may pass (409 override/*, e.g. overs SHIP_OVER_ORDERED) with the generic
 * "state" words and the API's English — no "Do it anyway…". Now each opens THE "Do it anyway…" window (lib/window-shell, as the new
 * shipment dialog does, owr-b-68) for the act pressed, and its press sends THAT act again with `override: { reason, codes }`. No DOM
 * in these tests (environment node): the containers are pinned in their source.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (lang: 'en' | 'it', file: string): Record<string, Record<string, string>> => JSON.parse(readFileSync(new URL(`../../../../messages/${lang}/${file}.json`, import.meta.url), 'utf8'))

describe('owr-gh-s2-ship-anyway — Ship the whole order', () => {
  const ways = read('../../sales/orders/record/shipments/ShipWholeOrderWindow.tsx')

  it('a passable stop opens "Do it anyway…" for the way pressed, never the generic state words', () => {
    expect(ways).toMatch(/catch \(error\) \{\n {6}const warnings = overrideWarningsOf\(error\)\n {6}if \(warnings\) \{\n {8}setAnyway\(\{ way, warnings, pieces: piecesSent\(body\.lines\), \.\.\.\(shipToAddressId \? \{ shipToAddressId \} : \{\}\) \}\)\n {8}return\n {6}\}/)
    expect(ways.indexOf('overrideWarningsOf(error)')).toBeLessThan(ways.indexOf('const said = writeProblem(error)'))
  })

  it('its press makes the same way again with the reason (a new request: the body names the override)', () => {
    expect(ways).toContain('const make = async (way: ShipWay, override?: OverrideInput, shipToAddressId?: string) => {')
    expect(ways).toContain('const body = { ...shipBodyOf({ order, others, choice: now }), ...(override ? { override } : {}), ...(shipToAddressId ? { shipToAddressId } : {}) }')
    expect(ways).toContain("act={{ words: s('new.create', { count: anyway?.pieces ?? 0 }), run: (override) => (anyway ? void make(anyway.way, override, anyway.shipToAddressId) : undefined), busy }}")
    expect(ways).toContain('<DoItAnywayWindow\n        open={anyway !== null}')
  })
})

describe('owr-gh-s2-ship-anyway — Ready to ship: One shipment and Add to SH-…', () => {
  const page = read('./ReadyToShipPage.tsx')

  it('One shipment: a passable stop opens "Do it anyway…" whose press creates it again with the reason', () => {
    expect(page).toContain('const oneShipment = async (override?: OverrideInput) => {')
    expect(page).toContain('const body = { ...made, ...(override ? { override } : {}) }')
    expect(page).toContain("setAnyway({ warnings, words: s('new.create', { count: pieces }), run: (again) => void oneShipment(again) })")
  })

  it('Add to SH-…: its own "Do it anyway…" (its own words), whose press adds the lines again with the reason — never a create', () => {
    expect(page).toContain('const addTo = async (shipmentId: string, override?: OverrideInput) => {')
    expect(page).toContain('await addLines(api, shipmentId, shipment.version, addLinesOf(rows, selection.orderIds), override)')
    expect(page).toContain("setAnyway({ warnings, words: r('act.addTo', { number }), run: (again) => void addTo(shipmentId, again) })")
  })

  it('both read the stop before the generic words, and the one window is drawn', () => {
    const tries = page.split('const warnings = overrideWarningsOf(error)')
    expect(tries).toHaveLength(3)
    expect(tries.slice(1).every((rest) => rest.indexOf('return') < rest.indexOf('const said = writeProblem(error)'))).toBe(true)
    expect(page).toContain("<DoItAnywayWindow open={anyway !== null} onClose={() => setAnyway(null)} warnings={anyway?.warnings ?? []} act={{ words: anyway?.words ?? '', run: (override) => anyway?.run(override), busy }} />")
  })

  it('the act words exist in both languages (shipments new.create, ready-to-ship act.addTo)', () => {
    for (const lang of ['en', 'it'] as const) {
      const shipments = words(lang, 'shipments')
      expect([shipments.new?.create_one, shipments.new?.create_other].every(Boolean), lang).toBe(true)
      expect(words(lang, 'ready-to-ship').act?.addTo, lang).toContain('{number}')
    }
  })
})
