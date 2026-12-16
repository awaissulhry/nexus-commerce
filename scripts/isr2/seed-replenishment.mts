#!/usr/bin/env -S npx tsx
/**
 * ISR v2 (local build only) — the Replenishment seed. Ids `isr2_re_`. Made-up data only. Runs AFTER seed-base,
 * seed-inbound and seed-stock (stack.sh seed_all): it reads the stock they left to pick each SKU's sales speed.
 *
 * WHAT (P2 §6, boards design/isr-v2/replenishment, generator ~/nexus-archive/isr-v2/gen/re-a + re-b):
 * - 120 days of sales (DailySalesAggregate) per SKU per channel · market, in bands: the 10 board rows at their board
 *   speed (re-a ROWS), the rest picked so the live suggestion maths (services/replenishment/suggestions.service.ts)
 *   gives the board's mix: CRITICAL / HIGH / MEDIUM to decide, 2 dead (no sale), 2 over cover (LOW).
 * - Forecast rows (90 d) for the 10 board SKUs; reorder settings (ReplenishmentRule) with the preferred supplier for every
 *   SKU (1 none, 1 made in house); supplier products with MOQ / case pack / cost; Shenzhen's 20 ft container profile.
 * - Purchase orders: 6 drafts (PO-2655 Casco Lab, PO-2662 …) and 9 sent (2 late), 1 received; 2 work orders;
 *   3 what-if scenarios; 5 retail events with "last day to PO"; cash on hand €60,000; 8 automation rules (domain
 *   replenishment); supplier auto-PO opt-in (Casco Lab on with ceilings, Brescia on with event prep). Auto-PO cron stays
 *   OFF (stack.sh api-start sets NEXUS_ENABLE_AUTO_PO_CRON=0).
 *
 *   npx tsx scripts/isr2/seed-replenishment.mts --url <nexus_isr2_test> --enc-key-file <f> --out <isr2-seed.json>
 */
import { begin, daysAgo, fail, finish, ids, insert, mapBy, purgePrefix, q, rome, WORKSPACE } from './lib.mts'
import { TEMPLATES } from '../../apps/api/src/services/automation-rule-templates.data.ts'

const id = ids('re')
const sup = (k: string) => `isr2_b_sup_${k.toLowerCase()}`
const LEAD: Record<string, number> = { SRW: 45, CAS: 21, MOT: 14, POR: 28, BRE: 10, MOS: 18, CBL: 21 }

/** re-a ROWS: the board rows, at the board's speed. ch = channel · market list; sup = supplier key; make = work order. */
const BOARD: Array<{ sku: string; vel: number; s30: number; ch: Array<[string, string]>; sup: string | null; make?: boolean; moq?: number; pack?: number }> = [
  { sku: 'GALE-JKT-BLK-M', vel: 3.8, s30: 112, ch: [['AMAZON', 'IT'], ['AMAZON', 'DE']], sup: 'SRW', moq: 12, pack: 12 },
  { sku: 'GALE-JKT-BLK-L', vel: 1.8, s30: 54, ch: [['AMAZON', 'IT'], ['AMAZON', 'DE']], sup: 'SRW', moq: 48, pack: 12 },
  { sku: 'GALE-JKT-BLK-XL', vel: 0.9, s30: 27, ch: [['EBAY', 'IT'], ['SHOPIFY', 'IT']], sup: 'SRW', moq: 48, pack: 12 },
  { sku: 'XAVIA-HLM-BLK-M', vel: 1.6, s30: 31, ch: [['SHOPIFY', 'IT'], ['EBAY', 'IT']], sup: 'CAS', moq: 60, pack: 4 },
  { sku: 'XAVIA-HLM-WHT-M', vel: 1.4, s30: 41, ch: [['AMAZON', 'DE'], ['AMAZON', 'IT']], sup: 'CAS', moq: 24, pack: 4 },
  { sku: 'XAVIA-GLV-BLK-M', vel: 1.1, s30: 30, ch: [['EBAY', 'IT'], ['AMAZON', 'IT']], sup: null, make: true },
  { sku: 'AIREON-PNT-GRY-32', vel: 2.4, s30: 71, ch: [['SHOPIFY', 'IT']], sup: 'SRW', moq: 60, pack: 12 },
  { sku: 'AIREON-VEST-YEL-L', vel: 5.4, s30: 158, ch: [['AMAZON', 'DE'], ['SHOPIFY', 'IT']], sup: null },
  { sku: 'MOSS-BAG-GRN-12', vel: 1.4, s30: 40, ch: [['SHOPIFY', 'IT']], sup: 'MOS', moq: 100 },
  { sku: 'MOSS-BOOT-BRN-43', vel: 0.6, s30: 17, ch: [['EBAY', 'IT'], ['SHOPIFY', 'IT']], sup: 'MOS', moq: 24 },
]
const BOARD_SKU = new Map(BOARD.map((b) => [b.sku, b]))
/** Supplier of every other SKU, by brand and kind (rb1: Shenzhen, Casco Lab, Moto Tessile, Porto, Brescia; re-a: MOSS Outdoor). */
function supplierOf(sku: string): string {
  if (sku === 'MOSS-VEST-GRN-M') return 'POR'
  if (/^GALE-/.test(sku)) return 'SRW'
  if (/^(XAVIA|AIREON)-HLM-/.test(sku)) return 'CAS'
  if (/^XAVIA-(BOOT|JKT)-/.test(sku)) return 'BRE'
  if (/^MOSS-/.test(sku)) return 'MOS'
  return 'MOT'
}
const MOQ: Record<string, number> = { SRW: 12, CAS: 24, MOT: 50, POR: 60, BRE: 12, MOS: 24 }
const PACK: Record<string, number | null> = { SRW: 12, CAS: 4, MOT: 10, POR: null, BRE: null, MOS: null }

await begin()
for (const t of ['PurchaseOrder', 'WorkOrder', 'ReplenishmentRule', 'SupplierProduct', 'SupplierShippingProfile', 'DailySalesAggregate',
  'ReplenishmentForecast', 'RetailEvent', 'Scenario', 'AutomationRule', 'ReplenishmentRecommendation', 'Supplier']) await purgePrefix(t, 'isr2_re_')
// The API writes stored recommendations itself (GET /fulfillment/replenishment); drop the old ones of our products so
// "to decide" is computed fresh from this seed.
await q(`DELETE FROM "ReplenishmentRecommendation" WHERE "workspaceId" = $1 AND "productId" LIKE 'isr2\\_%'`, [WORKSPACE])

const product = await mapBy('Product', 'sku', `id LIKE 'isr2\\_b\\_product\\_%'`)
if (product.size < 51) fail(`base seed missing: ${product.size} products (run stack.sh reseed base)`)
const pid = (sku: string) => product.get(sku) ?? fail(`unknown SKU ${sku}`)
const cost = new Map((await q(`SELECT sku, "weightedAvgCostCents" AS c FROM "Product" WHERE "workspaceId" = $1 AND id LIKE 'isr2\\_b\\_product\\_%'`, [WORKSPACE])).rows.map((r) => [r.sku as string, (r.c as number) ?? 2000]))
type Line = [string, number, number?] // sku, qty, received
const POS: Array<{ no: string; s: string; status: string; lines: Line[]; at: Date; eta?: Date; by?: string; cur?: string }> = [
  { no: 'PO-2655', s: 'CAS', status: 'DRAFT', lines: [['XAVIA-HLM-WHT-M', 24]], at: rome(14, 10, 39), by: 'Marco' },
  { no: 'PO-2662', s: 'SRW', status: 'DRAFT', lines: [['GALE-JKT-BLK-S', 24]], at: rome(13, 16, 5), by: 'you', cur: 'USD' },
  { no: 'PO-2663', s: 'MOT', status: 'DRAFT', lines: [['XAVIA-GLV-RED-M', 50], ['XAVIA-GLV-RED-L', 50]], at: rome(12, 11, 20) },
  { no: 'PO-2664', s: 'BRE', status: 'DRAFT', lines: [['XAVIA-BOOT-BLK-42', 12]], at: rome(12, 9, 0) },
  { no: 'PO-2670', s: 'CAS', status: 'DRAFT', lines: [['AIREON-HLM-BLK-58', 24]], at: rome(14, 5, 31), by: 'Automation · Stockout emergency' },
  { no: 'PO-2671', s: 'SRW', status: 'DRAFT', lines: [['GALE-JKT-RED-S', 120], ['GALE-JKT-GRY-L', 120], ['GALE-JKT-GRY-M', 120], ['GALE-GLV-BLK-M', 144], ['GALE-JKT-BLK-XXL', 144]], at: rome(14, 9, 2), cur: 'USD' },
  { no: 'PO-2602', s: 'SRW', status: 'SUBMITTED', lines: [['GALE-JKT-BLK-XL', 96], ['GALE-JKT-BLK-L', 120]], at: rome(20, 10, 0, 11), eta: rome(10, 12, 0), cur: 'USD' },
  { no: 'PO-2611', s: 'BRE', status: 'PARTIAL', lines: [['MOSS-BAG-GRN-12', 96, 72]], at: rome(24, 10, 0, 11), eta: rome(12, 12, 0) },
  { no: 'PO-2656', s: 'MOT', status: 'ACKNOWLEDGED', lines: [['AIREON-VEST-YEL-M', 100]], at: rome(1, 10, 0), eta: rome(22, 12, 0) },
  { no: 'PO-2657', s: 'CAS', status: 'SUBMITTED', lines: [['XAVIA-HLM-WHT-L', 24], ['XAVIA-HLM-WHT-S', 24]], at: rome(26, 10, 0, 11), eta: rome(18, 12, 0) },
  { no: 'PO-2658', s: 'MOS', status: 'ACKNOWLEDGED', lines: [['MOSS-BOOT-BRN-42', 24], ['MOSS-BOOT-BRN-44', 24]], at: rome(3, 10, 0), eta: rome(28, 12, 0) },
  { no: 'PO-2659', s: 'POR', status: 'SUBMITTED', lines: [['MOSS-VEST-GRN-M', 60]], at: rome(5, 10, 0), eta: rome(4, 12, 0, 1, 2027) },
  { no: 'PO-2660', s: 'SRW', status: 'ACKNOWLEDGED', lines: [['GALE-JKT-BLK-M', 240], ['AIREON-PNT-GRY-32', 120]], at: rome(7, 10, 0), eta: rome(25, 12, 0, 1, 2027), cur: 'USD' },
  { no: 'PO-2661', s: 'MOT', status: 'SUBMITTED', lines: [['XAVIA-GLV-RED-S', 50]], at: rome(9, 10, 0), eta: rome(23, 12, 0) },
  { no: 'PO-2665', s: 'CAS', status: 'ACKNOWLEDGED', lines: [['AIREON-HLM-WHT-56', 24]], at: rome(10, 10, 0), eta: rome(31, 12, 0) },
  { no: 'PO-2601', s: 'MOS', status: 'RECEIVED', lines: [['MOSS-BAG-GRN-12', 48, 48]], at: rome(10, 10, 0, 11), eta: rome(30, 12, 0, 11) },
]

/** What the suggestion maths sees as stock: available in our warehouses + Amazon FBA (atp.service SUPPLY types). */
const stock = new Map((await q(`SELECT p.sku, COALESCE(sum(l.available), 0)::int AS a FROM "Product" p
  LEFT JOIN "StockLevel" l ON l."productId" = p.id LEFT JOIN "StockLocation" s ON s.id = l."locationId" AND s.type IN ('WAREHOUSE', 'AMAZON_FBA')
  WHERE p."workspaceId" = $1 AND p.id LIKE 'isr2\\_b\\_product\\_%' AND (s.id IS NOT NULL OR l.id IS NULL) GROUP BY p.sku`, [WORKSPACE])).rows.map((r) => [r.sku as string, r.a as number]))
// The maths also counts what is on order (open PO lines of sent POs: Inbound's and ours): effective stock, not just shelves.
const OPEN = ['REVIEW', 'APPROVED', 'SUBMITTED', 'ACKNOWLEDGED', 'CONFIRMED', 'PARTIAL']
for (const r of (await q(`SELECT i.sku, sum(GREATEST(i."quantityOrdered" - i."quantityReceived" - i."quantityCancelled", 0))::int AS n
  FROM "PurchaseOrderItem" i JOIN "PurchaseOrder" po ON po.id = i."purchaseOrderId"
  WHERE po."workspaceId" = $1 AND po."deletedAt" IS NULL AND po.status::text = ANY($2) AND po.id NOT LIKE 'isr2\\_re\\_%' GROUP BY i.sku`, [WORKSPACE, OPEN])).rows) {
  stock.set(r.sku, (stock.get(r.sku) ?? 0) + r.n)
}
for (const po of POS) if (OPEN.includes(po.status)) for (const [sku, qty, rec] of po.lines) stock.set(sku, (stock.get(sku) ?? 0) + qty - (rec ?? 0))

/* ── speeds: the board rows as drawn; the rest chosen per target band from the stock just read ─────────────── */
const others = [...product.keys()].filter((s) => !BOARD_SKU.has(s)).sort()
const band = new Map<string, 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'DEAD' | 'LOW'>()
// 2 dead (no sale in 120 d), 2 over cover, 8 critical (+ the board's critical rows = 12), the rest high / medium.
const pick = (pred: (s: string) => boolean, n: number, b: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'DEAD' | 'LOW') => {
  for (const s of others.filter((x) => !band.has(x) && pred(x)).slice(0, n)) band.set(s, b)
}
pick((s) => s === 'MOSS-KEY-BLK' || s === 'MOSS-KEY-OLV', 2, 'DEAD')
pick((s) => (stock.get(s) ?? 0) >= 20, 2, 'LOW')
pick((s) => (stock.get(s) ?? 0) === 0, Number(process.env.ISR2_RE_CRIT ?? 3), 'CRITICAL')
for (const [i, s] of others.filter((x) => !band.has(x)).entries()) band.set(s, (stock.get(s) ?? 0) === 0 ? 'HIGH' : 'MEDIUM')

function speed(sku: string): number {
  const b = BOARD_SKU.get(sku); if (b) return b.vel
  const S = stock.get(sku) ?? 0, L = LEAD[supplierOf(sku)] ?? 14
  switch (band.get(sku)) {
    case 'DEAD': return 0
    case 'LOW': return Math.max(0.05, Math.round((S / (L * 4)) * 100) / 100)
    case 'CRITICAL': return S === 0 ? 0.6 : Math.round((S / (L * 0.35)) * 100) / 100
    case 'HIGH': return S === 0 ? 0.4 : Math.round((S / (L * 0.75)) * 100) / 100
    default: return Math.round((S / (L * 1.15)) * 100) / 100 // MEDIUM: cover just over the lead time, below the reorder point
  }
}
function channelsOf(sku: string, i: number): Array<[string, string]> {
  const b = BOARD_SKU.get(sku); if (b) return b.ch
  // Fillers sell where the own warehouse is the stock (a Shopify channel reads the small Shopify mirror and turns Critical).
  return [[['AMAZON', 'IT'], ['EBAY', 'IT']] as Array<[string, string]>, [['EBAY', 'IT']]][i % 2]
}

/* ── 120 days of sales: per 30-day block exactly round(speed × 30) units, on every other day (σ ≈ speed) ─────── */
const today = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()))
let salesRows = 0
const speeds: Record<string, number> = {}
for (const [i, sku] of [...product.keys()].sort().entries()) {
  const v = speed(sku); speeds[sku] = v
  if (v <= 0) continue
  const chans = channelsOf(sku, i)
  const price = Number((await q(`SELECT "basePrice" FROM "Product" WHERE id = $1`, [pid(sku)])).rows[0].basePrice)
  const perDay = new Map<string, number>() // `${dayIndex}|${chan}` → units
  for (let block = 0; block < 4; block++) {
    const total = block === 0 && BOARD_SKU.has(sku) ? BOARD_SKU.get(sku)!.s30 : Math.round(v * 30)
    const days = Array.from({ length: 15 }, (_, k) => block * 30 + 1 + k * 2) // days back 1, 3, 5 … in this block
    for (let u = 0; u < total; u++) {
      const d = days[u % 15], c = chans[u % chans.length]
      const k = `${d}|${c[0]}|${c[1]}`; perDay.set(k, (perDay.get(k) ?? 0) + 1)
    }
  }
  for (const [k, units] of perDay) {
    const [d, ch, mkt] = k.split('|')
    await insert('DailySalesAggregate', { id: id.next('sale'), sku, channel: ch, marketplace: mkt, day: new Date(today.getTime() - +d * 86_400_000),
      unitsSold: units, grossRevenue: Math.round(units * price * 100) / 100, ordersCount: units, isStockOut: false, source: 'ISR2_SEED', updatedAt: new Date() })
    salesRows++
  }
}

/* ── forecasts (90 d) for the board rows: the board speed, split over its channels ─────────────────────────── */
let forecastRows = 0
for (const b of BOARD) {
  for (let d = 0; d < 90; d++) {
    for (const [ch, mkt] of b.ch) {
      const units = b.vel / b.ch.length
      await insert('ReplenishmentForecast', { id: id.next('fc'), sku: b.sku, channel: ch, marketplace: mkt, horizonDay: new Date(today.getTime() + d * 86_400_000),
        forecastUnits: Math.round(units * 1000) / 1000, model: 'HOLT_WINTERS', signals: { seed: 'isr2' }, generationTag: 'isr2-seed',
        generatedAt: daysAgo(0, 4, 30) })
      forecastRows++
    }
  }
}

/* ── suppliers: Helmet Works (scenario target), shipping profile, auto-PO opt-in (base rows updated, every run) ── */
await insert('Supplier', { id: id.of('sup', 'helmetworks'), name: 'Helmet Works GmbH', country: 'DE', defaultCurrency: 'EUR', leadTimeDays: 18,
  email: 'orders@helmetworks.example', isActive: true, updatedAt: new Date() })
await q(`UPDATE "Supplier" SET "autoTriggerEnabled" = false, "autoTriggerMaxQtyPerPo" = NULL, "autoTriggerMaxCostCentsPerPo" = NULL, "autoTriggerEventPrep" = false
  WHERE "workspaceId" = $1 AND id LIKE 'isr2\\_b\\_sup\\_%'`, [WORKSPACE])
await q(`UPDATE "Supplier" SET "autoTriggerEnabled" = true, "autoTriggerMaxQtyPerPo" = 500, "autoTriggerMaxCostCentsPerPo" = 1500000 WHERE id = $1`, [sup('CAS')])
await q(`UPDATE "Supplier" SET "autoTriggerEnabled" = true, "autoTriggerEventPrep" = true WHERE id = $1`, [sup('BRE')])
await insert('SupplierShippingProfile', { id: id.of('ship', 'srw'), supplierId: sup('SRW'), mode: 'SEA', costPerCbmCents: 9500, currencyCode: 'USD',
  containerCapacityCbm: 33, containerMaxWeightKg: 21700, notes: '20 ft FCL', updatedAt: new Date() })

/* ── reorder settings + supplier products ─────────────────────────────────────────────────────── */
let rules = 0, supplierProducts = 0
for (const sku of [...product.keys()].sort()) {
  const b = BOARD_SKU.get(sku)
  const s = b ? b.sup : supplierOf(sku)
  await insert('ReplenishmentRule', { id: id.of('rule', sku), productId: pid(sku), preferredSupplierId: s ? sup(s) : null, isManufactured: !!b?.make,
    isActive: true, safetyStockDays: 7, autoTriggerEnabled: s === 'CAS', updatedAt: new Date() })
  rules++
  if (s) {
    await insert('SupplierProduct', { id: id.of('sp', sku), supplierId: sup(s), productId: pid(sku), supplierSku: `${s}-${sku}`,
      costCents: s === 'SRW' ? Math.round((cost.get(sku) ?? 2000) * 1.08) : cost.get(sku), currencyCode: s === 'SRW' ? 'USD' : 'EUR',
      moq: b?.moq ?? MOQ[s] ?? 1, casePack: b ? (b.pack ?? null) : PACK[s] ?? null, isPrimary: true, updatedAt: new Date() })
    supplierProducts++
  }
}

/* ── purchase orders: 6 drafts, 9 sent (2 late), 1 received ───────────────────────────────────── */
const it = await mapBy('Warehouse', 'code')
for (const po of POS) {
  const poId = id.of('po', po.no)
  const lines = po.lines.map(([sku, qty, rec], n) => ({ sku, qty, rec: rec ?? 0, n, unit: Math.round((cost.get(sku) ?? 2000) * (po.cur === 'USD' ? 1.08 : 1)) }))
  for (const l of lines) pid(l.sku)
  const total = lines.reduce((a, l) => a + l.qty * l.unit, 0)
  const sent = !['DRAFT'].includes(po.status)
  await insert('PurchaseOrder', { id: poId, poNumber: po.no, poKind: 'STANDARD', supplierId: sup(po.s), warehouseId: it.get('IT-MAIN'), status: po.status,
    expectedDeliveryDate: po.eta ?? null, totalCents: total, currencyCode: po.cur ?? 'EUR', createdBy: po.by ?? 'Sara M.', version: 1,
    submittedAt: sent ? new Date(po.at.getTime() + 3_600_000) : null, acknowledgedAt: ['ACKNOWLEDGED', 'PARTIAL', 'RECEIVED'].includes(po.status) ? new Date(po.at.getTime() + 86_400_000) : null,
    createdAt: po.at, updatedAt: po.at })
  for (const l of lines) {
    await insert('PurchaseOrderItem', { id: id.next('poi'), purchaseOrderId: poId, productId: pid(l.sku), sku: l.sku, supplierSku: `${po.s}-${l.sku}`,
      quantityOrdered: l.qty, quantityReceived: l.rec, quantityCancelled: 0, unitCostCents: l.unit, lineOrder: l.n })
  }
}

/* ── work orders ──────────────────────────────────────────────────────────────────────────────── */
await insert('WorkOrder', { id: id.of('wo', 'xavia_glv_blk_m'), productId: pid('XAVIA-GLV-BLK-M'), quantity: 23, status: 'PLANNED', costCents: 20700,
  notes: 'from suggestion · 14 Dec', createdAt: rome(14, 9, 10), updatedAt: rome(14, 9, 10) })
await insert('WorkOrder', { id: id.of('wo', 'xavia_glv_blk_s'), productId: pid('XAVIA-GLV-BLK-S'), quantity: 40, status: 'IN_PROGRESS', costCents: 200000,
  startedAt: rome(10, 8, 0), notes: 'Workshop batch 12', createdAt: rome(9, 15, 0), updatedAt: rome(10, 8, 0) })

/* ── scenarios, events, cash, automation rules ────────────────────────────────────────────────── */
const SCEN = [
  { name: 'Black Friday demand +40 %', kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 40, skuFilter: ['GALE-'], fromDate: '2026-11-20', toDate: '2026-12-01' }, at: rome(10, 9, 12) },
  { name: 'Shenzhen delay +15 days', kind: 'LEAD_TIME_DISRUPTION', params: { extraDays: 15, supplierId: sup('SRW'), fromDate: '2027-01-01', toDate: '2027-02-28' }, at: rome(14, 8, 40) },
  { name: 'Helmets to Helmet Works', kind: 'SUPPLIER_SWAP', params: { targetSupplierId: id.of('sup', 'helmetworks'), skuFilter: ['XAVIA-HLM'], fromDate: '2027-01-15', toDate: '2027-03-31' }, at: rome(13, 17, 0) },
]
for (const s of SCEN) {
  await insert('Scenario', { id: id.of('scen', s.name), name: s.name, kind: s.kind, params: s.params, horizonDays: 90, isSaved: true, createdBy: 'Sara M.', createdAt: s.at, updatedAt: s.at })
}
const EVENTS = [ // name, start, end, channel, marketplace, productType, lift, prep days (start − last day to PO)
  ['Christmas last orders', rome(14, 0, 0), rome(20, 23, 0), null, null, null, 1.6, 32],
  ['Saldi invernali', rome(2, 0, 0, 1, 2027), rome(15, 23, 0, 2, 2027), null, 'IT', null, 1.4, 15],
  ['Amazon Spring Deal Days', rome(17, 0, 0, 3, 2027), rome(23, 23, 0, 3, 2027), 'AMAZON', null, null, 1.8, 70],
  ['Spring season', rome(1, 0, 0, 3, 2027), rome(31, 23, 0, 5, 2027), null, null, 'jacket', 1.8, 76],
  ['EICMA follow-up', rome(20, 0, 0, 11, 2027), rome(30, 23, 0, 11, 2027), 'SHOPIFY', 'IT', null, 1.2, 30],
] as const
for (const [name, start, end, channel, marketplace, productType, lift, prep] of EVENTS) {
  await insert('RetailEvent', { id: id.of('ev', name), name, startDate: start, endDate: end, channel, marketplace, productType, expectedLift: lift,
    prepLeadTimeDays: prep, source: name.includes('Amazon') || name.includes('EICMA') ? 'PRICING' : 'MANUAL', isActive: true, updatedAt: new Date() })
}
const brand = (await q(`SELECT id FROM "BrandSettings" WHERE "workspaceId" = $1 LIMIT 1`, [WORKSPACE])).rows[0]?.id
if (brand) await q(`UPDATE "BrandSettings" SET "cashOnHandCents" = 6000000 WHERE id = $1`, [brand])
else await insert('BrandSettings', { id: id.of('brand', 'settings'), cashOnHandCents: 6000000, updatedAt: new Date() })

// The 8 real templates (name, trigger, conditions, actions, description) from the pure data file — never the service or
// db.js (they load the root .env = production; LEAD 754). Per rule the seed keeps its own id key, enabled, dry run, caps
// and last run, in the templates' order.
const RULES = [ // id key, enabled, dryRun, max/day, max €
  ['Auto-approve small orders', true, true, 20, 500],
  ['Draft PO from approved suggestions', true, true, 10, 5000],
  ['Stockout emergency', true, false, 5, 10000],
  ['Demand spike', true, true, null, null],
  ['Overstock protection', false, true, null, null],
  ['Rebalance across locations', false, true, null, null],
  ['Markdown slow movers', false, true, null, null],
  ['Dispose dead stock', false, true, null, null],
] as const
if (TEMPLATES.length !== RULES.length) fail(`rule templates: ${TEMPLATES.length}, seed rows: ${RULES.length}`)
for (const [i, [key, enabled, dryRun, perDay, maxEur]] of RULES.entries()) {
  const t = TEMPLATES[i]
  await insert('AutomationRule', { id: id.of('rule_auto', key), name: t.name, description: t.description, domain: t.domain, trigger: t.trigger,
    conditions: t.conditions, actions: t.actions,
    enabled, dryRun, autonomyLevel: dryRun ? 'PROPOSE' : 'AUTO', priority: i + 1, maxExecutionsPerDay: perDay, maxValueCentsEur: maxEur == null ? null : maxEur * 100,
    createdBy: 'Sara M.', lastEvaluatedAt: enabled ? rome(14, 5, 31) : null, updatedAt: new Date() })
}

const bands = Object.fromEntries(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'DEAD'].map((b) => [b, [...band.values()].filter((x) => x === b).length]))
await finish('replenishment', {
  products: product.size, salesRows, forecastRows, rules, supplierProducts, purchaseOrders: POS.length,
  draftPos: POS.filter((p) => p.status === 'DRAFT').length, sentPos: POS.filter((p) => !['DRAFT', 'RECEIVED'].includes(p.status)).length,
  latePos: POS.filter((p) => !['DRAFT', 'RECEIVED'].includes(p.status) && p.eta && p.eta.getTime() < Date.now()).length,
  workOrders: 2, scenarios: SCEN.length, events: EVENTS.length, cashOnHandCents: 6000000, automationRules: RULES.length,
  autoPoSuppliers: 2, fillerBands: bands,
}, { speeds, poIds: Object.fromEntries(POS.map((p) => [p.no, id.of('po', p.no)])), boardSkus: BOARD.map((b) => b.sku) })
