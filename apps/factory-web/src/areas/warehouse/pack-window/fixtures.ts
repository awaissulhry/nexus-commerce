import type { PackFacts } from './api'
import type { PackFor } from './model'

/** Made-up facts for the tests and the design review: a package of four pieces, and two orders nobody planned yet. */

const piece = (cellId: string, name: string, colour: string, size: string, order: string, quantity: number): PackFacts['pieces'][number] => ({ cellId, name, colour, size, order, quantity, released: quantity, picture: null })

export const FACTS: PackFacts = {
  shipment: { id: 'shipment-3', number: 'SH-0003', status: 'DRAFT', version: 4, packageId: 'package-3' },
  customer: { id: 'volta', name: 'Volta Riders' },
  orders: [{ id: 'order-0101', number: 'SEED-SO-0101' }],
  to: { name: 'Volta Riders', lines: '12 Rue Exemple', postcode: '00000', city: 'Seedlyon', country: 'FR' },
  warehouse: null,
  warehouses: [],
  pieces: [piece('jacket-L', 'Club jacket', 'black', 'L', 'SEED-SO-0101', 3), piece('gloves-M', 'Gloves', 'red', 'M', 'SEED-SO-0101', 1)],
  boxes: [],
  numbers: [],
  transport: { kind: 'COURIER', courierCode: null, courierName: 'Seed Parcel', trackingNumber: null },
  couriers: [{ code: null, name: 'Seed Parcel' }, { code: 'seed-express', name: 'Seed Express' }],
  labelFiles: [],
  note: { state: 'MADE', number: '158/2026' },
  notPaid: ['SEED-SO-0101'],
  packer: null,
  hold: null,
  printers: { labels: false, papers: false },
  may: { transport: true, leave: true, note: true },
}
export const facts = (more: Partial<PackFacts> = {}): PackFacts => ({ ...FACTS, ...more })

export const PACKAGE: PackFor = { kind: 'shipment', shipmentId: 'shipment-3', name: 'Package 3' }
export const ORDERS: PackFor & { kind: 'orders' } = {
  kind: 'orders',
  orders: [
    { id: 'order-0109', number: 'SEED-SO-0109', partyId: 'volta', lines: [{ workOrderSizeId: 'jacket-L', quantity: 2 }] },
    { id: 'order-0106', number: 'SEED-SO-0106', partyId: 'volta', lines: [{ workOrderSizeId: 'gloves-M', quantity: 12 }] },
  ],
}
export const NEW_FACTS: PackFacts = facts({ shipment: null, warehouses: [{ siteId: 'site-w', name: 'Seedport' }], notPaid: [] })
