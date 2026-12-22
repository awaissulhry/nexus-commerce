import type { MarkTemplateRow } from '../packaging/rules'
import type { MarkFacts } from './marks'

/**
 * The made-up box that Shipping › Box labels draws and "Print a test label" prints (box labels, 2026-12-22): one sample for both, so
 * the paper shows what the screen shows. No real shipment, customer or address.
 */

const garment = (size: string, quantity: number) => ({ styleCode: 'JKT-02', styleName: 'Racing jacket', colourwayCode: 'BLK', colourwayName: 'Black', size, quantity, batchNumber: 'SEED-B-14', originCountry: 'IT', range: ['S', 'M', 'L', 'XL'] })

export interface SampleMarks {
  /** Whose label it is; null: every customer's. */
  readonly customer: string | null
  /** sampleMarkValues of the label's rows. */
  readonly values: MarkFacts['values']
  readonly webOrigin?: string
  readonly signIn?: MarkFacts['signIn']
}

export const sampleMarkFacts = ({ customer, values, webOrigin = '', signIn = null }: SampleMarks): MarkFacts => ({
  sender: { name: 'Seed Factory', line1: 'Via Demo 9', postalCode: '20100', city: 'Milano', country: 'IT' },
  shipTo: { name: customer ?? 'Seed Customer One', line1: 'Via Demo 1', postalCode: '20100', city: 'Milano', country: 'IT' },
  customerOrder: 'SEED-PO-78, PO-81',
  orderNumber: 'SEED-1042',
  shipmentNumber: 'SH-48213',
  cartonNumber: 2,
  cartonCount: 3,
  contents: [garment('M', 4), garment('L', 6), garment('XL', 2)],
  grossWeightKg: '14.5',
  netWeightKg: '13.2',
  dimensionsCm: { length: '60', width: '40', height: '40' },
  values,
  webOrigin,
  signIn,
})

/** What stands for the values typed on each shipment, by row id: a season for a row named so, else `sample`. */
export const sampleMarkValues = (rows: readonly MarkTemplateRow[], sample: string): Record<string, string> =>
  Object.fromEntries(rows.flatMap((row) => (row.kind === 'OWN' && row.perShipment ? [[row.id, /season|stagione/i.test(row.name) ? 'SS27' : sample]] : [])))
