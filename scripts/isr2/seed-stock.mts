#!/usr/bin/env -S npx tsx
/**
 * ISR v2 (local build only) — the STOCK seed: the sample data the approved Stock boards (design/isr-v2/stock) draw.
 * Ids `isr2_st_`. Made-up data only. Runs after seed-base (products, warehouses, bins, FBA levels, connections).
 *
 * WHAT (P2 §6 + boards S00–S19):
 * - own-warehouse levels: IT-MAIN = canvas/outbound/FIXTURES.json onHand/reserved/bin (R-12); IT-RICCIONE = st-a/sdata.py
 *   (GALE-JKT-BLK sizes) + what the transfers moved; IT-OVF and IT-RCV-E2E stay EMPTY (RCV-E2E is Inbound's e2e shelf);
 *   bin quantities; two Shopify mirror locations (read only); an inactive old depot; Riccione bins
 * - 41 unreleased reservations (3 of them past their end) = IT-MAIN reserved 44 units, plus settled history rows
 * - 7 transfers TR-000125…131 (2 on the road = 24 units), transfer holds linked like the API makes them
 * - counts: 6 completed (so exactly 7 IT-MAIN SKUs are due), 1 in progress, 1 draft, 1 cancelled
 * - movements: every level's ledger adds up to its quantity (initial load → events), the 10 adjust reasons incl. the
 *   Italian fiscal ones, transfers, counts, 12 FBA reads in 24 h (ledger rows only: FBA levels are NEVER written)
 * - lots (41 active, 2 expiring ≤ 30 d, 3 ≤ 90 d), 1 open + 1 closed recall, 18 serials; cost layers; stockouts
 * - sync control: 6 channel policies + Sells-from rows, routes on IT-RICCIONE/IT-OVF, listings in all 8 modes with end
 *   times, shared eBay variants, 3 push failures (FAILED/dead queue rows only: nothing a worker would pick up),
 *   5 open channel reports, upload-vs-pool read-backs, history
 * - import history 41 jobs, 128 SKU aliases, a 2025 year-end snapshot
 * NOT here: ReplenishmentRule / SupplierProduct / sales / forecasts / POs (seed-replenishment; reorder points go out in
 * extra.reorderAt), Orders, FBA shipments, FbaInventoryDetail (the per-centre view must stay "not connected").
 *
 *   npx tsx scripts/isr2/seed-stock.mts --url postgresql://postgres@127.0.0.1:55460/nexus_isr2_test --enc-key-file <f> --out <isr2-seed.json>
 */
import { CATALOGUE, begin, daysAgo, fail, finish, ids, insert, mapBy, purgePrefix, q, readJson, rome } from './lib.mts'

type Cat = { sku: string; brand: string; title: string; variant: string; unitPrice: number; bin: string; onHand: number; reserved: number
  fba?: Record<string, { onHand: number; reserved: number; available: number; inbound: number }> }
const CAT = readJson<{ products: Cat[] }>(CATALOGUE).products
if (CAT.length !== 49) fail(`unexpected catalogue: ${CAT.length} products (expected 49)`)
const BY = new Map(CAT.map((p) => [p.sku, p]))

const id = ids('st')
const P = 'isr2_st_'
const now = daysAgo(0)

/* ── st-a/sdata.py: families (reorder-at, WAC, ABC), singles; counts/valuation boards override a few ──────────────── */
const SDATA: Record<string, { reo: number; cost: number; abc: string }> = {}
const fam = (key: string, cost: number, abc: string, sizes: Array<[string, number]>) => { for (const [s, reo] of sizes) SDATA[`${key}-${s}`] = { reo, cost, abc } }
fam('GALE-JKT-BLK', 96.4, 'A', [['S', 3], ['M', 3], ['L', 4], ['XL', 2], ['XXL', 2]])
fam('XAVIA-HLM-WHT', 268, 'A', [['S', 2], ['M', 2], ['L', 2]])
fam('XAVIA-GLV-RED', 14.2, 'B', [['S', 6], ['M', 6], ['L', 4], ['XL', 3]])
fam('AIREON-VEST-YEL', 9.8, 'B', [['M', 6], ['L', 8], ['XL', 4]])
fam('MOSS-BOOT-BRN', 112, 'B', [['42', 2], ['43', 2], ['44', 2]])
fam('AIREON-HLM-BLK', 71, 'C', [['56', 1], ['58', 2], ['60', 2], ['62', 1]])
SDATA['MOSS-BAG-GRN-12'] = { reo: 4, cost: 31.5, abc: 'C' }
SDATA['MOSS-VEST-GRN-M'] = { reo: 3, cost: 27, abc: 'C' }
SDATA['XAVIA-BOOT-BLK-42'] = { reo: 2, cost: 98, abc: 'B' }
SDATA['MOSS-KEY-OLV'] = { reo: 5, cost: 3.1, abc: 'C' }
// S07 Counts draws these classes (sdata says the family's); S10 Valuation draws these WACs.
const ABC: Record<string, string> = Object.fromEntries(Object.entries(SDATA).map(([k, v]) => [k, v.abc]))
ABC['GALE-JKT-BLK-S'] = 'B'
ABC['MOSS-BOOT-BRN-43'] = 'A'
for (const s of ['30', '32', '34', '36']) ABC[`AIREON-PNT-GRY-${s}`] = 'B'
const COST: Record<string, number> = Object.fromEntries(Object.entries(SDATA).map(([k, v]) => [k, v.cost]))
for (const s of ['M', 'L']) { COST[`GALE-JKT-GRY-${s}`] = 94.5; COST[`MOSS-JKT-OLV-${s}`] = 114.5 }

/* ── ids of base rows ─────────────────────────────────────────────────────────────────────────── */
await begin()
const PID = await mapBy('Product', 'sku')
for (const p of CAT) if (!PID.has(p.sku)) fail(`base product ${p.sku} missing (run seed-base first)`)
const pid = (sku: string) => PID.get(sku) ?? fail(`no product ${sku}`)
const baseCost = new Map((await q(`SELECT sku, "costPrice"::float AS c FROM "Product" WHERE "workspaceId" = current_setting('nexus.workspace_id') AND id LIKE 'isr2\\_b\\_product\\_%'`)).rows.map((r) => [r.sku as string, Number(r.c)]))
const costOf = (sku: string) => COST[sku] ?? baseCost.get(sku) ?? 10
const LOC = { main: 'isr2_b_loc_it_main', ric: 'isr2_b_loc_it_riccione', ovf: 'isr2_b_loc_it_ovf' } as const
const WH: Record<string, string> = { [LOC.main]: 'isr2_b_wh_it_main', [LOC.ric]: 'isr2_b_wh_it_riccione' }
const CODE: Record<string, string> = { [LOC.main]: 'IT-MAIN', [LOC.ric]: 'IT-RICCIONE' }
const binId = (code: string) => `isr2_b_bin_${code.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`
const CONN = { amazon: 'isr2_b_conn_amazon', ebay: 'isr2_b_conn_ebay', shopify: 'isr2_b_conn_shopify', etsy: 'isr2_b_conn_etsy', ebayOutlet: id.of('conn', 'ebay_de_outlet') }
for (const l of [LOC.main, LOC.ric, LOC.ovf, CONN.amazon]) {
  if (!(await q(`SELECT 1 FROM "${l.includes('_conn_') ? 'ChannelConnection' : 'StockLocation'}" WHERE id = $1`, [l])).rowCount) fail(`base row ${l} missing`)
}
const fbaLevels = (await q(`SELECT sl.id, sl."productId", sl."locationId", sl.quantity, loc.code FROM "StockLevel" sl JOIN "StockLocation" loc ON loc.id = sl."locationId"
  WHERE sl.id LIKE 'isr2\\_b\\_fbalevel\\_%' ORDER BY sl.id`)).rows as Array<{ id: string; productId: string; locationId: string; quantity: number; code: string }>

/* ── purge: only this seed's rows (children first, through the foreign keys) ──────────────────── */
for (const t of ['OutboundSyncQueue', 'ChannelStockEvent', 'SyncHealthLog', 'SyncControlAudit', 'SharedListingMembership', 'ChannelListing',
  'SyncChannelPolicy', 'StockReservation', 'StockBinQuantity', 'StockCostLayer', 'SerialNumber', 'LotRecall', 'StockMovement', 'Lot',
  'StockTransferLine', 'StockTransfer', 'CycleCountItem', 'CycleCount', 'StockoutEvent', 'StockLevel', 'StockBin', 'StockLocation',
  'StockImportJob', 'SkuAlias', 'YearEndSnapshot', 'ChannelConnection']) {
  await purgePrefix(t, P)
}

/* small deterministic helpers */
const hash = (s: string) => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h }
const at = (day: number, hh = 12, mm = 0, month = 12, year = 2026) => rome(day, hh, mm, month, year)
const later = (d: Date, minutes: number) => new Date(d.getTime() + minutes * 60_000)

/* ═══ 1. locations, routes, bins ═══════════════════════════════════════════════════════════════ */
// Routes (S16): IT-MAIN everywhere; IT-RICCIONE AMAZON:IT · AMAZON:DE · EBAY; IT-OVF Shopify only (no stock: routed, empty).
// These are base rows: only their syncRoutes are set, every run.
await q(`UPDATE "StockLocation" SET "syncRoutes" = $2 WHERE id = $1`, [LOC.main, []])
await q(`UPDATE "StockLocation" SET "syncRoutes" = $2 WHERE id = $1`, [LOC.ric, ['AMAZON:IT', 'AMAZON:DE', 'EBAY']])
await q(`UPDATE "StockLocation" SET "syncRoutes" = $2 WHERE id = $1`, [LOC.ovf, ['SHOPIFY']])
const SHOP = { ric: id.of('loc', 'shop_riccione'), popup: id.of('loc', 'shop_popup_milano') }
await insert('StockLocation', { id: SHOP.ric, type: 'SHOPIFY_LOCATION', code: 'SHOP-RICCIONE', name: 'Riccione shop', isActive: true,
  externalLocationId: 'gid://shopify/Location/91000000001', externalChannel: 'SHOPIFY', servesMarketplaces: [], updatedAt: now })
await insert('StockLocation', { id: SHOP.popup, type: 'SHOPIFY_LOCATION', code: 'SHOP-POPUP-MILANO', name: 'Pop-up Milano', isActive: false,
  externalLocationId: 'gid://shopify/Location/91000000002', externalChannel: 'SHOPIFY', servesMarketplaces: [], updatedAt: now })
const OLD_DEPOT = id.of('loc', 'it_old_depot')
await insert('StockLocation', { id: OLD_DEPOT, type: 'WAREHOUSE', code: 'IT-OLD-DEPOT', name: 'Old depot (closed)', isActive: false,
  address: { line1: 'Via Flaminia 300', city: 'Rimini', postalCode: '47923', country: 'IT' }, servesMarketplaces: [], updatedAt: now })
const RIC_BINS = ['R-01-1', 'R-01-2', 'R-02-1', 'R-02-2']
for (const code of RIC_BINS) await insert('StockBin', { id: id.of('bin', code), locationId: LOC.ric, code, name: code, zone: 'R', isActive: true, updatedAt: now })
await insert('StockBin', { id: id.of('bin', 'Z-99-9'), locationId: LOC.main, code: 'Z-99-9', name: 'Returns overflow', zone: 'Z', isActive: false, updatedAt: now })

/* ═══ 2. own-warehouse levels ══════════════════════════════════════════════════════════════════ */
type Level = { id: string; loc: string; sku: string; qty: number; reserved: number; bin: string | null }
const levels: Level[] = []
const levelOf = new Map<string, Level>()      // `${loc}|${sku}`
const addLevel = (loc: string, sku: string, qty: number, bin: string | null) => {
  const l: Level = { id: id.of('level', `${CODE[loc]}_${sku}`), loc, sku, qty, reserved: 0, bin }
  levels.push(l); levelOf.set(`${loc}|${sku}`, l)
}
for (const p of CAT) addLevel(LOC.main, p.sku, p.onHand, p.bin)
// IT-RICCIONE: sdata GALE-JKT-BLK sizes (S3 M0 L4 XL1 XXL0), the vest TR-000128 brought, and four SKUs TR-000129 emptied.
const RIC: Array<[string, number, string | null]> = [['GALE-JKT-BLK-S', 3, 'R-01-1'], ['GALE-JKT-BLK-M', 0, null], ['GALE-JKT-BLK-L', 4, 'R-01-2'],
  ['GALE-JKT-BLK-XL', 1, 'R-01-2'], ['GALE-JKT-BLK-XXL', 0, null], ['MOSS-VEST-GRN-M', 1, 'R-02-1'], ['AIREON-VEST-YEL-M', 0, null],
  ['XAVIA-GLV-RED-M', 0, null], ['GALE-GLV-BLK-M', 0, null], ['MOSS-PNT-GRN-32', 0, null]]
for (const [sku, qty, bin] of RIC) addLevel(LOC.ric, sku, qty, bin)
const lv = (loc: string, sku: string) => levelOf.get(`${loc}|${sku}`) ?? fail(`no level ${CODE[loc]} ${sku}`)

/* ═══ 3. transfers (S06): TR-000125 … TR-000131 ════════════════════════════════════════════════ */
type TLine = [sku: string, qty: number, shipped: number, received: number, lost: number]
const TRANSFERS: Array<{ n: number; ref: string; from: string; to: string; status: string; by: string; created: Date; ready?: Date; shipped?: Date
  received?: Date; closed?: Date; cancelled?: Date; notes?: string; version: number; lines: TLine[] }> = [
  { n: 125, ref: 'Black Friday shelf', from: LOC.main, to: LOC.ric, status: 'CANCELLED', by: 'a.rossi', created: at(26, 15, 10, 11), cancelled: at(27, 9, 0, 11), version: 2,
    lines: [['XAVIA-GLV-RED-S', 3, 0, 0, 0]] },
  { n: 126, ref: 'Riccione top-up week 49', from: LOC.main, to: LOC.ric, status: 'CLOSED', by: 'Marco', created: at(30, 16, 0, 11), ready: at(30, 16, 5, 11),
    shipped: at(1, 8, 30), received: at(3, 11, 0), closed: at(4, 10, 0), version: 6, notes: 'One box lost by the courier',
    lines: [['GALE-JKT-BLK-L', 4, 4, 3, 1], ['GALE-JKT-BLK-S', 2, 2, 2, 0]] },
  { n: 127, ref: 'Move from the product window', from: LOC.main, to: LOC.ric, status: 'RECEIVED', by: 'a.rossi', created: at(7, 12, 14),
    ready: at(7, 12, 14), shipped: at(7, 12, 14), received: at(7, 12, 14), version: 4, lines: [['GALE-JKT-BLK-XL', 2, 2, 2, 0]] },
  { n: 128, ref: 'Riccione top-up week 50', from: LOC.main, to: LOC.ric, status: 'PARTLY_RECEIVED', by: 'a.rossi', created: at(9, 16, 2), ready: at(9, 16, 5),
    shipped: at(10, 8, 30), version: 5, notes: 'Two boxes, courier van',
    lines: [['GALE-JKT-BLK-S', 4, 4, 4, 0], ['GALE-JKT-BLK-L', 4, 4, 2, 0], ['MOSS-VEST-GRN-M', 2, 2, 1, 0]] },
  { n: 129, ref: 'Returns back to main', from: LOC.ric, to: LOC.main, status: 'IN_TRANSIT', by: 'Marco', created: at(13, 15, 40), ready: at(13, 15, 50),
    shipped: at(13, 16, 2), version: 3,
    lines: [['XAVIA-GLV-RED-M', 6, 6, 0, 0], ['AIREON-VEST-YEL-M', 6, 6, 0, 0], ['GALE-GLV-BLK-M', 5, 5, 0, 0], ['MOSS-PNT-GRN-32', 4, 4, 0, 0]] },
  { n: 130, ref: 'Shop window MOSS', from: LOC.main, to: LOC.ric, status: 'READY', by: 'a.rossi', created: at(12, 10, 0), ready: at(12, 10, 20), version: 2,
    lines: [['MOSS-BAG-GRN-12', 3, 0, 0, 0], ['MOSS-VEST-GRN-M', 1, 0, 0, 0]] },
  { n: 131, ref: 'Riccione top-up week 51', from: LOC.main, to: LOC.ric, status: 'DRAFT', by: 'a.rossi', created: at(14, 9, 20), version: 1,
    lines: [['AIREON-VEST-YEL-L', 5, 0, 0, 0], ['XAVIA-GLV-RED-S', 4, 0, 0, 0], ['GALE-GLV-BLK-M', 3, 0, 0, 0]] },
]
const transferId = new Map<number, string>()
const transferLineId = new Map<string, string>()   // `${n}|${sku}`
for (const t of TRANSFERS) {
  const tid = id.of('transfer', `TR-${String(t.n).padStart(6, '0')}`)
  transferId.set(t.n, tid)
  await insert('StockTransfer', { id: tid, number: `TR-${String(t.n).padStart(6, '0')}`, reference: t.ref, sourceLocationId: t.from,
    destinationLocationId: t.to, status: t.status, notes: t.notes ?? null, createdBy: t.by, version: t.version, readyAt: t.ready ?? null,
    shippedAt: t.shipped ?? null, receivedAt: t.received ?? null, closedAt: t.closed ?? null, cancelledAt: t.cancelled ?? null,
    createdAt: t.created, updatedAt: t.received ?? t.shipped ?? t.ready ?? t.cancelled ?? t.created })
  for (const [sku, qty, shipped, received, lost] of t.lines) {
    const lid = id.next('tline')
    transferLineId.set(`${t.n}|${sku}`, lid)
    await insert('StockTransferLine', { id: lid, transferId: tid, productId: pid(sku), quantity: qty, quantityShipped: shipped,
      quantityReceived: received, quantityLost: lost, createdAt: t.created, updatedAt: t.received ?? t.shipped ?? t.created })
  }
}
const inTransit = TRANSFERS.filter((t) => ['IN_TRANSIT', 'PARTLY_RECEIVED'].includes(t.status))
const inTransitUnits = inTransit.flatMap((t) => t.lines).reduce((s, [, , sh, rc, lo]) => s + Math.max(0, sh - rc - lo), 0)

/* ═══ 4. reservations (S05): 41 unreleased rows = IT-MAIN reserved, 44 units; 3 past their end ════════════════════ */
type Res = [sku: string, reason: string, units: number, note: string, expires: Date, actor: string]
const ORDER = (h: number) => later(now, h * 60)
const RES: Res[] = [
  ['AIREON-VEST-YEL-L', 'PROMOTION', 2, 'Black Friday bundle', later(now, -120), 'Marco'],
  ...[0, 1, 2].map((i): Res => ['AIREON-VEST-YEL-L', 'OPEN_ORDER', 1, `Amazon IT order 402-77${i}1203-55${i}`, ORDER(30 + i), 'system'] ),
  ...[0, 1, 2].map((i): Res => ['AIREON-VEST-YEL-M', 'OPEN_ORDER', 1, `Shopify order #48${i}2`, ORDER(26 + i), 'system']),
  ...[0, 1, 2, 3].map((i): Res => ['AIREON-PNT-GRY-32', 'OPEN_ORDER', 1, `eBay IT order 13-1190${i}-4487${i}`, ORDER(20 + i), 'system']),
  ['AIREON-PNT-GRY-34', 'OPEN_ORDER', 1, 'Amazon DE order 302-4410022-1', ORDER(28), 'system'],
  ['GALE-JKT-BLK-L', 'OPEN_ORDER', 1, 'Amazon IT 402-8812345-1102231 · line 1', ORDER(8), 'system'],
  ['GALE-JKT-BLK-L', 'MANUAL_HOLD', 1, 'Photo shoot, Thursday', later(now, 47), 'Sara'],
  ['GALE-JKT-BLK-L', 'QUARANTINE', 1, 'Lot L-2609-GALE recall', later(now, 365 * 1440), 'Sara'],
  ['GALE-JKT-BLK-M', 'OPEN_ORDER', 1, 'eBay IT order 13-11902-44871', ORDER(48), 'system'],
  ['GALE-JKT-BLK-S', 'FBA_SEND', 1, 'FBA15K2… box 2', later(now, 365 * 1440), 'system'],
  ...[0, 1].map((i): Res => ['GALE-JKT-GRY-M', 'OPEN_ORDER', 1, `Shopify order #47${i}9`, ORDER(30), 'system']),
  ['GALE-GLV-BLK-M', 'OPEN_ORDER', 1, 'Etsy order 3011220', ORDER(50), 'system'],
  ['MOSS-BOOT-BRN-42', 'OPEN_ORDER', 1, 'eBay IT order 13-11880-10021', ORDER(40), 'system'],
  ['MOSS-BOOT-BRN-43', 'OPEN_ORDER', 1, 'Amazon IT order 402-1100221-3', ORDER(36), 'system'],
  ['MOSS-BOOT-BRN-43', 'MANUAL_HOLD', 1, 'Customer pick-up', later(now, -20 * 60), 'Luca'],
  ['MOSS-VEST-GRN-M', 'TRANSFER', 1, 'TR-000130', later(now, 365 * 1440), 'a.rossi'],
  ['MOSS-BAG-GRN-12', 'TRANSFER', 3, 'TR-000130', later(now, 365 * 1440), 'a.rossi'],
  ['MOSS-JKT-GRN-L', 'OPEN_ORDER', 1, 'Shopify order #4790', ORDER(22), 'system'],
  ['XAVIA-HLM-BLK-M', 'MANUAL_HOLD', 1, 'Trade fair sample', later(now, 3 * 1440), 'Marco'],
  ['XAVIA-HLM-WHT-L', 'OPEN_ORDER', 1, 'Amazon IT order 402-5520011-7', ORDER(30), 'system'],
  ['XAVIA-HLM-WHT-M', 'DAMAGED', 1, 'Returned, zip broken', later(now, 365 * 1440), 'Luca'],
  ['XAVIA-HLM-WHT-M', 'OPEN_ORDER', 1, 'Order #4471 (lot LOT-2411)', ORDER(30), 'system'],
  ['XAVIA-HLM-WHT-M', 'OPEN_ORDER', 1, 'eBay IT order 13-11890-20031', ORDER(44), 'system'],
  ['XAVIA-GLV-BLK-L', 'OPEN_ORDER', 1, 'Shopify order #4801', ORDER(30), 'system'],
  ['XAVIA-GLV-RED-M', 'OPEN_ORDER', 1, 'Amazon IT order 402-6620031-2', ORDER(30), 'system'],
  ['XAVIA-GLV-RED-M', 'PROMOTION', 1, 'Shop window promotion', later(now, 4 * 1440), 'Marco'],
  ...[0, 1, 2, 3, 4].map((i): Res => ['XAVIA-GLV-RED-S', 'OPEN_ORDER', 1, `Amazon IT order 402-90${i}0011-${i}`, ORDER(18 + i * 3), 'system']),
  ['XAVIA-GLV-RED-S', 'PENDING_ORDER', 1, 'Shopify checkout not paid', later(now, -30), 'system'],
  ['XAVIA-BOOT-BLK-42', 'OPEN_ORDER', 1, 'eBay IT order 13-11870-90012', ORDER(30), 'system'],
]
for (const [sku, , units] of RES) lv(LOC.main, sku).reserved += units
for (const p of CAT) if (lv(LOC.main, p.sku).reserved !== p.reserved) fail(`${p.sku}: reservations ${lv(LOC.main, p.sku).reserved} ≠ catalogue reserved ${p.reserved}`)
/* ═══ 5. levels into the database (now that reserved is known) ═════════════════════════════════ */
for (const l of levels) {
  await insert('StockLevel', { id: l.id, locationId: l.loc, productId: pid(l.sku), quantity: l.qty, reserved: l.reserved, available: l.qty - l.reserved })
  if (l.bin && l.qty > 0) {
    await insert('StockBinQuantity', { id: id.next('binqty'), stockLevelId: l.id, binId: l.loc === LOC.main ? binId(l.bin) : id.of('bin', l.bin), quantity: l.qty })
  }
}
const resIds: Record<string, string> = {}
const transferHold = new Map<string, string>()   // sku → reservation id (TR-000130)
for (const [i, [sku, reason, units, note, expires]] of RES.entries()) {
  const l = lv(LOC.main, sku)
  const rid = id.next('res')
  if (reason === 'TRANSFER') transferHold.set(sku, rid)
  if (i === 0) resIds.promotionExpired = rid
  if (reason === 'QUARANTINE') resIds.quarantine = rid
  if (reason === 'DAMAGED') resIds.damaged = rid
  if (reason === 'MANUAL_HOLD' && sku === 'GALE-JKT-BLK-L') resIds.manualEndsSoon = rid
  void note
  const made = reason === 'TRANSFER' ? at(12, 10, 20) : later(now, -((i * 37) % 600) - 15)
  await insert('StockReservation', { id: rid, stockLevelId: l.id, quantity: units, orderId: null, reason, kind: 'HARD', expiresAt: expires, createdAt: made })
}
const reservationsExpired = RES.filter(([, , , , e]) => e < now).length

// Shopify mirror (read only, never added): Riccione shop 7 units (on), Pop-up Milano 4 units (off).
const MIRROR: Array<[string, string, number]> = [[SHOP.ric, 'GALE-JKT-BLK-L', 2], [SHOP.ric, 'GALE-JKT-BLK-S', 1], [SHOP.ric, 'MOSS-VEST-GRN-M', 2],
  [SHOP.ric, 'AIREON-VEST-YEL-L', 1], [SHOP.ric, 'XAVIA-GLV-RED-S', 1], [SHOP.popup, 'MOSS-BAG-GRN-12', 2], [SHOP.popup, 'GALE-GLV-BLK-L', 1], [SHOP.popup, 'XAVIA-GLV-RED-L', 1]]
for (const [loc, sku, qty] of MIRROR) {
  await insert('StockLevel', { id: id.next('mirror'), locationId: loc, productId: pid(sku), quantity: qty, reserved: 0, available: qty, lastSyncedAt: at(14, 9, 40), syncStatus: 'SYNCED' })
}
const availOf = (loc: string, sku: string) => { const l = levelOf.get(`${loc}|${sku}`); return l ? l.qty - l.reserved : 0 }

/* ═══ 6. counts (S07): 6 completed → exactly 7 IT-MAIN SKUs due; 1 in progress, 1 draft, 1 cancelled ═══════════════ */
const DUE = ['GALE-JKT-BLK-M', 'XAVIA-HLM-WHT-M', 'MOSS-BOOT-BRN-43', 'GALE-JKT-BLK-S', 'AIREON-PNT-GRY-32', 'MOSS-BAG-GRN-12', 'MOSS-KEY-OLV']
const COUNTS = [
  { key: 'K1', notes: 'Quarterly C check', done: at(1, 16, 30, 9), by: 'Marco' },
  { key: 'K2', notes: 'Monthly B check', done: at(2, 17, 10, 11), by: 'Luca' },
  { key: 'K3', notes: 'Spot check', done: at(29, 15, 0, 11), by: 'Sara' },
  { key: 'K4', notes: 'Year-end helmets', done: at(3, 11, 5), by: 'Marco' },
  { key: 'K5', notes: 'Boots check', done: at(5, 16, 40), by: 'Luca' },
  { key: 'K6', notes: 'Auto count (ABC)', done: at(12, 17, 40), by: 'Luca' },
]
const lastCount = (sku: string): string => {
  const due: Record<string, string> = { 'GALE-JKT-BLK-M': 'K3', 'XAVIA-HLM-WHT-M': 'K4', 'MOSS-BOOT-BRN-43': 'K5', 'GALE-JKT-BLK-S': 'K2',
    'AIREON-PNT-GRY-32': 'K2', 'MOSS-BAG-GRN-12': 'K1', 'MOSS-KEY-OLV': 'K1' }
  if (due[sku]) return due[sku]
  const abc = ABC[sku]
  if (abc === 'A') return 'K6'
  if (/HLM/.test(sku)) return 'K4'
  if (/BOOT/.test(sku)) return 'K5'
  if (abc === 'B') return 'K3'
  return 'K2'
}
// Net booked differences (S07: 7 Dec −2, helmets +1): one INVENTORY_COUNT movement each (section 7).
const COUNT_DIFF: Record<string, [string, number]> = { K6: ['GALE-JKT-BLK-XL', -2], K4: ['AIREON-HLM-BLK-60', 1] }
type Ev = { at: Date; change: number; reason: string; notes?: string | null; actor?: string; refType?: string | null; refId?: string | null; reservationId?: string | null; lotId?: string | null }
const events = new Map<string, Ev[]>()   // `${loc}|${sku}`
const ev = (loc: string, sku: string, e: Ev) => { lv(loc, sku); const k = `${loc}|${sku}`; events.set(k, [...(events.get(k) ?? []), e]) }
const countIds: Record<string, string> = {}
for (const c of COUNTS) {
  const cid = id.of('count', c.key)
  countIds[c.key] = cid
  await insert('CycleCount', { id: cid, locationId: LOC.main, status: 'COMPLETED', notes: c.notes, startedAt: later(c.done, -90), startedByUserId: c.by,
    completedAt: c.done, completedByUserId: c.by, createdBy: c.by, createdAt: later(c.done, -120), updatedAt: c.done })
  for (const p of CAT.filter((x) => lastCount(x.sku) === c.key)) {
    const [dSku, diff] = COUNT_DIFF[c.key] ?? ['', 0]
    const d = dSku === p.sku ? diff : 0
    const expected = Math.max(0, p.onHand - d)
    await insert('CycleCountItem', { id: id.next('countitem'), cycleCountId: cid, productId: pid(p.sku), sku: p.sku, expectedQuantity: expected,
      countedQuantity: expected + d, countedAt: later(c.done, -30), countedByUserId: c.by, status: 'RECONCILED', reconciledAt: c.done, reconciledByUserId: c.by,
      createdAt: later(c.done, -120), updatedAt: c.done })
    if (d) ev(LOC.main, p.sku, { at: c.done, change: d, reason: 'INVENTORY_COUNT', notes: `[RECOUNT] ${c.notes}`, actor: c.by, refType: 'CycleCount', refId: cid })
  }
}
// In progress: Auto count (ABC) at IT-MAIN, 12 lines: 5 applied · 3 counted · 1 ignored · 3 open; booked −1.
const OPEN_LINES = ['GALE-JKT-BLK-M', 'XAVIA-HLM-WHT-M', 'MOSS-BOOT-BRN-43', 'GALE-JKT-BLK-L', 'XAVIA-HLM-WHT-L', 'XAVIA-HLM-WHT-S', 'GALE-JKT-BLK-XL',
  'XAVIA-GLV-RED-S', 'XAVIA-GLV-RED-M', 'AIREON-VEST-YEL-L', 'MOSS-BOOT-BRN-42', 'AIREON-VEST-YEL-M']
const STATES = ['RECONCILED', 'RECONCILED', 'RECONCILED', 'RECONCILED', 'RECONCILED', 'COUNTED', 'COUNTED', 'COUNTED', 'IGNORED', 'PENDING', 'PENDING', 'PENDING']
const inProgress = id.of('count', 'in_progress')
await insert('CycleCount', { id: inProgress, locationId: LOC.main, status: 'IN_PROGRESS', notes: 'Auto count (ABC)', startedAt: at(14, 9, 12),
  startedByUserId: 'Luca', createdBy: 'Luca', createdAt: at(14, 9, 10), updatedAt: at(14, 10, 30) })
for (const [i, sku] of OPEN_LINES.entries()) {
  const st = STATES[i]
  const onHand = lv(LOC.main, sku).qty
  const booked = i === 4 ? -1 : 0   // XAVIA-HLM-WHT-L applied −1
  const expected = onHand - booked
  const counted = st === 'PENDING' ? null : st === 'COUNTED' && i === 6 ? expected + 1 : expected + booked
  await insert('CycleCountItem', { id: id.next('countitem'), cycleCountId: inProgress, productId: pid(sku), sku, expectedQuantity: expected,
    countedQuantity: counted, countedAt: counted == null ? null : later(at(14, 9, 20), i * 5), countedByUserId: counted == null ? null : 'Luca', status: st,
    reconciledAt: st === 'RECONCILED' ? later(at(14, 9, 30), i * 5) : null, reconciledByUserId: st === 'RECONCILED' ? 'Luca' : null,
    notes: st === 'IGNORED' ? 'Shelf being restocked, count again tomorrow' : null, createdAt: at(14, 9, 10), updatedAt: at(14, 10, 30) })
  if (booked) ev(LOC.main, sku, { at: later(at(14, 9, 30), i * 5), change: booked, reason: 'INVENTORY_COUNT', notes: '[RECOUNT] Auto count (ABC)', actor: 'Luca', refType: 'CycleCount', refId: inProgress })
}
const draftCount = id.of('count', 'draft')
await insert('CycleCount', { id: draftCount, locationId: LOC.ric, status: 'DRAFT', notes: 'Shop shelf check', createdBy: 'Marco', createdAt: at(14, 8, 50), updatedAt: at(14, 8, 50) })
for (const [sku] of RIC) {
  await insert('CycleCountItem', { id: id.next('countitem'), cycleCountId: draftCount, productId: pid(sku), sku, expectedQuantity: lv(LOC.ric, sku).qty, status: 'PENDING', createdAt: at(14, 8, 50), updatedAt: at(14, 8, 50) })
}
const cancelledCount = id.of('count', 'cancelled')
await insert('CycleCount', { id: cancelledCount, locationId: LOC.ric, status: 'CANCELLED', notes: 'Wrong shelf', createdBy: 'Sara', cancelledAt: at(2, 10, 0),
  cancelledReason: 'started on the wrong shelf', startedAt: at(2, 9, 40), startedByUserId: 'Sara', createdAt: at(2, 9, 30), updatedAt: at(2, 10, 0) })
for (const [sku] of RIC.slice(0, 8)) {
  await insert('CycleCountItem', { id: id.next('countitem'), cycleCountId: cancelledCount, productId: pid(sku), sku, expectedQuantity: lv(LOC.ric, sku).qty, status: 'PENDING', createdAt: at(2, 9, 30), updatedAt: at(2, 10, 0) })
}

/* ═══ 7. lots, recalls, serials (S08) ══════════════════════════════════════════════════════════ */
const LOTS: Array<{ no: string; sku: string; left: number; of: number; recv: Date; exp: Date | null; sup: string }> = [
  { no: 'LOT-2411', sku: 'XAVIA-HLM-WHT-M', left: 4, of: 10, recv: at(12, 10, 0, 9), exp: null, sup: 'SUP-HX-0921' },
  { no: 'LOT-2433', sku: 'AIREON-VEST-YEL-L', left: 9, of: 24, recv: at(2, 10, 0, 10), exp: at(26, 12, 0), sup: 'PK-77812' },
  { no: 'LOT-2391', sku: 'AIREON-VEST-YEL-L', left: 11, of: 20, recv: at(15, 10, 0, 9), exp: at(30, 12, 0, 9, 2027), sup: 'PK-77701' },
  { no: 'LOT-2440', sku: 'AIREON-VEST-YEL-M', left: 15, of: 24, recv: at(9, 10, 0, 10), exp: at(8, 12, 0, 1, 2027), sup: 'PK-77840' },
  { no: 'LOT-2452', sku: 'MOSS-BAG-GRN-12', left: 6, of: 12, recv: at(20, 10, 0, 10), exp: at(2, 12, 0, 2, 2027), sup: 'CN-55102' },
  { no: 'LOT-2460', sku: 'XAVIA-HLM-WHT-L', left: 6, of: 8, recv: at(28, 10, 0, 10), exp: at(30, 12, 0, 4, 2027), sup: 'SUP-HX-0977' },
  { no: 'LOT-2471', sku: 'MOSS-VEST-GRN-M', left: 7, of: 10, recv: at(6, 10, 0, 11), exp: null, sup: 'PT-1192' },
]
const NO_EXPIRY = new Set(['XAVIA-HLM-WHT-M', 'MOSS-VEST-GRN-M', 'MOSS-KEY-OLV', 'XAVIA-HLM-BLK-M', 'AIREON-HLM-BLK-56', 'AIREON-HLM-BLK-58'])
const NO_LOT = new Set(['GALE-JKT-RED-S', 'AIREON-HLM-WHT-60', 'MOSS-PNT-BLK-M'])
let lotNo = 2480
for (const p of CAT) {
  if (p.onHand <= 0 || NO_LOT.has(p.sku) || LOTS.some((l) => l.sku === p.sku)) continue
  const h = hash(p.sku)
  LOTS.push({ no: `LOT-${lotNo++}`, sku: p.sku, left: p.onHand, of: p.onHand + (h % 9), recv: at(1 + (h % 27), 10, 0, 10 + (h % 2)),
    exp: NO_EXPIRY.has(p.sku) ? null : at(1 + (h % 28), 12, 0, 6 + (h % 6), 2027 + (h % 2)), sup: `SUP-${1000 + (h % 9000)}` })
}
const lotId = new Map<string, string>()
for (const l of LOTS) {
  const lid = id.of('lot', l.no)
  lotId.set(l.no, lid)
  await insert('Lot', { id: lid, productId: pid(l.sku), lotNumber: l.no, receivedAt: l.recv, expiresAt: l.exp, unitsReceived: l.of, unitsRemaining: l.left,
    supplierLotRef: l.sup, createdAt: l.recv, updatedAt: now })
}
// the closed recall's lot: used up
const lot2201 = id.of('lot', 'LOT-2201')
await insert('Lot', { id: lot2201, productId: pid('AIREON-VEST-YEL-L'), lotNumber: 'LOT-2201', receivedAt: at(10, 10, 0, 7), expiresAt: at(10, 12, 0, 7, 2027),
  unitsReceived: 20, unitsRemaining: 0, supplierLotRef: 'PK-76110', createdAt: at(10, 10, 0, 7), updatedAt: at(30, 12, 0, 9) })
const RC3 = id.of('recall', 'RC-0003'); const RC2 = id.of('recall', 'RC-0002')
await insert('LotRecall', { id: RC3, lotId: lotId.get('LOT-2411')!, reason: 'visor clip can crack', status: 'OPEN', openedAt: at(13, 9, 40), openedBy: 'Luca', createdAt: at(13, 9, 40), updatedAt: at(13, 9, 40) })
await insert('LotRecall', { id: RC2, lotId: lot2201, reason: 'reflective strip peels', status: 'CLOSED', openedAt: at(2, 11, 0, 9), openedBy: 'Marco',
  closedAt: at(30, 15, 0, 9), closedBy: 'Luca', notes: 'All units back from buyers', createdAt: at(2, 11, 0, 9), updatedAt: at(30, 15, 0, 9) })
// 18 serials: 10 of LOT-2411 (WHT-M: 5 shipped, 1 returned, 1 reserved, 3 available), 8 of LOT-2460 (WHT-L: 6 available, 1 shipped, 1 disposed)
const SERIALS: Array<[string, string, string, string]> = [
  ...[412, 413, 414, 416, 417].map((n): [string, string, string, string] => [`XH-M-00${n}`, 'XAVIA-HLM-WHT-M', 'LOT-2411', 'SHIPPED']),
  ['XH-M-00419', 'XAVIA-HLM-WHT-M', 'LOT-2411', 'RETURNED'], ['XH-M-00415', 'XAVIA-HLM-WHT-M', 'LOT-2411', 'RESERVED'],
  ...[418, 420, 421].map((n): [string, string, string, string] => [`XH-M-00${n}`, 'XAVIA-HLM-WHT-M', 'LOT-2411', 'AVAILABLE']),
  ...[101, 103, 104, 105, 106, 107].map((n): [string, string, string, string] => [`XH-L-00${n}`, 'XAVIA-HLM-WHT-L', 'LOT-2460', 'AVAILABLE']),
  ['XH-L-00108', 'XAVIA-HLM-WHT-L', 'LOT-2460', 'SHIPPED'], ['XH-L-00102', 'XAVIA-HLM-WHT-L', 'LOT-2460', 'DISPOSED'],
]
for (const [i, [sn, sku, lot, status]] of SERIALS.entries()) {
  await insert('SerialNumber', { id: id.of('serial', sn), productId: pid(sku), serialNumber: sn, lotId: lotId.get(lot)!, status,
    locationId: ['AVAILABLE', 'RESERVED'].includes(status) ? LOC.main : null, receivedAt: lot === 'LOT-2411' ? at(12, 10, 0, 9) : at(28, 10, 0, 10),
    shippedAt: status === 'SHIPPED' ? at(16 + (i % 5), 11, 0, 9) : null, returnedAt: status === 'RETURNED' ? at(4, 10, 0, 10) : null,
    disposedAt: status === 'DISPOSED' ? at(2, 10, 0) : null, notes: status === 'DISPOSED' ? 'Scrap' : null, createdAt: at(12, 10, 0, 9), updatedAt: now })
}
const lotsExpiring30d = LOTS.filter((l) => l.exp && l.exp.getTime() - now.getTime() <= 30 * 86_400_000).length
const lotsExpiring90d = LOTS.filter((l) => l.exp && l.exp.getTime() - now.getTime() <= 90 * 86_400_000).length

/* ═══ 8. movements: board rows, the 10 adjust reasons, transfers, generated sales/receipts, initial loads ═══════════ */
// The 10 adjust sub-reasons (StockWorkspace SUB_REASON_OPTIONS): schema reason + "[SUB] note" (OTHER: no prefix).
ev(LOC.main, 'MOSS-BAG-GRN-12', { at: at(14, 10, 33), change: -1, reason: 'WRITE_OFF', notes: '[DAMAGE] Torn strap', actor: 'Sara' })
ev(LOC.main, 'MOSS-BOOT-BRN-43', { at: at(13, 18, 12), change: -1, reason: 'WRITE_OFF', notes: '[DETERIORATION] Sole split', actor: 'Sara' })
ev(LOC.main, 'MOSS-KEY-OLV', { at: at(12, 15, 44), change: -3, reason: 'WRITE_OFF', notes: '[DESTRUCTION] Faulty batch, destroyed', actor: 'Luca' })
ev(LOC.main, 'AIREON-VEST-YEL-L', { at: at(14, 9, 40), change: -1, reason: 'MANUAL_ADJUSTMENT', notes: '[INTERNAL_USE] Shop display', actor: 'Marco' })
ev(LOC.main, 'XAVIA-GLV-RED-M', { at: at(13, 11, 20), change: 2, reason: 'INVENTORY_COUNT', notes: '[RECOUNT] Found behind shelf', actor: 'Sara', refType: 'CycleCount', refId: countIds.K3 })
ev(LOC.main, 'XAVIA-GLV-RED-S', { at: at(11, 17, 5), change: -1, reason: 'WRITE_OFF', notes: '[THEFT] Missing after the shop event', actor: 'Marco' })
ev(LOC.main, 'GALE-GLV-BLK-M', { at: at(10, 14, 30), change: -1, reason: 'WRITE_OFF', notes: '[SCRAP] Stitching failed QC', actor: 'Luca' })
ev(LOC.main, 'AIREON-PNT-GRY-30', { at: at(9, 10, 15), change: 1, reason: 'MANUAL_ADJUSTMENT', notes: '[FOUND] Found in the returns bin', actor: 'Sara' })
ev(LOC.main, 'AIREON-HLM-WHT-58', { at: at(8, 16, 0), change: 1, reason: 'MANUAL_ADJUSTMENT', notes: 'Correction after supplier call', actor: 'Marco' })
// (INITIAL_LOAD = the opening rows below.) Board S04 rows:
ev(LOC.main, 'GALE-JKT-BLK-L', { at: at(14, 10, 41), change: -1, reason: 'ORDER_PLACED', notes: 'Amazon IT 402-8812345-1102231 shipped', actor: 'system:order-sync', refType: 'Order', refId: '402-8812345-1102231' })
ev(LOC.main, 'XAVIA-HLM-WHT-M', { at: at(14, 9, 58), change: 4, reason: 'INBOUND_RECEIVED', notes: 'PO-2026-117', actor: 'Luca', lotId: lotId.get('LOT-2411') })
// Transfers: out at the source when shipped, in at the destination when received, lost booked at the destination (0 units). Their document is the transfer, as the API writes it.
for (const t of TRANSFERS) {
  const num = `TR-${String(t.n).padStart(6, '0')}`
  const ref = id.of('transfer', `TR-${String(t.n).padStart(6, '0')}`)
  for (const [sku, , shipped, received, lost] of t.lines) {
    if (shipped && t.shipped) ev(t.from, sku, { at: t.shipped, change: -shipped, reason: 'TRANSFER_OUT', notes: num, actor: t.by, refType: 'StockTransfer', refId: ref })
    const recvAt = t.received ?? (t.n === 128 ? at(14, 9, 12) : null)
    if (received && recvAt) ev(t.to, sku, { at: recvAt, change: received, reason: 'TRANSFER_IN', notes: num, actor: t.n === 128 ? 'Marco' : t.by, refType: 'StockTransfer', refId: ref })
    if (lost && t.closed) ev(t.to, sku, { at: t.closed, change: 0, reason: 'TRANSIT_LOST', notes: `${num}: ${lost} lost in transit`, actor: t.by, refType: 'StockTransfer', refId: ref })
  }
}
// TR-000130 holds: the RESERVATION_CREATED row the API links a transfer hold by (referenceType StockTransferLine).
for (const [sku, rid] of transferHold) {
  ev(LOC.main, sku, { at: at(12, 10, 20), change: 0, reason: 'RESERVATION_CREATED', notes: 'TR-000130 · reserved at source', actor: 'a.rossi',
    refType: 'StockTransferLine', refId: transferLineId.get(`130|${sku}`)!, reservationId: rid })
}
// Generated history: sales over 1–14 Dec (A 4 · B 3 · else 1) and a receipt on 3 Dec for a third of the SKUs.
for (const l of levels) {
  const h = hash(l.sku + l.loc)
  if (l.loc === LOC.main) {
    const n = ABC[l.sku] === 'A' ? 4 : ABC[l.sku] === 'B' ? 3 : 1
    for (let i = 0; i < n; i++) {
      ev(l.loc, l.sku, { at: at(1 + ((h + i * 5) % 13), 9 + ((h + i) % 9), (h + i * 7) % 60), change: -1, reason: 'ORDER_PLACED', notes: 'Order shipped', actor: 'system:order-sync' })
    }
    if (h % 3 === 0) ev(l.loc, l.sku, { at: at(3, 10, 0), change: 2 + (h % 4), reason: 'INBOUND_RECEIVED', notes: `PO-2026-1${String(h % 90).padStart(2, '0')}`, actor: 'Luca' })
  } else if (l.qty > 0) {
    ev(l.loc, l.sku, { at: at(2 + (h % 11), 11 + (h % 7), h % 60), change: -1, reason: 'ORDER_PLACED', notes: 'Shop sale', actor: 'system:pos' })
  }
}
// Every ledger adds up: balances are counted back from today's quantity; a dip below 0 gets a sale after the last
// incoming row (which raises the earlier balances and keeps today's), then the opening row is the INITIAL_LOAD.
let movementRows = 0
const lastMove = new Map<string, Date>()
const fbaChanges24h = 12
for (const l of levels) {
  const k = `${l.loc}|${l.sku}`
  const list = (events.get(k) ?? []).slice()
  for (let guard = 0; guard < 50; guard++) {
    list.sort((a, b) => a.at.getTime() - b.at.getTime())
    let bal = l.qty, minBal = l.qty
    for (let i = list.length - 1; i >= 0; i--) { bal -= list[i].change; minBal = Math.min(minBal, bal) }
    if (minBal >= 0) break
    const lastIn = [...list].reverse().find((e) => e.change > 0)!
    list.push({ at: later(lastIn.at, 45), change: -1, reason: 'ORDER_PLACED', notes: 'Order shipped', actor: 'system:order-sync' })
  }
  list.sort((a, b) => a.at.getTime() - b.at.getTime())
  const opening = l.qty - list.reduce((s, e) => s + e.change, 0)
  if (opening > 0) list.unshift({ at: at(1, 9, 0, 9), change: opening, reason: 'MANUAL_ADJUSTMENT', notes: '[INITIAL_LOAD] Opening stock', actor: 'Sara' })
  let balance = 0
  for (const e of list) {
    const before = balance
    balance += e.change
    await insert('StockMovement', { id: id.next('mv'), productId: pid(l.sku), warehouseId: WH[l.loc], locationId: l.loc, change: e.change, balanceAfter: balance,
      quantityBefore: before, reason: e.reason, referenceType: e.refType ?? null, referenceId: e.refId ?? null, notes: e.notes ?? null, actor: e.actor ?? null,
      reservationId: e.reservationId ?? null, lotId: e.lotId ?? null, binId: l.loc === LOC.main && l.bin ? binId(l.bin) : null,
      cogsCents: e.reason === 'WRITE_OFF' ? Math.round(-e.change * costOf(l.sku) * 100) : null, createdAt: e.at })
    movementRows++
  }
  if (balance !== l.qty) fail(`${k}: ledger ends at ${balance}, level is ${l.qty}`)
  if (list.length) lastMove.set(l.id, list[list.length - 1].at)
}
// FBA reads (ledger rows only — the FBA levels are base's and are NOT changed): Amazon's number moved, Nexus did not.
for (const [i, f] of fbaLevels.slice(0, fbaChanges24h).entries()) {
  const change = (i % 3) - 2 || 1
  await insert('StockMovement', { id: id.next('fbaread'), productId: f.productId, locationId: f.locationId, change, balanceAfter: f.quantity,
    quantityBefore: f.quantity - change, reason: 'SYNC_RECONCILIATION', referenceType: 'AmazonFBASync', notes: `FBA sweep: fulfillableQuantity ${f.quantity - change} → ${f.quantity}`,
    actor: 'system:amazon-inventory-cron', createdAt: later(now, -(60 + i * 95)) })
  movementRows++
}
for (const [lid, t] of lastMove) await q(`UPDATE "StockLevel" SET "lastUpdatedAt" = $2 WHERE id = $1`, [lid, t])
const adjustReasons = ['OTHER', 'DAMAGE', 'DETERIORATION', 'THEFT', 'SCRAP', 'DESTRUCTION', 'INTERNAL_USE', 'FOUND', 'RECOUNT', 'INITIAL_LOAD']
const adjustSeen = (await q(`SELECT DISTINCT COALESCE(substring(notes from '^\\[([A-Z_]+)\\]'), 'OTHER') AS r FROM "StockMovement"
  WHERE id LIKE 'isr2\\_st\\_mv\\_%' AND reason IN ('MANUAL_ADJUSTMENT', 'WRITE_OFF', 'INVENTORY_COUNT')`)).rows.map((r) => r.r as string)
for (const r of adjustReasons) if (!adjustSeen.includes(r)) fail(`adjust reason ${r} has no movement`)

// Settled reservation history (Consumed / Released tabs): not in `reserved`.
for (let i = 0; i < 17; i++) {
  const p = CAT[(i * 7) % CAT.length]
  const made = daysAgo(2 + i, 10, 0)
  await insert('StockReservation', { id: id.next('resdone'), stockLevelId: lv(LOC.main, p.sku).id, quantity: 1, reason: 'OPEN_ORDER', kind: 'HARD',
    expiresAt: later(made, 3 * 1440), consumedAt: i < 12 ? later(made, 600) : null, releasedAt: i >= 12 ? later(made, 300) : null, createdAt: made })
}

/* ═══ 9. cost layers (valuation) + 2025 year-end snapshot ══════════════════════════════════════ */
for (const l of levels.filter((x) => x.qty > 0)) {
  const h = hash(l.sku)
  await insert('StockCostLayer', { id: id.next('layer'), productId: pid(l.sku), locationId: l.loc, receivedAt: at(1 + (h % 28), 10, 0, 10 + (h % 2)),
    unitCost: costOf(l.sku), unitsReceived: l.qty + (h % 5), unitsRemaining: l.qty, costCurrency: 'EUR', unitCostVatExcluded: true, createdAt: at(1, 10, 0, 10) })
}
const ownUnits = levels.reduce((s, l) => s + l.qty, 0)
const ownValueCents = levels.reduce((s, l) => s + Math.round(l.qty * costOf(l.sku) * 100), 0)
await insert('YearEndSnapshot', { id: id.of('yearend', '2025'), year: 2025, asOf: new Date(Date.UTC(2025, 11, 31, 22, 59)), snapshotAt: new Date(Date.UTC(2026, 0, 2, 9, 0)),
  totalUnits: 1112, totalValueEurCents: 5_384_220, layerCount: 214, byLocation: { 'IT-MAIN': { units: 902, valueCents: 4_310_400 }, 'IT-RICCIONE': { units: 210, valueCents: 1_073_820 } },
  byMethod: { method: 'WAC' }, byCurrency: { EUR: 5_384_220 }, vatTreatment: { excluded: true }, notes: 'Rimanenze finali 2025 (sample)' })

/* ═══ 10. stockouts (S15): 31 in the window, 14 still out ═══════════════════════════════════════ */
const openOut: Array<[string, string]> = [...levels.filter((l) => l.qty === 0).map((l): [string, string] => [l.loc, l.sku]),
  [LOC.main, 'GALE-JKT-BLK-M'], [LOC.main, 'XAVIA-HLM-BLK-M']]   // available 0 (all on hand reserved)
let stockouts = 0, stockoutsOpen = 0
for (const [i, [loc, sku]] of openOut.entries()) {
  const started = sku === 'GALE-JKT-BLK-M' && loc === LOC.main ? at(9, 14, 0) : sku === 'AIREON-VEST-YEL-M' ? at(28, 12, 0, 11) : daysAgo(2 + (i * 3) % 20, 8, 0)
  await insert('StockoutEvent', { id: id.next('stockout'), productId: pid(sku), sku, locationId: loc, startedAt: started, detectedBy: i % 2 ? 'cron' : 'movement',
    velocityAtStart: [2.2, 0.3, 0.5, 0.8, 1.2][i % 5], unitCostCents: Math.round(costOf(sku) * 100), sellingPriceCents: Math.round((BY.get(sku)?.unitPrice ?? 50) * 100),
    marginCentsPerUnit: Math.round(((BY.get(sku)?.unitPrice ?? 50) - costOf(sku)) * 100), notes: sku === 'GALE-JKT-BLK-M' ? 'PO-1310 due 18 Dec' : loc === LOC.ric ? 'shop only' : null })
  stockouts++; stockoutsOpen++
}
const CLOSED_OUT: Array<[string, number, number, number, number, string, string | null]> = [   // sku, start (day, month), days, pace, found by, note
  ['XAVIA-HLM-WHT-S', 2, 12, 6, 1.2, 'movement', null], ['MOSS-BOOT-BRN-43', 20, 11, 11, 0.8, 'movement', 'late supplier'], ['GALE-GLV-BLK-M', 14, 11, 2, 0.5, 'movement', null]]
for (let i = 0; CLOSED_OUT.length < 17; i++) {
  const p = CAT[(i * 5 + 3) % CAT.length]
  CLOSED_OUT.push([p.sku, 1 + ((i * 7) % 27), 9 + (i % 3), 1 + (i % 6), 0.3 + (i % 4) * 0.4, i % 2 ? 'cron' : 'movement', null])
}
for (const [sku, d, m, days, pace, by, note] of CLOSED_OUT) {
  const start = at(d, 9, 0, m)
  const lostUnits = Math.round(days * pace)
  const price = BY.get(sku)?.unitPrice ?? 50
  await insert('StockoutEvent', { id: id.next('stockout'), productId: pid(sku), sku, locationId: LOC.main, startedAt: start, endedAt: later(start, days * 1440),
    detectedBy: by, closedBy: 'movement', velocityAtStart: pace, durationDays: days, estimatedLostUnits: lostUnits, estimatedLostRevenue: Math.round(lostUnits * price * 100),
    estimatedLostMargin: Math.round(lostUnits * (price - costOf(sku)) * 100), unitCostCents: Math.round(costOf(sku) * 100), sellingPriceCents: Math.round(price * 100),
    marginCentsPerUnit: Math.round((price - costOf(sku)) * 100), notes: note })
  stockouts++
}

/* ═══ 11. sync control (S13–S19) ═══════════════════════════════════════════════════════════════ */
await insert('ChannelConnection', { id: CONN.ebayOutlet, channelType: 'EBAY', displayName: 'ISR2 EBAY DE outlet (no credentials)', isActive: true,
  isPrimary: false, sortOrder: 5, marketplace: 'DE', externalAccountId: 'isr2-ebay-de-outlet', accountLabel: 'DE outlet', updatedAt: now })
// Policies (S16): 6 rows; the Sells-from lists are their own rows (Amazon EU group = one row per EU market, eBay IT).
const POLICIES: Array<[string, string, string | null, boolean, string, Date]> = [
  ['AMAZON', '*', null, false, 'FOLLOW', at(2, 10, 0, 10)], ['EBAY', '*', null, false, 'FOLLOW', at(2, 10, 0, 10)],
  ['EBAY', '*', CONN.ebayOutlet, false, 'PAUSED', at(11, 16, 20)], ['EBAY', 'DE', null, false, 'FOLLOW', at(20, 10, 0, 11)],
  ['SHOPIFY', '*', null, false, 'FOLLOW', at(2, 10, 0, 10)], ['ETSY', '*', null, true, 'PAUSED', at(9, 17, 2)],
]
const policyIds: Record<string, string> = {}
for (const [ch, m, conn, paused, mode, when] of POLICIES) {
  const key = `${ch}_${m === '*' ? 'all' : m}${conn ? '_outlet' : ''}`
  policyIds[key] = id.of('policy', key)
  await insert('SyncChannelPolicy', { id: policyIds[key], channel: ch, marketplace: m, channelConnectionId: conn, pushesPaused: paused,
    newListingDefaultMode: mode, newListingModeSetAt: mode === 'PAUSED' ? when : null, sourceLocationCodes: [], createdAt: when, updatedAt: when })
}
const EU = ['IT', 'DE', 'FR', 'ES', 'NL', 'BE', 'PL', 'SE', 'IE']
for (const m of EU) {
  await insert('SyncChannelPolicy', { id: id.of('sellsfrom', `amazon_${m}`), channel: 'AMAZON', marketplace: m, channelConnectionId: null, pushesPaused: false,
    newListingDefaultMode: 'FOLLOW', sourceLocationCodes: ['IT-MAIN', 'IT-RICCIONE'], createdAt: at(9, 11, 40), updatedAt: at(9, 11, 40) })
}
await insert('SyncChannelPolicy', { id: id.of('sellsfrom', 'ebay_IT'), channel: 'EBAY', marketplace: 'IT', channelConnectionId: null, pushesPaused: false,
  newListingDefaultMode: 'FOLLOW', sourceLocationCodes: ['IT-MAIN'], createdAt: at(2, 10, 0, 10), updatedAt: at(2, 10, 0, 10) })

// What the server's Follow math gives (sync-control-core): the market's Sells from, else the location routes.
const routedAvail = (channel: string, market: string, sku: string, own: string[] = []) => {
  if (own.length) return null   // the listing's own Sells from is only ever IT-OVF here, which holds nothing: UNCOUNTED
  if (channel === 'AMAZON' && EU.includes(market)) return availOf(LOC.main, sku) + (levelOf.has(`${LOC.ric}|${sku}`) ? availOf(LOC.ric, sku) : 0)
  if (channel === 'EBAY' && market === 'IT') return availOf(LOC.main, sku)
  const ric = (channel === 'AMAZON' && ['IT', 'DE'].includes(market)) || channel === 'EBAY'
  return availOf(LOC.main, sku) + (ric && levelOf.has(`${LOC.ric}|${sku}`) ? availOf(LOC.ric, sku) : 0)
}
const allAvail = (sku: string) => availOf(LOC.main, sku) + (levelOf.has(`${LOC.ric}|${sku}`) ? availOf(LOC.ric, sku) : 0)
type L = { sku: string; ch: string; m: string; conn: string; fba?: boolean; buffer?: number; pin?: number; pinnedUntil?: Date; paused?: boolean; pausedUntil?: Date
  closed?: boolean; own?: string[]; live?: number; failed?: string }
const LIST: L[] = []
const AMZ_FAMS = ['GALE-JKT-BLK', 'XAVIA-HLM-WHT', 'AIREON-VEST-YEL', 'MOSS-BOOT-BRN', 'AIREON-PNT-GRY']
for (const p of CAT.filter((x) => AMZ_FAMS.some((f) => x.sku.startsWith(`${f}-`)))) {
  for (const m of ['IT', 'DE']) {
    if (p.fba?.[m]) LIST.push({ sku: p.sku, ch: 'AMAZON', m, conn: CONN.amazon, fba: true })
    else LIST.push({ sku: p.sku, ch: 'AMAZON', m, conn: CONN.amazon, buffer: p.sku === 'GALE-JKT-BLK-L' ? 1 : 0 })
  }
  for (const m of ['FR', 'ES']) if (p.fba?.[m]) LIST.push({ sku: p.sku, ch: 'AMAZON', m, conn: CONN.amazon, fba: true })
}
LIST.push({ sku: 'AIREON-VEST-YEL-L', ch: 'AMAZON', m: 'ES', conn: CONN.amazon, closed: true })
LIST.push({ sku: 'AIREON-VEST-YEL-M', ch: 'AMAZON', m: 'ES', conn: CONN.amazon, closed: true })
LIST.push({ sku: 'MOSS-JKT-OLV-M', ch: 'AMAZON', m: 'GB', conn: CONN.amazon })
// Sold on FBA and run out there: no Amazon stock row at all, stock at our own warehouse. It must still be Out on the Amazon lane.
LIST.push({ sku: 'XAVIA-GLV-BLK-L', ch: 'AMAZON', m: 'IT', conn: CONN.amazon, fba: true })
LIST.push({ sku: 'AIREON-HLM-WHT-58', ch: 'AMAZON', m: 'IT', conn: CONN.amazon, failed: 'Amazon 429 throttled' })
for (const sku of ['XAVIA-GLV-RED-S', 'XAVIA-GLV-RED-M', 'XAVIA-GLV-RED-L', 'XAVIA-GLV-RED-XL', 'AIREON-VEST-YEL-M', 'AIREON-VEST-YEL-L', 'AIREON-VEST-YEL-XL',
  'AIREON-HLM-BLK-56', 'AIREON-HLM-BLK-58', 'AIREON-HLM-BLK-60', 'AIREON-HLM-BLK-62', 'MOSS-BOOT-BRN-42', 'MOSS-BOOT-BRN-43', 'MOSS-BOOT-BRN-44',
  'MOSS-BAG-GRN-12', 'GALE-GLV-BLK-M', 'GALE-GLV-BLK-L', 'AIREON-HLM-WHT-58', 'MOSS-VEST-GRN-M']) {   // MOSS-VEST-GRN-M also has a free unit in IT-RICCIONE, which eBay IT does not sell from
  const l: L = { sku, ch: 'EBAY', m: 'IT', conn: CONN.ebay }
  if (sku === 'XAVIA-GLV-RED-M') l.pin = 8
  if (sku === 'XAVIA-GLV-RED-S') l.paused = true
  if (sku === 'XAVIA-GLV-RED-L') l.live = routedAvail('EBAY', 'IT', sku)! - 2
  if (sku === 'AIREON-HLM-WHT-58') l.failed = 'DEAD: eBay 21916750: listing ended on eBay'
  LIST.push(l)
}
for (const s of ['56', '58', '60', '62']) LIST.push({ sku: `AIREON-HLM-BLK-${s}`, ch: 'EBAY', m: 'DE', conn: CONN.ebayOutlet, own: ['IT-OVF'], live: 0 })
for (const p of CAT) {
  const l: L = { sku: p.sku, ch: 'SHOPIFY', m: 'GLOBAL', conn: CONN.shopify }
  if (p.sku === 'MOSS-BAG-GRN-12') { l.paused = true; l.pausedUntil = at(16, 18, 0) }
  if (p.sku === 'AIREON-VEST-YEL-XL') { l.pin = 5; l.pinnedUntil = at(20, 12, 0) }
  if (p.sku === 'GALE-JKT-BLK-S') { l.live = allAvail(p.sku) + 2; l.failed = 'Shopify 429 too many calls' }   // publishes 2 more than all own stock
  if (p.sku === 'XAVIA-HLM-WHT-L') l.live = allAvail(p.sku) + 2
  if (p.sku === 'AIREON-VEST-YEL-M') l.live = Math.max(0, routedAvail('SHOPIFY', 'GLOBAL', p.sku)! - 3)
  LIST.push(l)
}
for (const sku of ['MOSS-BOOT-BRN-42', 'MOSS-BOOT-BRN-43', 'MOSS-BOOT-BRN-44', 'MOSS-BAG-GRN-12', 'MOSS-VEST-GRN-M', 'MOSS-PNT-GRN-30', 'MOSS-PNT-GRN-32', 'MOSS-PNT-GRN-34']) {
  LIST.push({ sku, ch: 'ETSY', m: 'GLOBAL', conn: CONN.etsy })
}
const MODE: Record<string, number> = {}
let driftRows = 0
const listingIds: Record<string, string> = {}
for (const l of LIST) {
  const key = `${l.sku}|${l.ch}|${l.m}`
  const lid = id.of('listing', `${l.ch}_${l.m}_${l.sku}`)
  listingIds[key] = lid
  const policyHeld = l.ch === 'ETSY'
  const routed = routedAvail(l.ch, l.m, l.sku, l.own)
  const mode = l.fba ? 'FBA' : l.closed ? 'CLOSED' : policyHeld ? 'PAUSED_POLICY' : l.paused ? 'PAUSED' : l.pin != null ? 'PINNED' : routed == null ? 'UNCOUNTED' : 'FOLLOW'
  const intended = mode === 'FOLLOW' ? Math.max(0, routed! - (l.buffer ?? 0)) : mode === 'PINNED' ? l.pin! : null
  // Live never exceeds own stock (else /stock/pool-drift lists it), except the two drawn pool-drift rows; FBA rows carry no number here.
  const live = l.fba ? null : l.closed ? 0 : l.pin != null ? l.pin : l.live ?? (intended ?? Math.min(allAvail(l.sku), 3))
  if (intended != null && live != null && intended !== live) driftRows++
  MODE[mode] = (MODE[mode] ?? 0) + 1
  await insert('ChannelListing', { id: lid, productId: pid(l.sku), channelMarket: `${l.ch}_${l.m}`, channel: l.ch, region: l.m, marketplace: l.m,
    channelConnectionId: l.conn, channelSku: l.sku, title: `${BY.get(l.sku)!.title} ${BY.get(l.sku)!.variant}`, fulfillmentMethod: l.fba ? 'FBA' : 'FBM',
    listingStatus: 'ACTIVE', isPublished: true, offerActive: !l.closed, quantity: live, quantityOverride: l.pin ?? null, followMasterQuantity: l.pin == null,
    stockBuffer: l.buffer ?? 0, syncPaused: !!l.paused, pausedUntil: l.pausedUntil ?? null, pinnedUntil: l.pinnedUntil ?? null, sourceLocationCodes: l.own ?? [],
    offerClosedAt: l.closed ? at(1, 10, 0) : null, offerClosedBy: l.closed ? 'Sara' : null, offerCloseReason: l.closed ? 'Not sold in Spain this winter' : null,
    lastSyncStatus: l.failed ? 'FAILED' : 'SUCCESS', lastSyncError: l.failed ?? null, lastSyncedAt: l.failed ? at(14, 10, 12) : at(14, 10, 40), version: 1, updatedAt: at(14, 10, 40) })
}
// Shared eBay variants (S13a): one multi-variation item for GALE-JKT-BLK; L pinned until 21 Dec, M excluded until 18 Dec.
const MEMBERS = ['S', 'M', 'L', 'XL', 'XXL']
const memberIds: Record<string, string> = {}
for (const s of MEMBERS) {
  const sku = `GALE-JKT-BLK-${s}`
  const pinned = s === 'L' ? 5 : null
  const excluded = s === 'M'
  const mid = id.of('member', sku)
  memberIds[sku] = mid
  const follow = availOf(LOC.main, sku)
  const mode = excluded ? 'EXCLUDED' : pinned != null ? 'PINNED' : 'FOLLOW'
  MODE[mode] = (MODE[mode] ?? 0) + 1
  await insert('SharedListingMembership', { id: mid, marketplace: 'IT', sku, itemId: '256391744410', parentSku: 'GALE-JKT-BLK', productId: pid(sku),
    variationSpecifics: { Color: 'Black', Size: s }, price: 189, status: 'ACTIVE', followPool: !excluded, stockBuffer: 0, pinnedQuantity: pinned,
    pinnedUntil: pinned != null ? at(21, 9, 0) : null, pausedUntil: excluded ? at(18, 18, 0) : null, lastQtyPushed: excluded ? 0 : pinned ?? follow,
    lastPushedAt: at(14, 10, 39), channelConnectionId: CONN.ebay, updatedAt: at(14, 10, 39) })
}
// Push failures (S19): 2 FAILED + 1 dead, retries used up, no next retry: no worker or heal would pick them up here.
const PUSH: Array<[string, string, string, string, boolean, string]> = [
  ['GALE-JKT-BLK-S|SHOPIFY|GLOBAL', 'SHOPIFY', 'GLOBAL', 'Shopify 429 too many calls', false, '429'],
  ['AIREON-HLM-WHT-58|AMAZON|IT', 'AMAZON', 'IT', 'Amazon 429 throttled', false, '429'],
  ['AIREON-HLM-WHT-58|EBAY|IT', 'EBAY', 'IT', 'eBay 21916750: listing ended on eBay', true, '21916750'],
]
const pushIds: string[] = []
for (const [key, ch, region, msg, dead, code] of PUSH) {
  const qid = id.next('push')
  pushIds.push(qid)
  const sku = key.split('|')[0]
  await insert('OutboundSyncQueue', { id: qid, productId: pid(sku), channelListingId: listingIds[key], targetChannel: ch, targetRegion: region, syncStatus: 'FAILED',
    payload: { quantity: allAvail(sku), source: 'CASCADE' }, errorMessage: msg, errorCode: code, retryCount: 3, maxRetries: 3, nextRetryAt: null,
    syncType: 'QUANTITY_UPDATE', channelConnectionId: listingIds[key].includes('_ebay_') ? CONN.ebay : ch === 'AMAZON' ? CONN.amazon : CONN.shopify,
    isDead: dead, diedAt: dead ? daysAgo(2, 9, 0) : null, createdAt: dead ? daysAgo(2, 8, 0) : at(14, 9, 58), updatedAt: dead ? daysAgo(2, 9, 0) : at(14, 10, 12) })
}
// Channel reports (S19b): 5 open (1 review needed), plus settled ones.
const REPORTS: Array<[string, string, number, number, string, Date]> = [
  ['MOSS-BOOT-BRN-43', 'SHOPIFY', 2, 0, 'REVIEW_NEEDED', at(14, 10, 5)], ['GALE-GLV-BLK-M', 'SHOPIFY', 10, 4, 'PENDING', at(14, 9, 40)],
  ['AIREON-VEST-YEL-M', 'EBAY', 15, 9, 'PENDING', at(14, 8, 55)], ['XAVIA-HLM-WHT-L', 'AMAZON', 6, 13, 'PENDING', at(14, 4, 15)],
  ['MOSS-PNT-GRN-32', 'SHOPIFY', 5, 3, 'PENDING', at(14, 3, 30)],
  ['GALE-JKT-BLK-L', 'SHOPIFY', 9, 9, 'AUTO_APPLIED', at(12, 11, 0)], ['XAVIA-GLV-RED-M', 'SHOPIFY', 10, 12, 'APPLIED', at(11, 15, 0)], ['MOSS-BAG-GRN-12', 'EBAY', 6, 4, 'IGNORED', at(10, 9, 0)],
]
for (const [i, [sku, ch, local, reported, status, when]] of REPORTS.entries()) {
  await insert('ChannelStockEvent', { id: id.next('chreport'), channel: ch, channelEventId: `isr2-${ch.toLowerCase()}-${1000 + i}`, productId: pid(sku), sku, locationId: LOC.main,
    channelReportedQty: reported, localQtyAtObservation: local, drift: reported - local, status, resolution: status === 'IGNORED' ? 'eBay promotion hold' : null,
    resolvedByUserId: ['APPLIED', 'IGNORED'].includes(status) ? 'Sara' : null, resolvedAt: ['APPLIED', 'IGNORED', 'AUTO_APPLIED'].includes(status) ? later(when, 30) : null, createdAt: when, updatedAt: when })
}
const reportsOpen = REPORTS.filter(([, , , , s]) => ['PENDING', 'REVIEW_NEEDED'].includes(s)).length
// "Your upload vs pool": read-backs, 9 in 7 days (3 inside the last 24 h, which the live overview reads).
const READBACK: Array<[string, string, number, number, Date]> = [
  ['GALE-JKT-BLK-S', 'SHOPIFY', 5, 3, at(14, 10, 12)], ['MOSS-BOOT-BRN-42', 'EBAY', 4, 2, at(14, 9, 30)], ['AIREON-HLM-BLK-58', 'AMAZON', 6, 4, at(14, 4, 15)],
  ...[1, 2, 3, 4, 5, 6].map((d): [string, string, number, number, Date] => [CAT[d * 6].sku, ['SHOPIFY', 'EBAY', 'AMAZON'][d % 3], 3 + d % 3, 1 + d % 2, daysAgo(d, 11, 0)]),
]
for (const [sku, ch, uploaded, pool, when] of READBACK) {
  await insert('SyncHealthLog', { id: id.next('readback'), channel: ch, errorType: 'QUANTITY_MISMATCH', severity: 'INFO', productId: pid(sku),
    errorMessage: `${sku}: the channel showed ${uploaded}, the pool backs ${pool}; restored to ${pool}`, conflictType: 'CHANNEL_QTY_READBACK',
    conflictData: { uploaded, pool }, resolutionStatus: 'RESOLVED', resolvedAt: later(when, 1), duplicateVariationIds: [], createdAt: when, updatedAt: when })
}
// History (S18): what committed, before → after.
const AUDIT: Array<[Date, string, string, string, string, string, unknown, unknown, string | null]> = [
  [at(14, 10, 38), 'Sara', 'LISTING', listingIds['XAVIA-GLV-RED-M|EBAY|IT'], 'XAVIA-GLV-RED-M · eBay IT', 'followMasterQuantity', true, false, 'Pin…'],
  [at(14, 10, 38), 'Sara', 'MEMBERSHIP', memberIds['GALE-JKT-BLK-L'], 'GALE-JKT-BLK-L · #256391744410', 'pinnedQuantity', null, 5, 'Pin… shared number'],
  [at(14, 10, 38), 'Sara', 'MEMBERSHIP', memberIds['GALE-JKT-BLK-L'], 'GALE-JKT-BLK-L · #256391744410', 'pinnedUntil', null, at(21, 9, 0).toISOString(), 'Pin… with end'],
  [at(14, 9, 12), 'excel:Sara', 'LISTING', listingIds['MOSS-BAG-GRN-12|SHOPIFY|GLOBAL'], 'MOSS-BAG-GRN-12 · Shopify', 'syncPaused', false, true, 'Excel import'],
  [at(14, 9, 12), 'excel:Sara', 'LISTING', listingIds['MOSS-BAG-GRN-12|SHOPIFY|GLOBAL'], 'MOSS-BAG-GRN-12 · Shopify', 'pausedUntil', null, at(16, 18, 0).toISOString(), 'Excel import'],
  [at(14, 0, 1), 'system:end-times', 'LISTING', listingIds['GALE-JKT-BLK-XL|AMAZON|DE'] ?? listingIds['GALE-JKT-BLK-XL|AMAZON|IT'], 'GALE-JKT-BLK-XL · Amazon IT', 'pinnedUntil', at(14, 0, 0).toISOString(), null, 'End time reached: follows again'],
  [at(13, 15, 0), 'Marco', 'MEMBERSHIP', memberIds['GALE-JKT-BLK-M'], 'GALE-JKT-BLK-M · #256391744410', 'followPool', true, false, 'Exclude… until 18 Dec'],
  [at(12, 9, 0), 'Sara', 'LISTING', listingIds['AIREON-VEST-YEL-XL|SHOPIFY|GLOBAL'], 'AIREON-VEST-YEL-XL · Shopify', 'followMasterQuantity', true, false, 'Pin… until 20 Dec'],
  [at(11, 16, 20), 'Marco', 'POLICY', policyIds.EBAY_all_outlet, 'eBay · all markets · DE outlet', 'newListingDefaultMode', 'FOLLOW', 'PAUSED', 'New listings start held'],
  [at(10, 12, 5), 'Sara', 'LOCATION', LOC.ric, 'IT-RICCIONE', 'syncRoutes', [], ['AMAZON:IT', 'AMAZON:DE', 'EBAY'], 'Routes saved · products recascaded'],
  [at(10, 12, 0), 'Sara', 'LOCATION', LOC.ovf, 'IT-OVF', 'syncRoutes', [], ['SHOPIFY'], 'Routes saved'],
  [at(9, 17, 2), 'Sara', 'POLICY', policyIds.ETSY_all, 'Etsy · all markets', 'pushesPaused', false, true, 'photos being redone'],
  [at(9, 17, 2), 'Sara', 'POLICY', policyIds.ETSY_all, 'Etsy · all markets', 'newListingDefaultMode', 'FOLLOW', 'PAUSED', 'photos being redone'],
  [at(9, 11, 40), 'Sara', 'POLICY', id.of('sellsfrom', 'amazon_IT'), 'Amazon EU · market list', 'sourceLocationCodes', ['IT-MAIN'], ['IT-MAIN', 'IT-RICCIONE'], 'Sells from (dry run seen)'],
  [at(8, 15, 0), 'Luca', 'LISTING', listingIds['XAVIA-GLV-RED-S|EBAY|IT'], 'XAVIA-GLV-RED-S · eBay IT', 'syncPaused', false, true, 'Hold stock sync'],
  [at(5, 10, 0), 'Sara', 'LISTING', listingIds['GALE-JKT-BLK-L|AMAZON|IT'], 'GALE-JKT-BLK-L · Amazon IT', 'stockBuffer', 0, 1, 'Buffer'],
  [at(1, 10, 0), 'Sara', 'LISTING', listingIds['AIREON-VEST-YEL-L|AMAZON|ES'], 'AIREON-VEST-YEL-L · Amazon ES', 'syncPaused', false, false, 'Inactive set in the product sheet'],
  [at(20, 10, 0, 11), 'Sara', 'POLICY', policyIds.EBAY_DE, 'eBay · DE', 'newListingDefaultMode', null, 'FOLLOW', 'Policy added'],
]
for (const [when, actor, scopeType, scopeId, scopeName, field, before, after, reason] of AUDIT) {
  await insert('SyncControlAudit', { id: id.next('audit'), actor, scopeType, scopeId, scopeName, field,
    before: before == null ? null : JSON.stringify(before), after: after == null ? null : JSON.stringify(after), reason, createdAt: when })
}

/* ═══ 12. import / export (S11): 41 jobs in history, 128 SKU aliases ═══════════════════════════ */
const JOBS = 41
const importIds: string[] = []
for (let i = 0; i < JOBS; i++) importIds.push(id.of('import', String(41 - i).padStart(3, '0')))
for (let i = 0; i < JOBS; i++) {
  const nr = 41 - i                                    // #41 newest
  const created = i === 0 ? at(14, 9, 12) : daysAgo(Math.round(i * 2.3) + 1, 9 + (i % 8), (i * 13) % 60)
  const total = 20 + ((i * 37) % 200)
  const status = nr === 38 ? 'FAILED' : nr === 35 ? 'CANCELLED' : [40, 33, 27].includes(nr) ? 'PARTIAL' : 'APPLIED'
  const failed = status === 'FAILED' ? total : status === 'PARTIAL' ? 3 + (i % 5) : 0
  const skipped = status === 'FAILED' ? 0 : i % 4
  const succeeded = status === 'FAILED' ? 0 : status === 'CANCELLED' ? Math.floor(total / 3) : total - failed - skipped
  const revertedBy = nr === 30 ? importIds[41 - 31] : nr === 24 ? importIds[41 - 25] : null   // #30 reverted by #31, #24 by #25
  await insert('StockImportJob', { id: importIds[i], filename: i === 0 ? 'sync-control-export-14-dec.xlsx' : i === 1 ? 'stock-count-12-dec.xlsx' : `stock-${nr}.csv`,
    fileKind: i % 3 === 0 ? 'XLSX' : 'CSV', locationCode: i % 7 === 3 ? 'IT-RICCIONE' : 'IT-MAIN', mode: i % 2 ? 'ADJUST' : 'SET',
    target: i % 5 === 0 ? 'BOTH' : i % 5 === 1 ? 'CHANNEL' : 'WAREHOUSE', totalRows: total, succeeded, failed, skipped, status,
    appliedAt: ['APPLIED', 'PARTIAL'].includes(status) ? later(created, 3) : null, startedAt: later(created, 1), progressAt: later(created, 3), processedRows: status === 'CANCELLED' ? succeeded : total,
    errorSummary: status === 'FAILED' ? 'Every row failed: unknown location column' : failed ? `${failed} rows: SKU not found` : null,
    results: { sample: true }, createdBy: ['Sara', 'Marco', 'Luca', 'a.rossi'][i % 4], revertedByJobId: revertedBy, createdAt: created })
}
let aliases = 0
const ALIAS_SOURCES = ['STOCK_IMPORT', 'MANUAL', 'AUTO']
for (const [i, p] of CAT.entries()) {
  const raws = [p.sku.replace(/-/g, ''), `${p.sku} (old)`]
  if (i < 30) raws.push(`SUP-${hash(p.sku) % 100000}`)
  for (const raw of raws) {
    const alias = raw.toLowerCase().trim().replace(/\s+/g, ' ').replace(/[^\w\s-]/g, '')
    await insert('SkuAlias', { id: id.next('alias'), productId: pid(p.sku), alias, raw, source: ALIAS_SOURCES[(i + raw.length) % 3], createdAt: daysAgo(3 + (i % 60), 10, 0) })
    aliases++
  }
}

/* ═══ 13. products: stock and cost fields, every run ═══════════════════════════════════════════ */
const own = new Map<string, number>()
for (const l of levels) own.set(l.sku, (own.get(l.sku) ?? 0) + l.qty)
for (const [sku, productId] of PID) {
  if (!productId.startsWith('isr2_b_product_')) continue
  const sets: string[] = ['"totalStock" = $2', '"abcClass" = $3']
  const vals: unknown[] = [productId, own.get(sku) ?? 0, ABC[sku] ?? null]
  if (COST[sku] != null) { sets.push(`"costPrice" = $${vals.length + 1}`, `"weightedAvgCostCents" = $${vals.length + 2}`); vals.push(COST[sku], Math.round(COST[sku] * 100)) }
  sets.push(`"lowStockThreshold" = $${vals.length + 1}`); vals.push(SDATA[sku]?.reo ?? 10)
  await q(`UPDATE "Product" SET ${sets.join(', ')} WHERE id = $1`, vals)
}
const reorderAt = Object.fromEntries(Object.entries(SDATA).map(([sku, v]) => [sku, v.reo]))

/* ═══ 14. checks + counts ══════════════════════════════════════════════════════════════════════ */
const check = (await q(`SELECT count(*)::int AS bad FROM "StockLevel" sl WHERE sl.id LIKE 'isr2\\_st\\_level\\_%' AND (sl.available <> sl.quantity - sl.reserved
  OR sl.reserved <> COALESCE((SELECT sum(r.quantity) FROM "StockReservation" r WHERE r."stockLevelId" = sl.id AND r."releasedAt" IS NULL AND r."consumedAt" IS NULL), 0))`)).rows[0].bad
if (check) fail(`${check} levels: reserved ≠ Σ unreleased reservations or available ≠ on hand − reserved`)
const fbaTouched = (await q(`SELECT count(*)::int AS n FROM "StockLevel" sl JOIN "StockLocation" l ON l.id = sl."locationId" WHERE l.type = 'AMAZON_FBA' AND sl.id NOT LIKE 'isr2\\_b\\_%' AND sl.id LIKE 'isr2\\_%'`)).rows[0].n
if (fbaTouched) fail('an FBA level was written by this seed')

const mainLevels = levels.filter((l) => l.loc === LOC.main)
await finish('stock', {
  levels: levels.length, levelsItMain: mainLevels.length, levelsItRiccione: levels.length - mainLevels.length, mirrorLevels: MIRROR.length,
  ownUnits, ownUnitsItMain: mainLevels.reduce((s, l) => s + l.qty, 0), reservedUnits: levels.reduce((s, l) => s + l.reserved, 0),
  availableUnits: levels.reduce((s, l) => s + l.qty - l.reserved, 0), ownValueCents,
  reservations: RES.length, reservationsExpired, reservationsActiveNotExpired: RES.length - reservationsExpired, reservationsSettled: 17,
  transfers: TRANSFERS.length, transfersInTransit: inTransit.length, inTransitUnits, transfersOpen: TRANSFERS.filter((t) => ['DRAFT', 'READY', 'IN_TRANSIT', 'PARTLY_RECEIVED'].includes(t.status)).length,
  countsDue: DUE.length, countsCompleted: COUNTS.length, countsInProgress: 1, countsDraft: 1, countsCancelled: 1, countsAll: COUNTS.length + 3,
  movements: movementRows, fbaChanges24h, adjustReasons: adjustReasons.length,
  lotsActive: LOTS.length, lotsExpiring30d, lotsExpiring90d, recalls: 2, recallsOpen: 1, serials: SERIALS.length,
  stockouts, stockoutsOpen,
  syncRows: LIST.length + MEMBERS.length, syncListings: LIST.length, syncShared: MEMBERS.length, syncModes: Object.keys(MODE).length, syncByMode: MODE,
  policies: POLICIES.length, sellsFromRows: EU.length + 1, routedLocations: 2, routesAndPolicies: POLICIES.length + 2,
  syncDriftRows: driftRows, channelReportsOpen: reportsOpen, poolDriftExpected: 2, drift: reportsOpen + 2, pushFailures: PUSH.length, pushDead: 1,
  readBacks7d: READBACK.length, readBacks24h: 3, history: AUDIT.length,
  importHistory: JOBS, aliases, shopifyLocations: 2, shopifyMirrorUnits: MIRROR.reduce((s, m) => s + m[2], 0),
  shopifyMirrorUnitsActive: MIRROR.filter((m) => m[0] === SHOP.ric).reduce((s, m) => s + m[2], 0),
}, {
  reorderAt,
  ids: {
    locations: { itMain: LOC.main, itRiccione: LOC.ric, itOvf: LOC.ovf, shopRiccione: SHOP.ric, shopPopupMilano: SHOP.popup, oldDepot: OLD_DEPOT },
    connections: { ebayDeOutlet: CONN.ebayOutlet },
    transfers: Object.fromEntries(TRANSFERS.map((t) => [`TR-${String(t.n).padStart(6, '0')}`, transferId.get(t.n)])),
    reservations: resIds,
    counts: { inProgress, draft: draftCount, cancelled: cancelledCount, ...countIds },
    dueSkus: DUE,
    lots: { 'LOT-2411': lotId.get('LOT-2411'), 'LOT-2433': lotId.get('LOT-2433'), 'LOT-2440': lotId.get('LOT-2440'), 'LOT-2452': lotId.get('LOT-2452'), 'LOT-2201': lot2201 },
    recalls: { 'RC-0003': RC3, 'RC-0002': RC2 },
    policies: policyIds,
    listings: {
      pinned: listingIds['XAVIA-GLV-RED-M|EBAY|IT'], pinnedUntil: listingIds['AIREON-VEST-YEL-XL|SHOPIFY|GLOBAL'], paused: listingIds['XAVIA-GLV-RED-S|EBAY|IT'],
      pausedUntil: listingIds['MOSS-BAG-GRN-12|SHOPIFY|GLOBAL'], closed: listingIds['AIREON-VEST-YEL-L|AMAZON|ES'], uncounted: listingIds['AIREON-HLM-BLK-62|EBAY|DE'],
      policyHeld: listingIds['MOSS-BOOT-BRN-42|ETSY|GLOBAL'], fba: listingIds['GALE-JKT-BLK-L|AMAZON|DE'], buffer: listingIds['GALE-JKT-BLK-L|AMAZON|IT'],
      poolDrift: [listingIds['GALE-JKT-BLK-S|SHOPIFY|GLOBAL'], listingIds['XAVIA-HLM-WHT-L|SHOPIFY|GLOBAL']],
    },
    sharedItemId: '256391744410', memberships: memberIds, pushFailures: pushIds, newestImportJob: importIds[0],
  },
})
