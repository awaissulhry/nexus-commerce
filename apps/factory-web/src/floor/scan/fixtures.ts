import { formatScanId, tenantTag } from '@nexus/factory-domain/numbering/scan-id'
import { defineDesignScreen } from '../../lib/design/design-screen'
import { onFloor, signedInFrame } from '../frame/fixtures'
import type { CartonScanCard } from '../tasks/scan/result/carton/model'
import { basketHome } from '../basket/fixtures'
import type { HideCard, MachineCard, WorkOrderCard } from './scan-model'
import { ScanView, type RecentScan, type ScanViewModel } from './view/ScanView'

/**
 * SCR-024's cases: one field for every label, then the card of what was scanned. Made-up codes of a made-up tenant
 * (its tag from a fixed made-up id), made-up materials and orders; no money anywhere (the floor shows none).
 */

const TAG = tenantTag('0190f0e2-4c1d-7a3b-9e55-2f1c8d7a6b10')
const HIDE = formatScanId({ type: 'HIDE', tenantTag: TAG, ref: 4211 })
const BUNDLE = formatScanId({ type: 'BUNDLE', tenantTag: TAG, ref: 123 })
const LOT = formatScanId({ type: 'LOT', tenantTag: TAG, ref: 77 })
const OTHER = formatScanId({ type: 'HIDE', tenantTag: tenantTag('0190f0e2-0000-7000-8000-000000000001'), ref: 9 })
const AT = '2026-10-29T08:41:00.000Z'

const hide: HideCard = {
  kind: 'hide',
  code: HIDE,
  item: 'Pelle bovina pieno fiore 1,2 mm (demo)',
  colour: 'NERO',
  area: '52.40',
  areaUom: 'ft²',
  grade: 'A',
  thicknessMm: '1.2',
  shade: 'S2',
  state: 'PARTLY_CUT',
  lot: { code: 'LOT-DEMO-0007', qualityStatus: 'RELEASED', crViStatus: 'PASS', usable: true, words: null },
  onHand: [{ location: 'A1-CUT-01', quantity: '31.20' }],
  workOrders: ['WO-DEMO-0001'],
}
const workOrder: WorkOrderCard = {
  kind: 'workOrder',
  number: 'WO-DEMO-0001',
  batchNumber: 'B-26-041',
  status: 'IN_PROGRESS',
  style: 'GIA-01 · Giacca moto Demo',
  dueDate: '2026-11-06',
  pieces: 120,
  toCut: 46,
  sizesLeft: ['NERO 48', 'NERO 50', 'NERO 52'],
  colourways: ['NERO', 'MARRONE'],
}
/** B-W2b-387: a made-up carton of the Demo plant's shipment, closed "2 of 3" with its marks printed. */
const carton: CartonScanCard = {
  kind: 'carton',
  code: 'SH-DEMO-0012-2',
  shipmentNumber: 'SH-DEMO-0012',
  shipmentStatus: 'DRAFT',
  hold: null,
  seq: 2,
  numbered: { n: 2, of: 3 },
  cartons: 3,
  state: 'closed',
  packaging: { name: 'Cartone 60×40×40', kind: 'CARTON' },
  grossKg: '6.1000',
  netKg: '5.3000',
  garments: 6,
  contents: [
    { label: 'GIA-01 NERO 50', quantity: 2, batch: 'BT-DM-26-041', serials: 0 },
    { label: 'GIA-01 NERO 52', quantity: 3, batch: 'BT-DM-26-041', serials: 0 },
    { label: 'TUT-02 ROSSO 52', quantity: 1, batch: 'BT-DM-26-055', serials: 1 },
  ],
}

/** B-W2a-73: a made-up sewing machine of the Demo plant (its tag holds the asset number). */
const machine: MachineCard = {
  kind: 'machine',
  id: 'machine-demo-sew-21',
  code: 'DEMO-SEW-21',
  type: { code: 'LOCKSTITCH', labelIt: 'Lineare', labelEn: 'Lockstitch', labelI18n: {}, icon: 'needle' },
  makeModel: 'Demotex DT-8700',
  station: 'SEW-02 · Cucitura 2',
  line: 'L1',
  status: 'DOWN',
  statusSince: '2026-10-29T08:12:00.000Z',
  locked: false,
  openJob: { number: 'MJ-DEMO-0044', status: 'NEW' },
  openRequests: 1,
}
const recent: RecentScan[] = [
  { code: HIDE, type: 'hide', at: AT },
  { code: 'WO-DEMO-0001', type: 'workOrder', at: '2026-10-29T08:37:00.000Z' },
  { code: 'XYZ-1', type: null, at: '2026-10-29T08:30:00.000Z' },
]

const scan = (result: ScanViewModel['result'], extra: Partial<ScanViewModel> = {}): ScanViewModel => ({ frame: signedInFrame('scan.title'), result, recent: result ? recent : [], ...extra })

export const designScreen = defineDesignScreen<ScanViewModel>({
  screen: 'SCR-024',
  title: 'Scan anything',
  view: onFloor(ScanView),
  cases: [
    { id: 'empty', label: 'Ready to scan', model: scan(null), note: 'Scanner first (always listening), camera button, "Type a code".' },
    { id: 'hide', label: 'A hide', model: scan(hide, { canCut: true }), note: 'Lot status and Cr VI, where it is, the work orders it can be cut for. "Cut this hide" opens Cut a hide (SCR-094) with it.' },
    {
      id: 'hide-on-hold',
      label: 'A hide of a lot on hold',
      model: scan({ ...hide, state: 'FULL', lot: { ...hide.lot, qualityStatus: 'QUARANTINE', crViStatus: 'PENDING', usable: false, words: null }, workOrders: [] }),
    },
    { id: 'work-order', label: 'A work order', model: scan(workOrder, { canCut: true }), note: 'Style, batch, due date, size run left to cut; "Open at cutting" opens Cut a hide for it. Never a price or a cost.' },
    { id: 'design-page', label: 'A printed design page with several baskets', model: scan({ kind: 'page', number: 'WO-2026-03942', baskets: basketHome().here }), note: 'The code on a design page is its work order\'s number. One basket opens at once; of several the person taps the one in their hands: their own first, then this department\'s.' },
    { id: 'machine', label: 'A machine (B-W2a-73): status and open job; Report a problem', model: scan(machine, { canReport: true }), note: 'A free code is also tried as a machine tag (plant.report). "Report a problem" opens Machine problem (SCR-179) with the machine.' },
    { id: 'machine-locked', label: 'A machine locked as unsafe', model: scan({ ...machine, status: 'DO_NOT_USE', locked: true, openJob: { number: 'MJ-DEMO-0041', status: 'IN_PROGRESS' } }, { canReport: true }) },
    { id: 'machine-running', label: 'A running machine with nothing open', model: scan({ ...machine, status: 'RUNNING', openJob: null, openRequests: 0 }, { canReport: true }) },
    { id: 'machine-retired', label: 'A retired machine: Report held with the reason', model: scan({ ...machine, status: 'RETIRED', openJob: null, openRequests: 0 }, { canReport: true }) },
    // B-W2b-387 (design floor.scan "Carton (W2b)"): a carton by the code its marks carry.
    { id: 'carton', label: 'A carton (B-W2b-387): n of N, contents by size, its marks; Open in Pack', model: scan(carton, { canPack: true }), note: 'A free code shaped like a carton\'s marks is also asked as a carton (shipping.pack). Never a customer, an address, a serial or money. "Open its shipment in Pack" opens the bench with it.' },
    { id: 'carton-open', label: 'An open carton, its shipment on hold', model: scan({ ...carton, hold: 'CREDIT', numbered: null, state: 'open', seq: 3, packaging: null, grossKg: null, netKg: null, garments: 2, contents: [{ label: 'GIA-01 NERO 54', quantity: 2, batch: 'BT-DM-26-041', serials: 0 }] }, { canPack: true }) },
    { id: 'carton-shipped', label: 'A carton of a shipment that has left: Open in Pack held with the reason', model: scan({ ...carton, shipmentStatus: 'SHIPPED', state: 'labelled' }, { canPack: true }) },
    { id: 'carton-no-pack', label: 'A carton scanned by a worker who does not pack', model: scan({ kind: 'unknown', code: 'SH-DEMO-0012-2', reason: 'notFound' }), note: 'Fail closed: without shipping.pack the carton lookup is never asked; the code is tried as the free code it is.' },
    { id: 'location', label: 'A location', model: scan({ kind: 'location', code: 'A1-STORE-01', name: 'Magazzino pelli', locationKind: 'BIN', path: ['A1-STORE', 'A1-STORE-01'] }) },
    { id: 'bundle', label: 'A bundle (not on the tablet yet)', model: scan({ kind: 'notOnFloor', type: 'bundle', code: BUNDLE }), note: 'The bundles step adds its card; until then the label is named, nothing pretends.' },
    { id: 'lot', label: 'A lot (not on the tablet yet)', model: scan({ kind: 'notOnFloor', type: 'lot', code: LOT }) },
    // B-W2b-F17: a trolley's label away from the sewing line (Home there opens its receipt in Fabric cutting).
    { id: 'trolley', label: 'A trolley label (away from the sewing line)', model: scan({ kind: 'trolley', code: 'T-3' }), note: 'At a sewing station Home opens the line\'s receipt (Fabric cutting, B-W2b-121); here the card says where it is used.' },
    { id: 'no-permission', label: 'A type this role may not open', model: scan({ kind: 'noPermission', type: 'location', code: 'A1-STORE-01' }), note: 'Fail closed: the lookup is never asked.' },
    { id: 'other-factory', label: 'Another factory\'s label', model: scan({ kind: 'unknown', code: OTHER, reason: 'otherFactory' }) },
    { id: 'typo', label: 'A misread code', model: scan({ kind: 'unknown', code: 'HD-7K-0003RJ-X', reason: 'typo' }) },
    { id: 'not-found', label: 'Nothing found', model: scan({ kind: 'unknown', code: 'XYZ-1', reason: 'notFound' }) },
    { id: 'badge-refused', label: 'A badge that does not open this tablet', model: scan({ kind: 'unknown', code: '', reason: 'badge' }) },
    { id: 'loading', label: 'Looking it up', model: scan(null, { loading: HIDE, recent }) },
    { id: 'unavailable', label: 'Server not answering', model: scan({ kind: 'unavailable', code: HIDE }) },
    { id: 'held', label: 'Scans held by the worker notice', model: scan(null, { held: 'Read the notice first' }) },
  ],
})
