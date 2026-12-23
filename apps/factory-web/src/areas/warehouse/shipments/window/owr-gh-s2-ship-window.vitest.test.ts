import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../lib/i18n/messages'

/**
 * owr-gh-s2-ship-window (glitch hunt 2026-12-07, research-S2.md F2 F3, both P1): the shipment window (the order's Shipments row "Ship it",
 * Ready to ship, the band).
 *   F2  Ship it on a DRAFT packs it first; when the ship then comes back warned (a payment due, a collection not complete), the window read
 *       nothing again: the next press packed the stale DRAFT at its old version (409 "changed meanwhile") and only the third press shipped.
 *       Now a warned answer reads the shipment again and tells the host.
 *   F3  Add for another order with overs (409 override/SHIP_OVER_ORDERED) fell back to the Ship act: "Do it anyway…" said "Mark handed
 *       over" and packed / shipped instead of adding. Now Add has its own "Do it anyway…", which resends the Add with the reason.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-gh-s2-ship-window: the window after a warned act', () => {
  const window = read('./ShipmentWindow.tsx')

  it('F2: a warned or passable answer reads the shipment again and tells the host, before the warning shows', () => {
    const start = window.indexOf('const atDoor = atTheDoor?.(error) ?? false')
    const reread = window.indexOf('if (atDoor || passable) {\n        onChanged?.()\n        void load()\n      }', start)
    expect(reread).toBeGreaterThan(start)
    expect(reread).toBeLessThan(window.indexOf('if (passable && again) setLeaving(', start))
  })

  it('F3: Add resends itself with the reason, under its own words — never the Ship fallback', () => {
    expect(window).toContain("void run((row) => addLines(api, row.id, row.version, [...order.cells], override), t('done.added', { count: order.pieces }), { words: t('more.add', { count: order.pieces }), run: (next) => addIt(next) })")
    expect(window).not.toContain("onAdd: (order: MoreOrder) => void run((row) => addLines(api, row.id, row.version, [...order.cells]), t('done.added', { count: order.pieces })),")
    // the API takes the reason on the Add (contract: shipments/contract.ts override)
    expect(read('../api.ts')).toContain('export function addLines(api: ApiClient, id: string, version: number, lines: { workOrderSizeId: string; quantity: number }[], override?: OverrideInput): Promise<Shipment> {')
  })

  it('the Add words exist in both languages', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale]['shipment-window']!
      expect(words['more.add_one'] ?? words['more.add'], `${locale} more.add`).toEqual(expect.any(String))
    }
  })
})
