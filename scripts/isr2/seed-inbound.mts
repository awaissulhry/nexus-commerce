#!/usr/bin/env -S npx tsx
/**
 * ISR v2 (local build only) — the INBOUND seed: the purchase orders, shipments, receipts, QC decisions, problems, files
 * and history the approved Inbound boards draw (design/isr-v2/inbound/*.dc.html). Ids `isr2_in_`. Made-up data only.
 *
 * SOURCE: canvas/inbound/FIXTURES.json (the one table: PO → supplier, shipments with lines) + the board generator's
 * per-shipment meta (in-a/idata.py META: stage, ETA, carrier, tracking, updated; in-a/window.py: PO-2026-0412 receipts,
 * costs in USD, files, history; in-c/inc.py + qc.py: QC lines, decided, problems). Board clock Mon 14 Dec 2026 10:42 Rome.
 * NOT here: stock levels, movements, lots in the Lot table (seed-stock), WorkOrders (seed-replenishment), FBAShipment rows.
 * Never IT-RCV-E2E (kept empty for the e2e receive specs). No Amazon FBA quantity is written: the one old FBA shipment is
 * an InboundShipment row (read only on the board) with an fbaShipmentId string, nothing else.
 *
 *   npx tsx scripts/isr2/seed-inbound.mts --url postgresql://postgres@127.0.0.1:55460/nexus_isr2_test --enc-key-file <f> --out <isr2-seed.json>
 */
import { BOARD_NOW, CATALOGUE, INBOUND_FIXTURES, SHIFT_MS, begin, fail, finish, ids, insert, mapBy, photo, purgePrefix, q, readJson, rome, WORKSPACE } from './lib.mts'

type Line = { sku: string; expected: number; received: number; good: number; held: number; failed: number; scrapped: number; unitCostCents?: number; lot?: string }
type Ship = { ref: string; supplier: string | null; warehouse: string; status: string; type?: string; trashed?: boolean; lines: Line[] }
const F = readJson<{ suppliers: Record<string, string>; po: Record<string, string>; products: Record<string, { type: string; unitCostCents: number }>; shipments: Record<string, Ship> }>(INBOUND_FIXTURES)
const CATALOGUE_BIN = new Map(readJson<{ products: Array<{ sku: string; bin: string }> }>(CATALOGUE).products.map((p) => [p.sku, p.bin]))
const NOW = new Date(BOARD_NOW + SHIFT_MS)
const DAY = 86_400_000
const nov = (d: number, hh = 12, mm = 0) => rome(d, hh, mm, 11)

// in-a/idata.py EXTRA: the one shipment the fixtures lack (own manufacturing, draft).
const SHIPS: Record<string, Ship> = {
  ...F.shipments,
  'MFG-2026-0091': { ref: 'MOSS trousers run 12', supplier: null, warehouse: 'IT-MAIN', status: 'DRAFT', type: 'MANUFACTURING', lines: [
    { sku: 'MOSS-PNT-GRN-30', expected: 24, received: 0, good: 0, held: 0, failed: 0, scrapped: 0, unitCostCents: 2490 },
    { sku: 'MOSS-PNT-GRN-32', expected: 24, received: 0, good: 0, held: 0, failed: 0, scrapped: 0, unitCostCents: 2490 }] },
}

/* ── per shipment: what idata.py META, window.py and the boards say (dates as Rome wall time) ─────────────────────────────
 * stage: the Arrivals stage the board draws it in. ref: META's shown reference (else the fixture's). eta: expectedAt.
 * confirmed: "supplier confirmed" ETA (PO ACKNOWLEDGED). arrived / closed / trashed: arrivedAt / closedAt / deletedAt.
 * recv: the day the passed units were received (receipts). statusAt: the final status change (history row). */
type Meta = {
  stage: 'expected' | 'transit' | 'receiving' | 'done' | 'trash'; ref?: string; eta: Date | null; confirmed?: boolean
  carrier?: string; tracking?: string; ownLink?: string; asn?: string; sent: Date; updated: Date; arrived?: Date; recv?: Date
  closed?: Date; trashed?: Date; statusAt?: Date; files: number; usd?: boolean
}
const META: Record<string, Meta> = {
  'PO-2026-0418': { stage: 'expected', eta: rome(9, 0, 0), sent: nov(18, 10), updated: rome(9, 18, 2), files: 0 },
  // "Today · supplier confirmed": late from the board clock on only if seeded after 23:00 Rome.
  'PO-2026-0421': { stage: 'expected', eta: rome(14, 23, 0), confirmed: true, carrier: 'GLS', tracking: '6280 1923 44', sent: nov(30, 10), updated: rome(14, 8, 12), files: 1 },
  'PO-2026-0420': { stage: 'expected', eta: rome(16, 0, 0), sent: rome(4, 10), updated: rome(11, 15, 30), files: 0 },
  'MFG-2026-0091': { stage: 'expected', eta: rome(18, 0, 0), sent: rome(12, 9, 5), updated: rome(12, 9, 5), files: 0 },
  'PO-2026-0398': { stage: 'transit', ref: 'DRG-INV-88120', eta: rome(11, 0, 0), confirmed: true, carrier: 'DHL', tracking: 'JD014600006281', asn: 'ASN-77188', sent: nov(26, 10), updated: rome(12, 6, 0), files: 2, usd: true },
  'PO-2026-0419': { stage: 'transit', eta: rome(17, 0, 0), confirmed: true, carrier: 'BRT', tracking: '0512 3390 1182', ownLink: 'https://track.example/brt/051233901182', sent: rome(1, 10), updated: rome(13, 17, 44), files: 1 },
  'PO-2026-0412': { stage: 'receiving', eta: rome(5, 0, 0), carrier: 'DHL', tracking: 'JD014600005972', sent: nov(21, 10), arrived: rome(9, 9, 31), updated: rome(14, 10, 41), statusAt: rome(9, 9, 31), files: 3, usd: true },
  'PO-2026-0402': { stage: 'receiving', ref: 'DRG-INV-88341', eta: null, carrier: 'DHL', tracking: 'JD014600006119', sent: nov(28, 10), arrived: rome(14, 8, 15), updated: rome(14, 8, 15), statusAt: rome(14, 8, 15), files: 1 },
  'PO-2026-0391': { stage: 'receiving', ref: 'MT-DDT-4471', eta: rome(10, 0, 0), confirmed: true, carrier: 'GLS', tracking: '6280 1877 02', sent: nov(20, 10), arrived: rome(10, 8, 30), recv: rome(10, 9, 10), updated: rome(11, 16, 20), statusAt: rome(10, 9, 10), files: 2 },
  'PO-2026-0405': { stage: 'done', ref: 'PKL-2611', eta: rome(2, 10), carrier: 'TNT', tracking: 'GE 4471 9920', sent: nov(5, 10), arrived: rome(2, 10, 0), recv: rome(8, 11, 30), updated: rome(8, 12, 10), statusAt: rome(8, 12, 10), files: 2 },
  'PO-2026-0369': { stage: 'done', ref: 'DRG-INV-87702', eta: rome(3, 9), carrier: 'DHL', tracking: 'JD014600004410', sent: nov(2, 10), arrived: rome(3, 9, 0), recv: rome(3, 10, 0), updated: rome(7, 10, 2), statusAt: rome(3, 17, 0), files: 2 },
  'PO-2026-0401': { stage: 'done', ref: 'DRG-INV-5490', eta: rome(2, 9), carrier: 'DHL', tracking: 'JD014600004102', sent: nov(10, 10), arrived: rome(2, 9, 0), recv: rome(2, 10, 0), updated: rome(2, 15, 40), statusAt: rome(2, 15, 40), files: 1 },
  'PO-2026-0366': { stage: 'done', ref: 'DRG-INV-5402', eta: nov(28, 9), carrier: 'DHL', tracking: 'JD014600003777', sent: nov(1, 10), arrived: nov(28, 9, 0), recv: nov(28, 10, 0), updated: nov(30, 9, 12), statusAt: nov(28, 16, 0), files: 1 },
  'MFG-2026-0087': { stage: 'done', eta: nov(26, 9), sent: nov(12, 9), arrived: nov(26, 9, 0), recv: nov(26, 10, 0), updated: nov(26, 17, 0), statusAt: nov(26, 17, 0), files: 0 },
  'PO-2026-0407': { stage: 'done', eta: rome(2, 9), carrier: 'GLS', tracking: '6280 1755 31', sent: nov(12, 10), arrived: rome(2, 9, 0), recv: rome(2, 10, 0), closed: rome(4, 11, 30), updated: rome(4, 11, 30), files: 1 },
  'PO-2026-0377': { stage: 'done', ref: 'PKL-2598', eta: rome(3, 9), carrier: 'TNT', tracking: 'GE 4402 1188', sent: nov(6, 10), arrived: rome(3, 9, 0), recv: rome(3, 14, 0), closed: rome(4, 9, 0), updated: rome(4, 9, 0), files: 2 },
  'PO-2026-0381': { stage: 'done', ref: 'MT-DDT-1102', eta: nov(29, 9), carrier: 'BRT', tracking: '0512 3301 0045', sent: nov(8, 10), arrived: nov(29, 9, 0), recv: nov(29, 10, 0), closed: rome(1, 14, 10), updated: rome(1, 14, 10), files: 1 },
  'PO-2026-0344': { stage: 'done', ref: 'MT-DDT-1050', eta: nov(20, 9), carrier: 'BRT', tracking: '0512 3290 7713', sent: nov(2, 10), arrived: nov(20, 9, 0), recv: nov(20, 10, 0), closed: nov(24, 12, 0), updated: nov(24, 12, 0), files: 0 },
  'PO-2026-0350': { stage: 'done', ref: 'PKL-0350', eta: nov(18, 9), carrier: 'TNT', tracking: 'GE 4380 0021', sent: nov(1, 9), arrived: nov(18, 9, 0), recv: nov(18, 10, 0), closed: nov(20, 10, 30), updated: nov(20, 10, 30), files: 2 },
  'PO-2026-0384': { stage: 'done', eta: nov(25, 0, 0), sent: nov(5, 10), updated: nov(19, 8, 44), statusAt: nov(19, 8, 44), files: 0 },
  'PO-2026-0399': { stage: 'trash', eta: rome(20, 0, 0), sent: rome(3, 10), trashed: rome(10, 11, 0), updated: rome(10, 11, 0), files: 0 },
  'PO-2026-0361': { stage: 'trash', ref: 'DRG-INV-86990', eta: nov(27, 0, 0), sent: nov(3, 10), arrived: nov(28, 9, 0), recv: nov(28, 10, 0), trashed: rome(2, 16, 5), updated: rome(2, 16, 5), statusAt: nov(28, 10, 0), files: 0 },
}
const USD_RATE = '0.9210'
// window.py COST / lib_in.py COST: PO-2026-0412 and PO-2026-0398 are in USD (the FX supplier, Dongguan Riders Gear Co.).
const USD_COST: Record<string, number> = { 'GALE-JKT-BLK-S': 4615, 'GALE-JKT-BLK-M': 4615, 'GALE-JKT-BLK-L': 4615, 'GALE-JKT-BLK-XL': 4615, 'XAVIA-GLV-RED-L': 1216, 'AIREON-HLM-WHT-58': 7383 }
const USD_EXTRAS = { shippingCostCents: 31000, customsCostCents: 9500, dutiesCostCents: 16235, insuranceCostCents: 2700 }

/* ── PO-2026-0412 receipts (window.py RCPT, the Receipts tab and the Receive desk log): 9 receipts, 56 units ────────────── */
// Bins as the boards draw them (I13 receipts, I20 desk: lib_in.py BIN).
const BIN_0412: Record<string, string> = { 'GALE-JKT-BLK-S': 'A-02-1', 'GALE-JKT-BLK-M': 'A-02-2', 'GALE-JKT-BLK-L': 'A-02-3', 'GALE-JKT-BLK-XL': 'A-02-4', 'XAVIA-GLV-RED-L': 'B-01-4', 'AIREON-HLM-WHT-58': 'C-03-1' }
const RCPT_0412: Array<[Date, string, string, number, 'PASS' | 'HOLD' | 'FAIL', string, string]> = [
  [rome(9, 9, 31), 'Luca Bianchi', 'GALE-JKT-BLK-S', 8, 'PASS', 'L26-1107', ''],
  [rome(9, 9, 44), 'Luca Bianchi', 'GALE-JKT-BLK-M', 9, 'PASS', 'L26-1107', ''],
  [rome(9, 9, 45), 'Luca Bianchi', 'GALE-JKT-BLK-M', 3, 'HOLD', 'L26-1107', 'zips stiff'],
  [rome(9, 10, 2), 'Luca Bianchi', 'GALE-JKT-BLK-L', 7, 'PASS', 'L26-1107', ''],
  [rome(9, 10, 3), 'Luca Bianchi', 'GALE-JKT-BLK-L', 2, 'HOLD', 'L26-1107', 'seam check'],
  [rome(9, 10, 3), 'Luca Bianchi', 'GALE-JKT-BLK-L', 1, 'FAIL', 'L26-1107', 'left sleeve seam open · 2 photos'],
  [rome(9, 10, 20), 'Sara Conti', 'XAVIA-GLV-RED-L', 10, 'PASS', 'L26-0988', ''],
  [rome(9, 10, 31), 'Sara Conti', 'AIREON-HLM-WHT-58', 10, 'PASS', 'AH-5812', 'expiry 31 Dec 2031'],
  [rome(14, 10, 41), 'Luca Bianchi', 'GALE-JKT-BLK-XL', 6, 'PASS', 'L26-1107', ''],
]
const EXPIRY: Record<string, Date> = { 'PO-2026-0412|AIREON-HLM-WHT-58': new Date(Date.UTC(2031, 11, 31)) }

/* ── QC lines waiting (in-c/inc.py QC): since = the first HOLD / FAIL receipt (the API's held age) ─────────────────────── */
const QC: Record<string, { since: Date; note: string; photos: number; lot?: string; bin?: string | null; by: string }> = {
  'PO-2026-0405|GALE-JKT-GRY-L': { since: rome(2, 11, 0), note: 'Colour off vs sample, waiting for supplier', photos: 3, bin: 'OVF-B-01', by: 'Sara M.' },
  'PO-2026-0412|GALE-JKT-BLK-M': { since: rome(9, 9, 45), note: 'Zips stiff on 3, check with supplier', photos: 2, bin: 'A-02-2', by: 'Luca B.' },
  'PO-2026-0412|GALE-JKT-BLK-L': { since: rome(9, 10, 3), note: 'Left sleeve seam open on 1', photos: 3, bin: 'A-02-3', by: 'Luca B.' },
  'PO-2026-0391|AIREON-HLM-WHT-58': { since: rome(10, 9, 10), note: 'Visor scratch', photos: 1, lot: 'H58-0925', bin: 'C-02-1', by: 'Sara M.' },
  'PO-2026-0391|AIREON-HLM-BLK-60': { since: rome(10, 9, 10), note: 'Shell cracked in the box', photos: 2, lot: 'H60-0925', bin: 'C-02-4', by: 'Sara M.' },
  'PO-2026-0369|XAVIA-GLV-RED-L': { since: rome(8, 10, 0), note: 'Palm stitching open on 4 pairs', photos: 2, lot: 'G-0412', bin: 'D-01-2', by: 'Luca B.' },
  'PO-2026-0369|XAVIA-GLV-BLK-M': { since: rome(8, 10, 0), note: 'Velcro missing', photos: 1, lot: 'G-0412', bin: 'D-01-3', by: 'Luca B.' },
  'MFG-2026-0087|MOSS-PNT-GRN-32': { since: rome(12, 10, 0), note: 'Hem not finished', photos: 1, lot: 'B87', bin: null, by: 'Luca B.' },
}

/* ── QC decided (in-c/qc.py DECIDED), skipping GALE-GLV-BLK-L on PO-2026-0401: no such line in FIXTURES ────────────────── */
const DECIDED: Array<{ ship: string; sku: string; action: 'RELEASE' | 'SCRAP'; from: 'HELD' | 'FAILED' | 'PASSED'; qty: number; reason: string; by: string; at: Date; held?: Date }> = [
  { ship: 'PO-2026-0401', sku: 'GALE-JKT-BLK-M', action: 'RELEASE', from: 'HELD', qty: 2, reason: 'Zips fine after a second check', by: 'Sara M.', at: rome(14, 9, 15) },
  { ship: 'PO-2026-0369', sku: 'XAVIA-GLV-RED-M', action: 'SCRAP', from: 'FAILED', qty: 2, reason: 'Torn palm, not sellable', by: 'Luca B.', at: rome(11, 16, 20) },
  { ship: 'PO-2026-0391', sku: 'AIREON-HLM-WHT-56', action: 'SCRAP', from: 'PASSED', qty: 1, reason: 'Found cracked on the shelf', by: 'Sara M.', at: rome(10, 12, 5) },
  { ship: 'PO-2026-0381', sku: 'MOSS-JKT-OLV-M', action: 'RELEASE', from: 'HELD', qty: 4, reason: 'Labels re-sewn by the supplier', by: 'Luca B.', at: rome(9, 11, 40) },
  { ship: 'PO-2026-0377', sku: 'XAVIA-GLV-BLK-M', action: 'SCRAP', from: 'FAILED', qty: 1, reason: 'Wet carton, leather stained', by: 'Sara M.', at: rome(4, 10, 12) },
  { ship: 'PO-2026-0377', sku: 'XAVIA-GLV-RED-L', action: 'SCRAP', from: 'FAILED', qty: 2, reason: 'Seams torn on 2 pairs', by: 'Sara M.', at: rome(3, 15, 10) },
]

/* ── problems (in-c/inc.py PROBS): 6 open (4 new + 2 acknowledged), 1 disputed, 5 closed. Cost in the shipment's currency ── */
type Prob = { key: string; ship: string; sku: string | null; code: string; desc: string; exp: string; act: string; qty: number | null; cost: number | null
  status: string; rep: Date; by: string; photos: number; ack?: Date; resolved?: Date; note?: string }
const PROBS: Prob[] = [
  { key: 'p1', ship: 'PO-2026-0412', sku: 'GALE-JKT-BLK-L', code: 'QUALITY_ISSUE', desc: 'Left sleeve seam open', exp: 'Expected good', act: '1 failed', qty: 1, cost: 1 * USD_COST['GALE-JKT-BLK-L'], status: 'REPORTED', rep: rome(9, 10, 5), by: 'Luca B.', photos: 2 },
  { key: 'p3', ship: 'PO-2026-0381', sku: 'MOSS-PNT-GRN-32', code: 'WRONG_ITEM', desc: 'Wrong size sent', exp: 'Size 32', act: 'Size 34', qty: 3, cost: null, status: 'REPORTED', rep: nov(29, 11, 5), by: 'Luca B.', photos: 1 },
  { key: 'p4', ship: 'PO-2026-0418', sku: null, code: 'COST_VARIANCE', desc: 'Invoice above the PO', exp: '€6,720.00', act: '€7,629.40', qty: null, cost: 90940, status: 'REPORTED', rep: rome(5, 14, 30), by: 'Sara M.', photos: 0 },
  { key: 'p12', ship: 'PO-2026-0398', sku: null, code: 'LATE_ARRIVAL', desc: 'Not arrived 2 days after the ETA', exp: 'ETA 11 Dec', act: 'Not arrived', qty: null, cost: null, status: 'REPORTED', rep: rome(13, 18, 0), by: 'Nexus · late check', photos: 0 },
  { key: 'p5', ship: 'PO-2026-0412', sku: 'GALE-JKT-BLK-XL', code: 'SHORT_SHIP', desc: 'Packing list says 8, the carton had 6', exp: 'Expected 8', act: 'Received 6', qty: 2, cost: 2 * USD_COST['GALE-JKT-BLK-XL'], status: 'ACKNOWLEDGED', rep: rome(9, 10, 40), by: 'Sara C.', photos: 0, ack: rome(10, 9, 0) },
  { key: 'p8', ship: 'PO-2026-0381', sku: 'MOSS-JKT-OLV-L', code: 'SHORT_SHIP', desc: 'Closed short: rest cancelled by supplier', exp: 'Expected 25', act: 'Received 20', qty: 5, cost: 19450, status: 'ACKNOWLEDGED', rep: nov(30, 9, 44), by: 'Luca B.', photos: 0, ack: rome(1, 10, 0) },
  { key: 'p9', ship: 'PO-2026-0366', sku: 'AIREON-HLM-BLK-56', code: 'QUALITY_ISSUE', desc: 'Paint flaw on the shell', exp: 'Expected good', act: '4 flawed', qty: 4, cost: 27200, status: 'DISPUTED', rep: nov(27, 13, 15), by: 'Sara M.', photos: 4, note: 'Supplier says the paint is within spec; asked for their spec sheet' },
  { key: 'p2', ship: 'PO-2026-0377', sku: 'XAVIA-GLV-RED-L', code: 'DAMAGED', desc: 'Seams torn on 2 pairs', exp: 'Expected good', act: '2 torn', qty: 2, cost: 2240, status: 'RESOLVED', rep: rome(3, 15, 10), by: 'Sara M.', photos: 3, resolved: rome(9, 12, 0), note: 'Credit note CN-2231 received' },
  { key: 'p6', ship: 'PO-2026-0401', sku: 'GALE-JKT-BLK-L', code: 'OVER_SHIP', desc: '2 more than ordered', exp: 'Expected 20', act: 'Received 22', qty: -2, cost: null, status: 'RESOLVED', rep: rome(4, 11, 20), by: 'Luca B.', photos: 0, resolved: rome(7, 12, 0), note: 'Kept; supplier invoiced the 2 extra' },
  { key: 'p7', ship: 'PO-2026-0377', sku: 'XAVIA-GLV-BLK-M', code: 'DAMAGED', desc: 'Wet carton, leather stained', exp: 'Expected good', act: '1 stained', qty: 1, cost: 1120, status: 'WAIVED', rep: rome(3, 15, 2), by: 'Sara M.', photos: 2, resolved: rome(5, 12, 0), note: 'Under €50, no claim' },
  { key: 'p10', ship: 'PO-2026-0350', sku: 'XAVIA-GLV-BLK-S', code: 'SHORT_SHIP', desc: 'Closed short: supplier short', exp: 'Expected 30', act: 'Received 26', qty: 4, cost: 4480, status: 'RESOLVED', rep: nov(24, 10, 0), by: 'Luca B.', photos: 0, resolved: rome(2, 12, 0), note: 'Credit note CN-2211' },
  { key: 'p11', ship: 'PO-2026-0344', sku: null, code: 'OTHER', desc: 'Packing list missing', exp: 'Packing list', act: 'None in the cartons', qty: null, cost: null, status: 'WAIVED', rep: nov(20, 8, 30), by: 'Sara M.', photos: 0, resolved: nov(21, 12, 0), note: 'Sent by e-mail later' },
]

/* ── files (window.py i16 for PO-2026-0412; a count per shipment from META for the rest) ─────────────────────────────────── */
const FILES_0412 = [
  { kind: 'INVOICE', filename: 'DRG-INV-88119.pdf', url: 'https://drive.example/isr2/DRG-INV-88119.pdf', by: 'Sara Conti', at: rome(8, 15, 0), type: 'application/pdf' },
  { kind: 'PACKING', filename: 'packing-list-0412.pdf', url: 'https://drive.example/isr2/pl-0412.pdf', by: 'Sara Conti', at: rome(9, 9, 20), type: 'application/pdf' },
  { kind: 'PHOTO', filename: 'BLK-L zip broken.jpg', url: 'https://images.example/isr2/blk-l-zip.jpg', by: 'Luca Bianchi', at: rome(9, 10, 4), type: 'image/jpeg' },
]

/* ── the old FBA shipment (I18WindowOldFba): read only, closed 2 Oct, no PO, no receipts, no Amazon quantity ─────────────── */
const OLD_FBA = { ref: 'FBA15JX02', sku: 'GALE-JKT-BLK-M', qty: 48, created: rome(20, 10, 0, 9), arrived: rome(28, 12, 0, 9), closed: rome(2, 12, 0, 10) }

/* ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════ */
await begin()
const TABLES = ['AuditLog', 'InboundQcAction', 'InboundReceipt', 'InboundDiscrepancy', 'InboundShipmentAttachment', 'InboundShipmentItem', 'InboundShipment', 'PurchaseOrderItem', 'PurchaseOrder']
for (const t of TABLES) await purgePrefix(t, 'isr2_in_')
const id = ids('in')

const productId = await mapBy('Product', 'sku', `id LIKE 'isr2\\_b\\_product\\_%'`)
const pid = (sku: string) => productId.get(sku) ?? fail(`base product ${sku} missing (run seed-base first)`)
const warehouseId = (code: string) => {
  if (code === 'IT-RCV-E2E') fail('IT-RCV-E2E stays empty for the e2e specs')
  return `isr2_b_wh_${code.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`
}
for (const code of ['IT-MAIN', 'IT-OVF']) {
  if (!(await q(`SELECT 1 FROM "Warehouse" WHERE id = $1`, [warehouseId(code)])).rowCount) fail(`base warehouse ${code} missing (run seed-base first)`)
}
const supplierId = (key: string | null) => (key ? `isr2_b_sup_${key.toLowerCase()}` : null)
// Bins on receipts: the board's bin (QC / BIN_0412), else the base catalogue bin (IT-MAIN); every one exists in base.
const binOf = (sku: string, wh: string) => (wh === 'IT-MAIN' ? CATALOGUE_BIN.get(sku) ?? null : null)
const typeOf = (sku: string) => F.products[sku]?.type ?? 'jacket'
const audit = (entityId: string, action: string, at: Date, before: unknown, after: unknown, metadata: unknown, userId: string | null = null) =>
  insert('AuditLog', { id: id.next('audit'), userId, entityType: 'InboundShipment', entityId, action, before, after, metadata, createdAt: at })

const shipIds: Record<string, string> = {}
const itemIds: Record<string, string> = {}
const poIds: Record<string, string> = {}

for (const [key, s] of Object.entries(SHIPS)) {
  const m = META[key] ?? fail(`no board meta for ${key}`)
  const isPo = key.startsWith('PO-')
  const usd = !!m.usd
  const unitCost = (l: Line) => (usd ? USD_COST[l.sku] : l.unitCostCents ?? F.products[l.sku]?.unitCostCents ?? 0)
  const wh = warehouseId(s.warehouse)
  const closedShort = s.status === 'CLOSED' && s.lines.some((l) => l.received < l.expected)

  /* the PO */
  let poId: string | null = null
  if (isPo) {
    if (F.po[key] !== s.supplier) fail(`${key}: supplier ${s.supplier} ≠ po table ${F.po[key]}`)
    poId = id.of('po', key)
    poIds[key] = poId
    const poStatus = s.status === 'CANCELLED' ? 'CANCELLED'
      : ['RECEIVED', 'CLOSED'].includes(s.status) ? 'RECEIVED'
      : s.status === 'PARTIALLY_RECEIVED' ? 'PARTIAL'
      : m.confirmed ? 'ACKNOWLEDGED' : 'SUBMITTED'
    await insert('PurchaseOrder', {
      id: poId, poNumber: key, supplierId: supplierId(s.supplier), warehouseId: wh, status: poStatus, expectedDeliveryDate: m.eta,
      totalCents: s.lines.reduce((a, l) => a + l.expected * unitCost(l), 0), currencyCode: usd ? 'USD' : 'EUR', createdBy: 'Sara Conti',
      submittedAt: m.sent, submittedByUserId: null, acknowledgedAt: m.confirmed ? new Date(m.sent.getTime() + DAY) : null,
      supplierConfirmedDeliveryDate: m.confirmed ? m.eta : null, supplierConfirmedAt: m.confirmed ? new Date(m.sent.getTime() + DAY) : null,
      cancelledAt: s.status === 'CANCELLED' ? m.updated : null, cancelledReason: s.status === 'CANCELLED' ? 'Supplier could not make the run' : null,
      deletedAt: m.trashed ?? null, createdAt: new Date(m.sent.getTime() - DAY), updatedAt: m.updated,
    })
    for (const [i, l] of s.lines.entries()) {
      await insert('PurchaseOrderItem', {
        id: `${poId}_l${i + 1}`, purchaseOrderId: poId, productId: pid(l.sku), sku: l.sku, quantityOrdered: l.expected,
        quantityReceived: l.received, quantityCancelled: s.status === 'CLOSED' ? Math.max(0, l.expected - l.received) : 0,
        unitCostCents: unitCost(l), lineOrder: i,
      })
    }
  }

  /* the shipment */
  const sid = id.of('ship', key)
  shipIds[key] = sid
  await insert('InboundShipment', {
    id: sid, type: s.type ?? 'SUPPLIER', status: s.status, reference: m.ref ?? s.ref, warehouseId: wh, purchaseOrderId: poId,
    asnNumber: m.asn ?? null, expectedAt: m.eta, arrivedAt: m.arrived ?? null, closedAt: m.closed ?? null,
    carrierCode: m.carrier ?? null, trackingNumber: m.tracking ?? null, trackingUrl: m.ownLink ?? null,
    currencyCode: usd ? 'USD' : 'EUR', exchangeRate: usd ? USD_RATE : null, ...(key === 'PO-2026-0412' ? USD_EXTRAS : {}),
    notes: closedShort ? 'Closed short' : null, version: key === 'PO-2026-0412' ? 5 : 1, createdById: null,
    receivedById: m.recv || m.arrived ? 'Luca Bianchi' : null, deletedAt: m.trashed ?? null, createdAt: m.sent, updatedAt: m.updated,
  })

  /* lines, receipts, QC actions */
  for (const [i, l] of s.lines.entries()) {
    if (l.good + l.held + l.failed + l.scrapped !== l.received) fail(`${key} ${l.sku}: buckets do not add up to received`)
    const lineKey = `${key}|${l.sku}`
    const qc = QC[lineKey]
    const lot = l.lot ?? qc?.lot ?? null
    const iid = `${sid}_l${i + 1}`
    itemIds[lineKey] = iid
    const passed = l.good
    await insert('InboundShipmentItem', {
      id: iid, inboundShipmentId: sid, productId: pid(l.sku), sku: l.sku, quantityExpected: l.expected, quantityReceived: l.received,
      quantityPassed: passed, quantityHeld: l.held, quantityFailed: l.failed, quantityScrapped: l.scrapped,
      qcStatus: l.held > 0 ? 'HOLD' : l.failed > 0 ? 'FAIL' : passed > 0 ? 'PASS' : l.scrapped > 0 ? 'SCRAPPED' : null,
      qcNotes: qc?.note ?? null, purchaseOrderItemId: poId ? `${poId}_l${i + 1}` : null, unitCostCents: unitCost(l), costVarianceCents: null,
      photoUrls: Array.from({ length: qc?.photos ?? 0 }, () => photo(typeOf(l.sku))), lotNumber: lot, expiryDate: EXPIRY[lineKey] ?? null,
    })

    const bin = qc && qc.bin !== undefined ? qc.bin : binOf(l.sku, s.warehouse)
    const receipt = (quantity: number, qcStatus: string, at: Date, by: string, notes: string | null = null, binCode = bin, lotNumber = lot) =>
      insert('InboundReceipt', {
        id: id.next('rcpt'), inboundShipmentItemId: iid, quantity, qcStatus, qcNotes: qcStatus === 'PASS' ? null : notes, notes,
        receivedBy: by, receivedAt: at, lotNumber, expiresAt: EXPIRY[lineKey] ?? null, binCode, stockMovementId: null,
      })
    if (key === 'PO-2026-0412') {
      for (const [at, by, sku, n, st, rl, note] of RCPT_0412.filter((r) => r[2] === l.sku)) await receipt(n, st, at, by, note || null, BIN_0412[sku], rl)
    } else if (l.received > 0) {
      // The buckets the receive put the units in: decided units count where they came from.
      const dec = DECIDED.filter((d) => d.ship === key && d.sku === l.sku)
      const fromHeld = dec.filter((d) => d.from === 'HELD').reduce((a, d) => a + d.qty, 0)
      const fromFailed = dec.filter((d) => d.from === 'FAILED').reduce((a, d) => a + d.qty, 0)
      const fromPassed = dec.filter((d) => d.from === 'PASSED').reduce((a, d) => a + d.qty, 0)
      const pass = passed - (dec.filter((d) => d.action === 'RELEASE').reduce((a, d) => a + d.qty, 0)) + fromPassed
      const hold = l.held + fromHeld
      const failN = l.failed + fromFailed
      if (pass + hold + failN !== l.received) fail(`${key} ${l.sku}: receipts ${pass}+${hold}+${failN} ≠ received ${l.received}`)
      const recvAt = m.recv ?? m.arrived ?? fail(`${key}: received units without a receive date`)
      const qcAt = qc?.since ?? recvAt
      const by = qc?.by ?? 'Luca Bianchi'
      if (pass) await receipt(pass, 'PASS', recvAt, by)
      if (hold) await receipt(hold, 'HOLD', fromHeld && !l.held ? recvAt : qcAt, by, qc?.note ?? 'On hold at receiving')
      if (failN) await receipt(failN, 'FAIL', fromFailed && !l.failed ? recvAt : qcAt, by, qc?.note ?? 'Failed at receiving')
    }
    for (const d of DECIDED.filter((x) => x.ship === key && x.sku === l.sku)) {
      await insert('InboundQcAction', { id: id.next('qc'), inboundShipmentItemId: iid, action: d.action, fromBucket: d.from, quantity: d.qty,
        reason: d.reason, idempotencyKey: null, stockMovementId: null, actor: d.by, createdAt: d.at })
    }
  }

  /* files */
  const files = key === 'PO-2026-0412' ? FILES_0412 : Array.from({ length: m.files }, (_, i) => ({
    kind: i === 0 ? 'INVOICE' : 'PACKING', filename: `${i === 0 ? 'invoice' : 'packing-list'}-${key.slice(-4)}.pdf`,
    url: `https://drive.example/isr2/${key.toLowerCase()}-${i + 1}.pdf`, by: 'Sara Conti', at: m.arrived ?? m.sent, type: 'application/pdf' }))
  if (files.length !== m.files) fail(`${key}: ${files.length} files, board says ${m.files}`)
  for (const f of files) {
    await insert('InboundShipmentAttachment', { id: id.next('file'), inboundShipmentId: sid, kind: f.kind, url: f.url, filename: f.filename,
      contentType: f.type, sizeBytes: 182_000, uploadedBy: f.by, uploadedAt: f.at })
  }

  /* history (AuditLog, the rows readStatusHistory reads) */
  if (s.status !== 'DRAFT') await audit(sid, 'status', m.sent, { status: 'DRAFT' }, { status: 'SUBMITTED' }, { source: 'auto', reason: `${isPo ? 'PO sent' : 'Planned'}` })
  if (key === 'PO-2026-0412') {
    const xl = itemIds['PO-2026-0412|GALE-JKT-BLK-XL']
    await audit(sid, 'expected-qty', rome(2, 11, 0), { itemId: xl, sku: 'GALE-JKT-BLK-XL', quantityExpected: 10 }, { itemId: xl, sku: 'GALE-JKT-BLK-XL', quantityExpected: 8 }, { source: 'page' })
    await audit(sid, 'details', rome(4, 16, 10), { expectedAt: rome(3, 0, 0).toISOString() }, { expectedAt: rome(5, 0, 0).toISOString() }, { source: 'page' })
  }
  const pre = s.status === 'IN_TRANSIT' || s.status === 'SUBMITTED' ? null : s.status === 'ARRIVED' || s.status === 'CANCELLED' ? 'SUBMITTED' : m.arrived ? 'ARRIVED' : 'SUBMITTED'
  if (s.status === 'IN_TRANSIT') await audit(sid, 'status', new Date(m.sent.getTime() + 5 * DAY), { status: 'SUBMITTED' }, { status: 'IN_TRANSIT' }, { source: 'transition' })
  if (m.arrived && s.status !== 'ARRIVED') await audit(sid, 'status', m.arrived, { status: 'SUBMITTED' }, { status: 'ARRIVED' }, { source: 'transition' })
  if (pre) await audit(sid, 'status', m.closed ?? m.statusAt ?? m.updated, { status: pre }, { status: s.status },
    { source: s.status === 'CLOSED' ? 'close' : s.status === 'CANCELLED' ? 'transition' : 'auto', ...(closedShort ? { reason: 'Supplier will not send the rest' } : {}) })
  if (m.trashed) await audit(sid, 'soft-delete', m.trashed, { deletedAt: null }, { deletedAt: m.trashed.toISOString() }, { source: 'inbound-bulk' })
}

/* problems */
const probIds: Record<string, string> = {}
for (const p of PROBS) {
  const sid = shipIds[p.ship] ?? fail(`problem ${p.key}: no shipment ${p.ship}`)
  const iid = p.sku ? (itemIds[`${p.ship}|${p.sku}`] ?? fail(`problem ${p.key}: no line ${p.sku} on ${p.ship}`)) : null
  probIds[p.key] = id.of('prob', p.key)
  await insert('InboundDiscrepancy', {
    id: probIds[p.key], inboundShipmentId: sid, inboundShipmentItemId: iid, reasonCode: p.code, expectedValue: p.exp, actualValue: p.act,
    quantityImpact: p.qty, costImpactCents: p.cost, description: p.desc, photoUrls: Array.from({ length: p.photos }, () => photo(p.sku ? typeOf(p.sku) : 'bag')),
    status: p.status, reportedAt: p.rep, reportedBy: p.by, acknowledgedAt: p.ack ?? null, resolvedAt: p.resolved ?? null, resolutionNotes: p.note ?? null,
  })
}

/* the old FBA shipment */
const fbaId = id.of('ship', OLD_FBA.ref)
await insert('InboundShipment', {
  id: fbaId, type: 'FBA', status: 'CLOSED', reference: OLD_FBA.ref, fbaShipmentId: OLD_FBA.ref, warehouseId: warehouseId('IT-MAIN'),
  expectedAt: OLD_FBA.arrived, arrivedAt: OLD_FBA.arrived, closedAt: OLD_FBA.closed, currencyCode: 'EUR', createdAt: OLD_FBA.created, updatedAt: OLD_FBA.closed,
})
await insert('InboundShipmentItem', { id: `${fbaId}_l1`, inboundShipmentId: fbaId, productId: pid(OLD_FBA.sku), sku: OLD_FBA.sku, quantityExpected: OLD_FBA.qty,
  quantityReceived: OLD_FBA.qty, quantityPassed: OLD_FBA.qty, qcStatus: 'PASS', unitCostCents: F.products[OLD_FBA.sku].unitCostCents })
await audit(fbaId, 'status', OLD_FBA.closed, { status: 'RECEIVED' }, { status: 'CLOSED' }, { source: 'close' })

/* ── counts, read back from the database (the business's rows, as the screens read them; "now" = the board clock) ─────── */
const one = async (sql: string, params: unknown[] = []) => (await q(sql, [WORKSPACE, NOW, ...params])).rows[0]
const W = `s."workspaceId" = $1`
const stage = (await q(`SELECT
    count(*) FILTER (WHERE s."deletedAt" IS NULL AND s.status IN ('DRAFT','SUBMITTED'))::int AS expected,
    count(*) FILTER (WHERE s."deletedAt" IS NULL AND s.status = 'IN_TRANSIT')::int AS transit,
    count(*) FILTER (WHERE s."deletedAt" IS NULL AND s.status IN ('ARRIVED','RECEIVING','PARTIALLY_RECEIVED'))::int AS receiving,
    count(*) FILTER (WHERE s."deletedAt" IS NULL AND s.status IN ('RECEIVED','RECONCILED','CLOSED','CANCELLED')
      AND COALESCE(s."closedAt", s."updatedAt") >= $2::timestamp - interval '30 days')::int AS "done30d",
    count(*) FILTER (WHERE s."deletedAt" IS NULL AND s.status = 'CLOSED' AND COALESCE(s."closedAt", s."updatedAt") >= $2::timestamp - interval '30 days'
      AND EXISTS (SELECT 1 FROM "InboundShipmentItem" i WHERE i."inboundShipmentId" = s.id AND i."quantityReceived" < i."quantityExpected"))::int AS "closedShort30d",
    count(*) FILTER (WHERE s."deletedAt" IS NOT NULL)::int AS trash,
    count(*) FILTER (WHERE s."deletedAt" IS NULL)::int AS "allLive",
    count(*) FILTER (WHERE s."deletedAt" IS NULL AND s.type = 'FBA')::int AS "oldFba",
    count(*) FILTER (WHERE s."deletedAt" IS NULL AND s.status IN ('DRAFT','SUBMITTED','IN_TRANSIT') AND s."expectedAt" < $2)::int AS late,
    floor(EXTRACT(EPOCH FROM ($2::timestamp - min(s."expectedAt") FILTER (WHERE s."deletedAt" IS NULL AND s.status IN ('DRAFT','SUBMITTED','IN_TRANSIT') AND s."expectedAt" < $2))) / 86400)::int AS "oldestLateDays",
    count(*) FILTER (WHERE s."deletedAt" IS NULL AND s.status IN ('DRAFT','SUBMITTED','IN_TRANSIT','ARRIVED','RECEIVING','PARTIALLY_RECEIVED') AND s."expectedAt" < $2)::int AS "lateApi",
    floor(EXTRACT(EPOCH FROM ($2::timestamp - min(s."expectedAt") FILTER (WHERE s."deletedAt" IS NULL AND s.status IN ('DRAFT','SUBMITTED','IN_TRANSIT','ARRIVED','RECEIVING','PARTIALLY_RECEIVED') AND s."expectedAt" < $2))) / 86400)::int AS "oldestLateDaysApi",
    count(*) FILTER (WHERE s."deletedAt" IS NULL AND s.status IN ('SUBMITTED','IN_TRANSIT')
      AND (s."expectedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Rome')::date = ($2::timestamp AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Rome')::date)::int AS "dueToday",
    count(*) FILTER (WHERE s."deletedAt" IS NULL AND s.status = 'ARRIVED' AND NOT EXISTS (SELECT 1 FROM "InboundShipmentItem" i WHERE i."inboundShipmentId" = s.id AND i."quantityReceived" > 0))::int AS "notStarted"
  FROM "InboundShipment" s WHERE ${W}`, [WORKSPACE, NOW])).rows[0]
const units = await one(`SELECT
    COALESCE(sum(i."quantityExpected") FILTER (WHERE s.status IN ('DRAFT','SUBMITTED','IN_TRANSIT')), 0)::int AS "arrivingUnits",
    count(DISTINCT s.id) FILTER (WHERE s.status IN ('DRAFT','SUBMITTED','IN_TRANSIT'))::int AS "arrivingShipments",
    COALESCE(sum(i."quantityExpected") FILTER (WHERE s.status = 'IN_TRANSIT'), 0)::int AS "transitUnits"
  FROM "InboundShipment" s JOIN "InboundShipmentItem" i ON i."inboundShipmentId" = s.id WHERE ${W} AND s."deletedAt" IS NULL AND $2::timestamp IS NOT NULL`)
// QC, as arrivalsSecondLines + the qc-queue read it: held + failed on live shipments that are not CLOSED; age = oldest HOLD/FAIL receipt.
const qcRow = await one(`SELECT COALESCE(sum(i."quantityHeld"), 0)::int AS "qcHeldUnits", COALESCE(sum(i."quantityFailed"), 0)::int AS "qcFailedUnits",
    count(*) FILTER (WHERE i."quantityHeld" > 0)::int AS "qcHoldLines", count(*) FILTER (WHERE i."quantityFailed" > 0)::int AS "qcFailLines",
    count(*) FILTER (WHERE i."qcStatus" IN ('HOLD','FAIL'))::int AS "qcQueueLines",
    COALESCE(sum(i."quantityHeld" + i."quantityFailed") FILTER (WHERE (SELECT min(r."receivedAt") FROM "InboundReceipt" r
      WHERE r."inboundShipmentItemId" = i.id AND r."qcStatus" IN ('HOLD','FAIL')) < $2::timestamp - interval '7 days'), 0)::int AS "qcHeldOver7d",
    COALESCE(sum(i."quantityHeld" * i."unitCostCents") FILTER (WHERE s."currencyCode" = 'EUR'), 0)::int AS "qcHeldEurCents"
  FROM "InboundShipmentItem" i JOIN "InboundShipment" s ON s.id = i."inboundShipmentId"
  WHERE ${W} AND s."deletedAt" IS NULL AND s.status <> 'CLOSED' AND (i."quantityHeld" > 0 OR i."quantityFailed" > 0)`)
const decided = await one(`SELECT count(*)::int AS n, COALESCE(sum(a.quantity) FILTER (WHERE a.action = 'RELEASE'), 0)::int AS passed,
    COALESCE(sum(a.quantity) FILTER (WHERE a.action = 'SCRAP'), 0)::int AS scrapped
  FROM "InboundQcAction" a JOIN "InboundShipmentItem" i ON i.id = a."inboundShipmentItemId" JOIN "InboundShipment" s ON s.id = i."inboundShipmentId"
  WHERE ${W} AND s."deletedAt" IS NULL AND a."createdAt" >= $2::timestamp - interval '30 days'`)
const probRows = (await q(`SELECT d.status, d."costImpactCents" AS cost, s."currencyCode" AS cur, s."exchangeRate"::float AS rate
  FROM "InboundDiscrepancy" d JOIN "InboundShipment" s ON s.id = d."inboundShipmentId" WHERE ${W} AND s."deletedAt" IS NULL`, [WORKSPACE])).rows
const open = probRows.filter((p) => ['REPORTED', 'ACKNOWLEDGED'].includes(p.status))
const stake: Record<string, number> = {}
for (const p of open) if (p.cost != null) stake[p.cur] = (stake[p.cur] ?? 0) + Math.abs(p.cost)
const p0412 = await one(`SELECT
    (SELECT count(*) FROM "InboundShipmentItem" WHERE "inboundShipmentId" = $3)::int AS lines,
    (SELECT count(*) FROM "InboundReceipt" r JOIN "InboundShipmentItem" i ON i.id = r."inboundShipmentItemId" WHERE i."inboundShipmentId" = $3)::int AS receipts,
    (SELECT sum("quantityExpected") FROM "InboundShipmentItem" WHERE "inboundShipmentId" = $3)::int AS expected,
    (SELECT sum("quantityReceived") FROM "InboundShipmentItem" WHERE "inboundShipmentId" = $3)::int AS received,
    (SELECT count(*) FROM "InboundShipmentItem" WHERE "inboundShipmentId" = $3 AND "lotNumber" = 'L26-1107')::int AS "lotL261107Lines",
    (SELECT count(*) FROM "InboundShipmentAttachment" WHERE "inboundShipmentId" = $3)::int AS files,
    (SELECT count(*) FROM "InboundDiscrepancy" WHERE "inboundShipmentId" = $3 AND status IN ('REPORTED','ACKNOWLEDGED'))::int AS "openProblems",
    (SELECT count(*) FROM "AuditLog" WHERE "entityId" = $3)::int AS "historyRows", $1::text IS NOT NULL AND $2::timestamp IS NOT NULL AS ok`, [shipIds['PO-2026-0412']])

const counts = {
  arrivalsExpected: stage.expected, arrivalsInTransit: stage.transit, arrivalsReceiving: stage.receiving, arrivalsDone30d: stage.done30d,
  closedShort30d: stage.closedShort30d, trash: stage.trash, allLive: stage.allLive, oldFba: stage.oldFba,
  late: stage.late, oldestLateDays: stage.oldestLateDays, lateApi: stage.lateApi, oldestLateDaysApi: stage.oldestLateDaysApi,
  dueToday: stage.dueToday, notStarted: stage.notStarted,
  arrivingShipments: units.arrivingShipments, arrivingUnits: units.arrivingUnits, inTransitUnits: units.transitUnits,
  qcUnits: qcRow.qcHeldUnits + qcRow.qcFailedUnits, qcHeldUnits: qcRow.qcHeldUnits, qcFailedUnits: qcRow.qcFailedUnits,
  qcHoldLines: qcRow.qcHoldLines, qcFailLines: qcRow.qcFailLines, qcQueueLines: qcRow.qcQueueLines, qcHeldOver7d: qcRow.qcHeldOver7d,
  qcDecided30d: decided.n, qcDecidedPassedUnits: decided.passed, qcDecidedScrappedUnits: decided.scrapped,
  problemsOpen: open.length, problemsNew: open.filter((p) => p.status === 'REPORTED').length, problemsAcknowledged: open.filter((p) => p.status === 'ACKNOWLEDGED').length,
  problemsDisputed: probRows.filter((p) => p.status === 'DISPUTED').length, problemsClosed: probRows.filter((p) => ['RESOLVED', 'WAIVED'].includes(p.status)).length,
  problemsAll: probRows.length, problemsOpenUnpriced: open.filter((p) => p.cost == null).length,
  // What the API sums (openProblemStake: per shipment currency) and the board's one € figure (USD at the shipment's rate).
  problemsStakeByCurrency: stake,
  problemsValueCents: Math.round(open.reduce((a, p) => a + (p.cost == null ? 0 : Math.abs(p.cost) * (p.cur === 'EUR' ? 1 : p.rate)), 0)),
  po0412Lines: p0412.lines, po0412Receipts: p0412.receipts, po0412Expected: p0412.expected, po0412Received: p0412.received,
  po0412LotL261107Lines: p0412.lotL261107Lines, po0412Files: p0412.files, po0412OpenProblems: p0412.openProblems, po0412HistoryRows: p0412.historyRows,
  purchaseOrders: Object.keys(poIds).length, fxShipments: Object.values(META).filter((m) => m.usd).length,
}
await finish('inbound', counts, {
  ids: {
    shipment: { ...Object.fromEntries(Object.entries(shipIds)), oldFba: fbaId },
    po: poIds,
    po0412Lines: Object.fromEntries(Object.entries(itemIds).filter(([k]) => k.startsWith('PO-2026-0412|')).map(([k, v]) => [k.split('|')[1], v])),
    qcHeldOver7dLine: itemIds['PO-2026-0405|GALE-JKT-GRY-L'],
    problems: probIds,
    fxSupplier: 'isr2_b_sup_d', fxShipment: shipIds['PO-2026-0412'], fxRate: USD_RATE,
    notStartedShipment: shipIds['PO-2026-0402'], lateOldest: shipIds['PO-2026-0418'], lateInTransit: shipIds['PO-2026-0398'],
    trash: [shipIds['PO-2026-0399'], shipIds['PO-2026-0361']], trashWithReceipts: shipIds['PO-2026-0361'],
    overReceipt: shipIds['PO-2026-0401'], closedShort: [shipIds['PO-2026-0377'], shipIds['PO-2026-0381'], shipIds['PO-2026-0350']],
  },
  lots: { 'L26-1107': 'PO-2026-0412 GALE-JKT-BLK-S/M/L/XL', 'L26-0988': 'PO-2026-0412 XAVIA-GLV-RED-L', 'AH-5812': 'PO-2026-0412 AIREON-HLM-WHT-58 (expires 2031-12-31)' },
  stages: Object.fromEntries(Object.entries(META).map(([k, m]) => [k, m.stage])),
})
