import type { Box, Boxes } from './api'

/** Made-up boxes for the design cases and the tests: a shipment of three boxes to a made-up brand, one of them received. */

const uid = (n: number): string => `0190f0e2-7b0c-7000-8000-${String(n).padStart(12, '0')}`
export const SAMPLE_SHIPMENT = uid(1)

const product = (styleCode: string, styleName: string, colour: string, sizes: Record<string, number>) => ({ styleCode, styleName, colour, sizes: Object.entries(sizes).map(([size, quantity]) => ({ size, quantity })) })

const box = (seq: number, contents: Box['contents'], received: Box['received'] = null): Box => ({
  parcelId: uid(10 + seq),
  seq,
  pieces: contents.flatMap((order) => order.products.flatMap((entry) => entry.sizes)).reduce((sum, cell) => sum + cell.quantity, 0),
  contents,
  received,
})

export const sampleReceipt = (at = '2026-12-22T13:02:00.000Z'): NonNullable<Box['received']> => ({ at, by: { name: 'Lia Cliente', factory: false } })

export function sampleBoxes(over: Partial<Boxes> = {}): Boxes {
  const boxes = over.boxes ?? [
    box(1, [{ order: 'PO-78', products: [product('JKT-02', 'Racing jacket', 'Black', { S: 5, M: 5 })] }], sampleReceipt()),
    box(2, [
      { order: 'PO-78', products: [product('JKT-02', 'Racing jacket', 'Black', { M: 4, L: 4 })] },
      { order: 'PO-81', products: [product('GLV-07', 'Summer glove', 'White', { '8': 2, '9': 2 })] },
    ]),
    box(3, [{ order: 'PO-81', products: [product('GLV-07', 'Summer glove', 'White', { '10': 6 })] }]),
  ]
  return { shipmentId: SAMPLE_SHIPMENT, state: 'ON_THE_WAY', boxes, received: boxes.filter((entry) => entry.received !== null).length, may: { receive: true, held: null, undoHeld: null }, ...over }
}

/** The same boxes with these received. */
/** As the office reads them: each with the code printed on it. */
export const withCodes = (boxes: Boxes): Boxes => ({ ...boxes, boxes: boxes.boxes.map((entry) => ({ ...entry, code: `SH-48213-${entry.seq}` })) })

export const withReceived = (boxes: Boxes, seqs: readonly number[]): Boxes => ({
  ...boxes,
  boxes: boxes.boxes.map((entry) => ({ ...entry, received: seqs.includes(entry.seq) ? (entry.received ?? sampleReceipt('2026-12-22T13:05:00.000Z')) : null })),
  received: seqs.length,
})

/** A box with more lines than a row shows at once. */
export const longBox = (seq: number): Box => box(seq, [{ order: 'PO-90', products: ['Black', 'White', 'Red', 'Blue', 'Green', 'Grey'].map((colour) => product('TEE-01', 'Team tee', colour, { S: 1, M: 2 })) }])
