/**
 * Inbound receive — every receive screen sends the total it set AND the total it saw, so the server can refuse a line
 * that moved meanwhile instead of losing another receiver's units or booking a negative from an older total.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { receiveLine } from './receive-line'

describe('receiveLine — the new total and the total the screen saw', () => {
  it('a count: the new total, with the total shown when the person set it', () => {
    expect(receiveLine('item-1', 5, 8)).toEqual({ itemId: 'item-1', quantityReceived: 8, expectedReceived: 5 })
  })

  it('a QC-only change keeps the shown total and still says it was seen (a stale one is refused, not booked down)', () => {
    expect(receiveLine('item-1', 3, 3)).toEqual({ itemId: 'item-1', quantityReceived: 3, expectedReceived: 3 })
  })

  it('a correction down from the current total is the person\'s own: it is sent, with the total they corrected', () => {
    expect(receiveLine('item-1', 5, 4)).toEqual({ itemId: 'item-1', quantityReceived: 4, expectedReceived: 5 })
  })
})

describe('🔴 the shipment window and the Receive desk both send the total they saw (IN-15: the old desk, mobile page and scan are gone)', () => {
  const window = readFileSync(join(__dirname, '..', '_window', 'windowModel.ts'), 'utf8')
  const desk = readFileSync(join(__dirname, 'receiveModel.ts'), 'utf8')

  it('each builds its line with the total it showed', () => {
    expect(window).toContain('let at = u.line.quantityReceived')
    expect(window).toContain('...receiveLine(u.line.id, seen, at)')
    expect(desk).toContain('quantityReceived: at + units, expectedReceived: at')
    expect(desk).toContain('quantityReceived: l.quantityExpected, expectedReceived: l.quantityReceived')
  })

  it('no screen sends a bare total', () => {
    for (const source of [window, desk]) expect(source).not.toMatch(/\bquantityReceived: (target|qty|cumulativeChanges)\b/)
  })
})
