import { expect, it } from 'vitest'
import { packingListDocument, type PackingListInput } from './packing-list'

it('a packing list says the size as the shop writes it, and the lot and the serials exactly as they are', () => {
  const input = {
    number: 'SH-1', date: '2026-12-01', language: 'it', currency: 'EUR', shipTo: null,
    party: { name: 'Cliente Demo' },
    orders: [{ customerRef: '100_22', customerSeq: 1 }],
    parcels: [{ id: 'p', seq: 1, grossWeightKg: null }],
    lines: [{ parcelId: 'p', styleCode: 'DEMO_1', styleName: 'Calza Demo', colourway: 'FR_12', size: '39_42', quantity: 3, batchNumber: '24_118', serials: ['004_117'] }],
  } as unknown as PackingListInput
  const words = JSON.stringify(packingListDocument(input))
  for (const kept of ['100_22', 'FR_12', '24_118', '004_117', 'DEMO_1']) expect(words).toContain(kept)
  expect([words.includes('taglia 39-42'), words.includes('39_42')]).toEqual([true, false])
})
