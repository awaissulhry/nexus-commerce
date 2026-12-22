import { signedInFrame } from '../frame/fixtures'
import type { FrameModel } from '../frame/view/FloorFrameView'
import type { DepartmentLook } from '../basket/api'
import type { GiveRow, MaterialCall, WarehouseHome } from './api'

/** Made-up work, material and shelves of a made-up plant. No customer, no price, no person's name but the one who holds the phone. */

export const CUTTING: DepartmentLook = { id: 'd-2', number: 2, name: 'Cutting', shortName: 'Cutting', tone: 'orange', icon: 'scissors', nameI18n: { it: 'Taglio', ur: 'کٹنگ' } } as DepartmentLook
export const STITCHING: DepartmentLook = { id: 'd-4', number: 4, name: 'Stitching', shortName: 'Stitching', tone: 'cyan', icon: 'shirt', nameI18n: { it: 'Cucitura', ur: 'سلائی' } } as DepartmentLook

export const phoneFrame = (extra: Partial<FrameModel> = {}): FrameModel => ({ ...signedInFrame('tile.baskets', {}), phone: { nav: { tabs: ['home', 'scan', 'me'], bar: ['home', 'scan', 'me'], current: 'home', back: false }, person: 'worker-demo' }, ...extra })

export const give = (id: string, extra: Partial<GiveRow> = {}): GiveRow => ({ workOrderId: id, number: 'WO-DEMO-0042', product: 'Demo jacket', pieces: 12, basket: 'B-0042', to: CUTTING, due: '2026-12-22', things: 3, missing: [], nothingHere: false, ...extra })
export const call = (id: string, extra: Partial<MaterialCall> = {}): MaterialCall => ({ id, place: 'Stitching', department: STITCHING, reason: 'MATERIAL_SHORT', words: 'zip 60', quantity: null, sentAt: '2026-12-22T09:00:00.000Z', minutes: 4, coming: false, basket: 'B-0042', workOrderId: 'w-1', givenAt: null, ...extra })

export const NOTHING: WarehouseHome = { asOf: '2026-12-22T09:04:00.000Z', today: '2026-12-22', calls: [], give: { rows: [], more: 0 }, comesIn: { rows: [], later: 0 }, comesBack: 0, putAway: { tasks: [], more: false }, send: { boxes: 0, more: false }, count: { places: [], more: 0 }, unread: [] }
export const BUSY: WarehouseHome = {
  ...NOTHING,
  calls: [call('c-1')],
  give: {
    rows: [
      give('w-0', { basket: 'B-0050', things: 1, nothingHere: true, missing: [{ itemId: 'i-zip', name: 'Zip 60 cm', colour: 'red', quantity: '9.0000', uom: 'PCS' }] }),
      give('w-1', { missing: [{ itemId: 'i-lin', name: 'Lining', colour: null, quantity: '2.5000', uom: 'M' }] }),
      give('w-2', { basket: null, number: 'WO-DEMO-0043', to: null }),
    ],
    more: 0,
  },
  comesIn: { rows: [{ id: 'po-1', number: 'PO-DEMO-7', supplier: 'Demo Leather', due: '2026-12-21', late: true, things: 3, startedBefore: false }], later: 2 },
  comesBack: 1,
  putAway: { tasks: [{ id: 't-1', kind: 'PUT_AWAY', status: 'OPEN', source: null, item: { id: 'i-lin', code: 'LIN', name: 'Lining', baseUom: 'M' }, colour: { code: 'BLU', name: 'blue' }, lot: { id: 'l-1', code: 'LOT-1' }, hide: null, from: { id: 'p-1', code: 'IN', name: 'Goods in', kind: 'RECEIVING' }, to: { id: 'p-2', code: 'B-02', name: 'Rack', kind: 'BIN' }, quantity: '40', uom: 'M', dueAt: null, note: null, version: 1, createdAt: '2026-12-22T08:00:00.000Z', audience: 'ANYONE', mine: false }], more: false },
  send: { boxes: 2, more: false },
  count: { places: [{ countId: 'k-1', number: 'CNT-1', locationId: 'p-3', code: 'C-01', name: 'Shelf', things: 8 }], more: 0 },
}
