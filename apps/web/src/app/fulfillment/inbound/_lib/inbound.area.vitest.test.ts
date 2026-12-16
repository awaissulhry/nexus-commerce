/**
 * inbound area unit tests — P2-web.md §6 "Unit" (W0-T1 scaffold, Lane S). Each item is tested next to its framework-free
 * model; IN-15 replaced the todos with this map, which fails when a test it names is renamed or removed.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const INBOUND = join(__dirname, '..')

/** §6 item → [test file under inbound/, a test title in it]. */
const COVERED: Record<string, [string, string][]> = {
  'inboundParams: stage, late, trash, shipmentId, deleted (and the legacy keys)': [
    ['_lib/inboundParams.vitest.test.ts', 'reads the old InboundWorkspace keys and never writes them'],
    ['_lib/inboundParams.vitest.test.ts', "?shipment=&tab= opens it; the PO page\\'s old ?shipmentId= is the same id"],
  ],
  'receive model: a 409 retries with the new numbers, never books blind': [
    ['_receive/receiveModel.vitest.test.ts', '409 with conflicts = the line moved: the server sentence and the line it now stands at'],
    ['_receive/receiveModel.vitest.test.ts', 'a 409 after a lost answer: the receipts carry our keys → booked once, not "changed meanwhile"'],
  ],
  'receive model: one idempotency key per tap': [
    ['_receive/receiveModel.vitest.test.ts', 'a new tap gets a new key; the parts of one save share its key with their own suffix'],
  ],
  'receive model: over-receipt is said and held': [
    ['_receive/receiveModel.vitest.test.ts', '10 of 12 in, 5 counted = 3 over; asked every time, nothing booked before a choice'],
  ],
  'receive model: close short sums (expected = received + short)': [
    ['_closeShort/closeShortModel.vitest.test.ts', 'says the short lines, units and € at stake (exact conversion), euro first'],
  ],
  'BucketSplit sums: good + hold + failed + scrap = counted': [
    ['_receive/receiveModel.vitest.test.ts', 'Good is the rest of the count; Hold, Failed and Scrap keep what fits'],
  ],
  'QC buckets: release units = held + failed (B2)': [
    ['_window/windowModel.vitest.test.ts', 'Next: Decide n for held + failed, Receive n for units not here, Done'],
  ],
  'problem status words: Open = New + Acknowledged (RULINGS L2)': [
    ['_problems/problemsModel.vitest.test.ts', 'Open = New + Acknowledged everywhere; bars count open problems by reason and supplier'],
  ],
  'discrepancy sign follows the schema (B4)': [
    ['_window/windowB.vitest.test.ts', 'the schema sign in words (B4): positive = short, negative = over'],
    ['_receive/receiveModel.vitest.test.ts', 'the over-shipment problem follows the schema sign (−3 = 3 over)'],
  ],
  'FX: unit cost "to EUR" at the PO rate (B5)': [
    ['_window/windowModel.vitest.test.ts', 'shows the unit cost in EUR at the shipment rate, with the PO currency beside it'],
    ['_window/windowB.vitest.test.ts', 'rate words (B5: the rate is TO EUR) and how stock is costed'],
  ],
}

describe('inbound area (P2 §6)', () => {
  for (const [item, tests] of Object.entries(COVERED)) {
    it(item, () => {
      for (const [file, title] of tests) {
        const source = readFileSync(join(INBOUND, file), 'utf8')
        expect([file, source.includes(`it('${title}'`)]).toEqual([file, true])
      }
    })
  }
})
