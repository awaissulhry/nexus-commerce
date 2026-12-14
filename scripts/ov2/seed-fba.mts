#!/usr/bin/env -S npx tsx
/**
 * Outbound v2 (local build only) — seed every Send-to-FBA and FBA automation state the approved boards draw (O25 board,
 * F01–F09, V01), on top of `seed-outbound.mts` (run it first: this reads its products, IT-MAIN and FBA locations).
 * Spec: docs/fulfillment-redesign/outbound-v2/visual/notes/P3-backend.md PR6 (plan.md §3 B6). Dropped before the final PR.
 *
 * SAFETY — as seed-outbound: loopback + a "*test*" database only (`sheetFixtureDatabaseConfig`), `pg` + SQL only (nothing
 * from apps/api/src, whose db.js loads the root .env), made-up data, every id `ov2_…`. It imports only the pure maths of
 * `@nexus/shared/fba-send-qty` and `@nexus/shared/stock-cases`, so the stored snapshots carry the calculator's numbers.
 *
 * WHAT (From is always IT-MAIN)
 *  - Amazon sales: DailySalesAggregate, 30 Rome days, AMAZON in IT/DE/FR for the 12 FBA SKUs at speeds that put each in
 *    its band (2 CRITICAL · 2 HIGH · 3 REORDER · 5 OK), + eBay / Shopify rows (keep-back); FNSKUs; Amazon case sizes and
 *    sealed cases at IT-MAIN for 6 SKUs; fresh FBA INBOUND rows (one stale: XAVIA-HLM-WHT-S); Restock reports ("Amazon
 *    says"); the FBA stock read (CronRun amazon-inventory-sync) fresh before the latest run, missing the day before.
 *  - Plans: DRAFT ×2 (one made by a person, one from an APPROVED proposal) · WAITING_FOR_CHOICE (3 placement options with
 *    fees, quotes, delivery windows, expiring in 2 d 5 h) · READY_TO_SHIP (2 shipments, 4 case + 2 mixed boxes, one at
 *    22.6 kg, quote, its hold 12 days from its end) · READY_TO_SHIP that Amazon shows shipped (amazonShippedSeenAt) ·
 *    SHIPPED (in transit, tracking sent) · AT_AMAZON (receiving since 6 d: 30/48 + 10/24 synced 20 min ago, one shipment
 *    closed 2 d ago, received 5 d ago) · CLOSED short (46/48 received 18 d ago, closed 15 d ago; one shipment cancelled at Amazon) · FAILED · HELD (Amazon writes off) · CANCELLED by a person;
 *    the 3 fixture plans get their FBAShipment rows. Sent, unshipped lines hold IT-MAIN stock (FBA_SEND); the held
 *    units are ADDED to on hand (quantity and reserved both grow), so `available` — and so the Ship queue — is unchanged.
 *  - Automation: switch 'fba-send' PROPOSE; BrandSettings fba* (runs 06:30 Rome, lead ruling R-V8; at most 400 units a day); rules GALE → DE
 *    (PROPOSE, brand), AIREON-VEST-YEL-L → IT (OBSERVE, SKU), MOSS → IT (PROPOSE, brand), everything else → DE (OFF,
 *    business); runs on the last 3 Rome days (DONE · SKIPPED stale FBA data · DONE) with a snapshot per SKU per run;
 *    proposals PENDING (one line edited) · APPROVED (→ the automation draft) · SKIPPED · OBSERVED · EXPIRED.
 *
 * --scenario review (fix batch V, F8; stack.sh passes seed-outbound's scenario on): + a READY_TO_SHIP plan whose hold ends
 * in under 24 h, one whose hold ended yesterday, a WAITING_FOR_CHOICE plan whose options expired, a plan Amazon cancelled
 * whole (every shipment CANCELLED at Amazon, no cancel by a person), and 2 more PROPOSE rules whose latest run leaves a
 * PENDING card: 3 PENDING cards in all. The level shows Propose only when the API runs with
 * NEXUS_ENABLE_FBA_AUTOMATION_CRON=1 (stack.sh api-start sets it; the HTTP API never runs the cron itself).
 *
 * Idempotent: it deletes its own rows first (FBAShipment has no FK to plans: its own purge; its holds are taken back
 * off on hand), in one transaction. `--out` is seed-outbound's ov2-seed.json: `counts.fba` is added to it.
 *
 *   npx tsx scripts/ov2/seed-fba.mts --url postgresql://postgres@127.0.0.1:55450/nexus_ov2_test --out <ov2-seed.json> [--workspace <id>]
 */
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import pg from 'pg'
import { fbaSendQty, fbaPack, fbaSendSettingsOf, type FbaPack, type FbaSendQtyInput, type FbaSendQtyResult, type FbaSendSettings } from '@nexus/shared/fba-send-qty'
import { caseSplit, type CaseCount } from '@nexus/shared/stock-cases'
import { sheetFixtureDatabaseConfig } from '../ci/sheet-fixture-target.mjs'

const args = process.argv.slice(2)
const value = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const fail = (message: string): never => { console.error(`✗ ${message}`); process.exit(1) }

const database = sheetFixtureDatabaseConfig(value('--url') ?? '')
const out = value('--out') ?? fail('--out <ov2-seed.json> is required')
const workspace = value('--workspace') ?? 'nexus_legacy_workspace'
const scenario = value('--scenario') ?? 'base'
if (!['base', 'picking', 'review'].includes(scenario)) fail('--scenario must be base, picking or review')
const REVIEW = scenario === 'review'

/* ── time: Rome days and hours ────────────────────────────────────────────────────────────────── */

const HOUR = 3_600_000, DAY = 24 * HOUR
const NOW = new Date()
const ago = (ms: number) => new Date(NOW.getTime() - ms)
const ahead = (ms: number) => new Date(NOW.getTime() + ms)
const romeDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
const romeOffsetMs = (d: Date) => {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Rome', timeZoneName: 'shortOffset' }).formatToParts(d).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+1'
  const m = /GMT([+-]\d+)(?::(\d+))?/.exec(name)
  return m ? (Number(m[1]) * 60 + Math.sign(Number(m[1])) * Number(m[2] ?? 0)) * 60_000 : 0
}
/** `day` (YYYY-MM-DD) at hh:mm Rome. */
function romeAt(day: string, hh: number, mm = 0): Date {
  const guess = Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10), hh, mm)
  const first = guess - romeOffsetMs(new Date(guess))
  return new Date(guess - romeOffsetMs(new Date(first)))
}
const addDays = (day: string, n: number) => new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) + n * DAY).toISOString().slice(0, 10)
const dayDate = (day: string) => new Date(`${day}T00:00:00Z`)
// The daily run time (lead ruling R-V8: 06:30 Rome everywhere — the settings, the rule window, the run log, the header).
const RUN_HH = 6, RUN_MM = 30
const runAt = (day: string) => romeAt(day, RUN_HH, RUN_MM)
// The latest daily run is today's 06:30 Rome once it has passed (10 min margin), else yesterday's.
const TODAY = romeDay(NOW)
const D0 = romeAt(TODAY, RUN_HH, RUN_MM + 10).getTime() <= NOW.getTime() ? TODAY : addDays(TODAY, -1)
const RUN_DAYS = [addDays(D0, -2), addDays(D0, -1), D0] as const

/* ── the data set ─────────────────────────────────────────────────────────────────────────────── */

const MARKETPLACE_IDS: Record<string, string> = { IT: 'APJ6JRA9NG5V4', DE: 'A1PA6795UKMFR9', FR: 'A13V1IB3VIYZZH', ES: 'A1RKKUPIHCS9HS' }
const FC: Record<string, Array<[string, string]>> = {
  DE: [['LEJ1', 'Leipzig'], ['DTM2', 'Dortmund'], ['MUC3', 'Graben']],
  IT: [['MXP5', 'Castel San Giovanni'], ['FCO1', 'Passo Corese'], ['BLQ1', 'Castelguglielmo']],
}
type Band = 'CRITICAL' | 'HIGH' | 'REORDER' | 'OK'
/** The 12 FBA SKUs: home market, the cover (days) their Amazon speed is set for, case size, FNSKU. */
const FBA_SKUS: Array<{ sku: string; market: 'IT' | 'DE'; cover: number; band: Band; upc: number; caseKg: number; fnsku: string }> = [
  { sku: 'GALE-JKT-BLK-L', market: 'DE', cover: 3, band: 'CRITICAL', upc: 6, caseKg: 9.0, fnsku: 'X00GALE01L' },
  { sku: 'GALE-JKT-BLK-M', market: 'DE', cover: 3, band: 'CRITICAL', upc: 6, caseKg: 9.0, fnsku: 'X00GALE01M' },
  { sku: 'GALE-JKT-BLK-S', market: 'DE', cover: 7, band: 'HIGH', upc: 6, caseKg: 8.6, fnsku: 'X00GALE01S' },
  { sku: 'GALE-JKT-GRY-M', market: 'DE', cover: 7, band: 'HIGH', upc: 6, caseKg: 9.0, fnsku: 'X00GALE02M' },
  { sku: 'GALE-JKT-BLK-XL', market: 'DE', cover: 13, band: 'REORDER', upc: 6, caseKg: 9.4, fnsku: 'X00GALE1XL' },
  { sku: 'XAVIA-HLM-WHT-L', market: 'DE', cover: 13, band: 'REORDER', upc: 4, caseKg: 6.8, fnsku: 'X00XAVH01L' },
  { sku: 'XAVIA-HLM-WHT-M', market: 'DE', cover: 14, band: 'REORDER', upc: 4, caseKg: 6.8, fnsku: 'X00XAVH01M' },
  { sku: 'AIREON-PNT-GRY-34', market: 'DE', cover: 60, band: 'OK', upc: 10, caseKg: 7.5, fnsku: 'X00AIRP034' },
  { sku: 'MOSS-BOOT-BRN-44', market: 'DE', cover: 90, band: 'OK', upc: 6, caseKg: 10.8, fnsku: 'X00MOSB044' },
  { sku: 'AIREON-VEST-YEL-L', market: 'IT', cover: 45, band: 'OK', upc: 12, caseKg: 4.2, fnsku: 'X00AIRV01L' },
  { sku: 'MOSS-BOOT-BRN-42', market: 'IT', cover: 55, band: 'OK', upc: 6, caseKg: 10.8, fnsku: 'X00MOSB042' },
  { sku: 'XAVIA-HLM-WHT-S', market: 'IT', cover: 30, band: 'OK', upc: 4, caseKg: 6.6, fnsku: 'X00XAVH01S' },
]
/** Own channels (keep-back at IT-MAIN), units in 30 days. */
const OWN_SALES: Record<string, Array<[string, number]>> = {
  'AIREON-VEST-YEL-L': [['EBAY', 3]], 'XAVIA-HLM-WHT-L': [['EBAY', 3]],
}
/** Amazon sales outside the home market (their own pool), units in 30 days. */
const OTHER_AMAZON: Array<[string, string, number]> = [['GALE-JKT-BLK-S', 'FR', 30], ['AIREON-VEST-YEL-L', 'FR', 9], ['MOSS-BOOT-BRN-42', 'DE', 12]]
/** Amazon's inbound (shipped + receiving) per SKU and market; XAVIA-HLM-WHT-S's was read 3.5 days ago (stale). */
const INBOUND: Array<{ sku: string; market: string; shipped: number; receiving: number; stale?: boolean }> = [
  { sku: 'GALE-JKT-BLK-L', market: 'DE', shipped: 10, receiving: 14 },
  { sku: 'GALE-JKT-BLK-S', market: 'DE', shipped: 0, receiving: 18 },
  { sku: 'AIREON-VEST-YEL-L', market: 'IT', shipped: 48, receiving: 0 },
  { sku: 'MOSS-BOOT-BRN-42', market: 'IT', shipped: 12, receiving: 0 },
  { sku: 'XAVIA-HLM-WHT-S', market: 'IT', shipped: 30, receiving: 0, stale: true },
]
const PERSON = 'S. Demo' // the made-up operator the boards use

/* ── the database ─────────────────────────────────────────────────────────────────────────────── */

// The columns are `timestamp` (no zone) holding UTC, as Prisma writes them. node-pg sends a Date in the machine's zone by
// default, so on a CET Mac every seeded time was stored an hour late (a 06:30 Rome run read 07:30): send UTC.
pg.defaults.parseInputDatesAsUTC = true
pg.types.setTypeParser(pg.types.builtins.TIMESTAMP, (v: string) => new Date(`${v.replace(' ', 'T')}Z`)) // and read them back as UTC (F8)
const client = new pg.Client(database)
await client.connect()
const q = (sql: string, params: unknown[] = []) => client.query(sql, params)
/** Per table: the @updatedAt-style NOT NULL timestamps to fill, and the json columns (sent as JSON text, arrays too). */
const columns = new Map<string, { stamped: string[]; json: Set<string> }>()
const insert = async (table: string, given: Record<string, unknown>) => {
  if (!columns.has(table)) {
    const rows = (await q(`SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`, [table])).rows
    columns.set(table, {
      stamped: rows.filter((r) => r.is_nullable === 'NO' && r.column_default === null && String(r.data_type).startsWith('timestamp')).map((r) => r.column_name as string),
      json: new Set(rows.filter((r) => r.data_type === 'json' || r.data_type === 'jsonb').map((r) => r.column_name as string)),
    })
  }
  const { stamped, json } = columns.get(table)!
  const row = { ...given }
  for (const col of stamped) if (row[col] == null) row[col] = new Date()
  const cols = Object.keys(row)
  await q(`INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`,
    cols.map((c) => { const v = row[c]; return v != null && json.has(c) ? JSON.stringify(v) : v }))
}
const fks = (await q(`SELECT tc.table_name AS child, kcu.column_name AS col, ccu.table_name AS parent
  FROM information_schema.table_constraints tc
  JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
  JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
  WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'`)).rows as Array<{ child: string; col: string; parent: string }>
let purged = 0
async function purge(table: string, where: string, params: unknown[] = [], depth = 0): Promise<void> {
  if (depth > 8) fail(`purge: foreign keys nest too deep at ${table}`)
  const ids = (await q(`SELECT id FROM "${table}" WHERE ${where}`, params)).rows.map((r) => r.id as string)
  if (ids.length === 0) return
  for (const fk of fks.filter((f) => f.parent === table && !(f.child === table && f.col === 'id'))) {
    if (fk.child === table) await q(`UPDATE "${table}" SET "${fk.col}" = NULL WHERE "${fk.col}" = ANY($1)`, [ids])
    else {
      const hasId = (await q(`SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 AND column_name='id'`, [fk.child])).rowCount
      if (hasId) await purge(fk.child, `"${fk.col}" = ANY($1)`, [ids], depth + 1)
      else await q(`DELETE FROM "${fk.child}" WHERE "${fk.col}" = ANY($1)`, [ids])
    }
  }
  purged += (await q(`DELETE FROM "${table}" WHERE id = ANY($1)`, [ids])).rowCount ?? 0
}
const counters = new Map<string, number>()
const id = (kind: string) => { const n = (counters.get(kind) ?? 0) + 1; counters.set(kind, n); return `ov2_${kind}_${n}` }

await q('BEGIN')
await q(`SELECT set_config('nexus.workspace_id', $1, true)`, [workspace])
const ws = [workspace]

// Refusals: seed-outbound ran (IT-MAIN, the FBA locations, the products); no active connection holds credentials.
const MAIN = 'ov2_loc_it_main'
if (!(await q(`SELECT 1 FROM "StockLocation" WHERE "workspaceId" = $1 AND id = $2`, [workspace, MAIN])).rowCount) fail('no IT-MAIN: run seed-outbound.mts first')
const credentialed = (await q(`SELECT count(*)::int AS n FROM "ChannelConnection" WHERE "workspaceId" = $1 AND "isActive"
  AND COALESCE("accessToken","refreshToken","ebayAccessToken","ebayRefreshToken","credentialsEnc") IS NOT NULL`, ws)).rows[0].n
if (credentialed) fail(`REFUSED: ${credentialed} active channel connection(s) in ${workspace} hold credentials`)

// Purge. The FBA_SEND holds first: their units go back off on hand (and off the bin and the product total).
const oldHolds = (await q(`SELECT r.id, r.quantity, r."stockLevelId", l."productId" FROM "StockReservation" r JOIN "StockLevel" l ON l.id = r."stockLevelId"
  WHERE r."workspaceId" = $1 AND r.id LIKE 'ov2\\_fbahold\\_%'`, ws)).rows as Array<{ id: string; quantity: number; stockLevelId: string; productId: string }>
for (const h of oldHolds) {
  await q(`UPDATE "StockLevel" SET quantity = quantity - $2, reserved = reserved - $2 WHERE id = $1`, [h.stockLevelId, h.quantity])
  await q(`UPDATE "Product" SET "totalStock" = "totalStock" - $2 WHERE id = $1`, [h.productId, h.quantity])
  await q(`UPDATE "StockBinQuantity" SET quantity = quantity - $2 WHERE id = (SELECT id FROM "StockBinQuantity" WHERE "stockLevelId" = $1 ORDER BY id LIMIT 1)`, [h.stockLevelId, h.quantity])
  await q(`DELETE FROM "StockReservation" WHERE id = $1`, [h.id])
}
await purge('FBAShipment', `"workspaceId" = $1 AND id LIKE 'ov2\\_%'`, ws)
await purge('FbaAutomationProposal', `"workspaceId" = $1 AND id LIKE 'ov2\\_%'`, ws)
await purge('FbaAutomationRule', `"workspaceId" = $1 AND id LIKE 'ov2\\_%'`, ws)
await purge('FbaInboundPlanV2', `"workspaceId" = $1 AND id LIKE 'ov2\\_fbav\\_%'`, ws)
await purge('DailySalesAggregate', `"workspaceId" = $1 AND id LIKE 'ov2\\_%'`, ws)
await purge('FbaInventoryDetail', `"workspaceId" = $1 AND id LIKE 'ov2\\_%'`, ws)
await purge('FbaRestockReport', `"workspaceId" = $1 AND id LIKE 'ov2\\_%'`, ws)
await purge('CronRun', `"workspaceId" = $1 AND id LIKE 'ov2\\_%'`, ws)
await purge('ProductCaseSize', `"workspaceId" = $1 AND id LIKE 'ov2\\_%'`, ws)
await purge('AutomationSwitch', `"workspaceId" = $1 AND key = 'fba-send'`, ws)

/* ── what seed-outbound made ──────────────────────────────────────────────────────────────────── */

const products = new Map<string, { id: string; name: string; brand: string; price: number }>(
  (await q(`SELECT id, sku, name, brand, "basePrice" FROM "Product" WHERE "workspaceId" = $1 AND id LIKE 'ov2\\_%'`, ws)).rows
    .map((r) => [r.sku as string, { id: r.id as string, name: r.name as string, brand: r.brand as string, price: Number(r.basePrice) }]))
const P = (sku: string) => products.get(sku) ?? fail(`unknown SKU ${sku} (run seed-outbound.mts first)`)
for (const f of FBA_SKUS) P(f.sku)
const level = async (locationId: string, sku: string) => (await q(`SELECT id, quantity, reserved, available FROM "StockLevel" WHERE "locationId" = $1 AND "productId" = $2`,
  [locationId, P(sku).id])).rows[0] as { id: string; quantity: number; reserved: number; available: number } | undefined
const poolOf = (market: string) => `ov2_loc_fba_${market.toLowerCase()}`
const amazonConnection = 'ov2_conn_amazon'
const settingsRow = { fbaDaysToAmazon: 9, fbaSafetyDays: 7, fbaTargetCoverDays: 35, fbaKeepBackDays: 14, fbaRounding: 'UP', fbaPackMode: 'CASE_AND_LOOSE' }
const BUSINESS: FbaSendSettings = fbaSendSettingsOf({ daysToAmazon: 9, safetyDays: 7, targetCoverDays: 35, keepBackDays: 14, rounding: 'UP', packMode: 'CASE_AND_LOOSE' })

/* ── FNSKUs, Amazon case sizes, sealed cases at IT-MAIN ───────────────────────────────────────── */

const caseSizeId = new Map<string, string>()
for (const f of FBA_SKUS) {
  await q(`UPDATE "Product" SET fnsku = $2 WHERE id = $1`, [P(f.sku).id, f.fnsku])
  const cid = id('casesize')
  caseSizeId.set(f.sku, cid)
  await insert('ProductCaseSize', { id: cid, productId: P(f.sku).id, unitsPerCase: f.upc, caseLengthCm: 60, caseWidthCm: 40, caseHeightCm: f.upc >= 10 ? 40 : 35,
    caseWeightKg: f.caseKg, updatedBy: PERSON, updatedAt: new Date() })
}
const sealedAt = new Map<string, number>() // sku → sealed cases at IT-MAIN
async function setSealed(sku: string, cases: number) {
  const l = (await level(MAIN, sku)) ?? fail(`${sku}: no IT-MAIN stock level`)
  sealedAt.set(sku, cases)
  await q(`DELETE FROM "StockCaseCount" WHERE "stockLevelId" = $1`, [l.id])
  if (cases > 0) await insert('StockCaseCount', { id: id('casecount'), stockLevelId: l.id, caseSizeId: caseSizeId.get(sku), cases, updatedBy: PERSON, updatedAt: new Date() })
}

/* ── holds: a sent plan's unshipped units, ADDED to IT-MAIN on hand so available (the Ship queue) is unchanged ── */

let holds = 0
async function hold(sku: string, units: number, sentAt: Date): Promise<string> {
  const l = (await level(MAIN, sku)) ?? fail(`${sku}: no IT-MAIN stock level`)
  await q(`UPDATE "StockLevel" SET quantity = quantity + $2, reserved = reserved + $2 WHERE id = $1`, [l.id, units])
  await q(`UPDATE "Product" SET "totalStock" = "totalStock" + $2 WHERE id = $1`, [P(sku).id, units])
  await q(`UPDATE "StockBinQuantity" SET quantity = quantity + $2 WHERE id = (SELECT id FROM "StockBinQuantity" WHERE "stockLevelId" = $1 ORDER BY id LIMIT 1)`, [l.id, units])
  const hid = id('fbahold')
  holds++
  await insert('StockReservation', { id: hid, stockLevelId: l.id, quantity: units, reason: 'FBA_SEND', kind: 'HARD', expiresAt: new Date(sentAt.getTime() + 45 * DAY), createdAt: sentAt })
  return hid
}

/* ── Amazon sales (30 Rome days) — the speeds behind the bands ────────────────────────────────── */

const poolAvailable = async (sku: string, market: string) => (await level(poolOf(market), sku))?.available ?? 0
const inboundOf = (sku: string) => Math.max(0, ...INBOUND.filter((r) => r.sku === sku && !r.stale).map((r) => r.shipped + r.receiving))
// Units marked shipped in the fixture's SHIPPED plans count as in transit too (the bigger of the two).
const fixtureMarked = new Map<string, number>((await q(`SELECT p.sku, sum(l."shippedQuantity")::int AS n FROM "FbaInboundPlanLine" l
  JOIN "FbaInboundPlanV2" pl ON pl.id = l."planRowId" JOIN "Product" p ON p.id = l."productId"
  WHERE pl."workspaceId" = $1 AND pl.id LIKE 'ov2\\_fbaplan\\_%' AND pl.status IN ('READY_TO_SHIP','SHIPPED') AND l."shippedQuantity" > 0 GROUP BY p.sku`, ws)).rows
  .map((r) => [r.sku as string, r.n as number]))
// The SHIPPED plan below marks MOSS-BOOT-BRN-42 12 shipped.
const extraMarked: Record<string, number> = { 'MOSS-BOOT-BRN-42': 12 }
let salesRows = 0
async function sales(sku: string, channel: string, marketplace: string, units30: number) {
  // Days −1 … −29 hold the 30-day window's units exactly (the speed window starts 30 × 24 h back); day −30 one day's worth.
  const perDay = (k: number) => Math.floor((units30 * (k + 1)) / 29) - Math.floor((units30 * k) / 29)
  for (let back = 1; back <= 30; back++) {
    const units = back <= 29 ? perDay(back - 1) : Math.round(units30 / 29)
    if (units <= 0) continue
    salesRows++
    await insert('DailySalesAggregate', { id: id('sales'), sku, channel, marketplace, day: dayDate(addDays(TODAY, -back)), unitsSold: units,
      grossRevenue: (units * P(sku).price).toFixed(2), ordersCount: units, averageSellingPrice: P(sku).price, source: 'ORDER_ITEM', updatedAt: new Date() })
  }
}
const speedUnits = new Map<string, number>()
for (const f of FBA_SKUS) {
  const transit = Math.max(inboundOf(f.sku), (fixtureMarked.get(f.sku) ?? 0) + (extraMarked[f.sku] ?? 0))
  const atAmazon = (await poolAvailable(f.sku, f.market)) + transit
  const units30 = Math.max(1, Math.round((30 * atAmazon) / f.cover))
  speedUnits.set(f.sku, units30)
  await sales(f.sku, 'AMAZON', f.market, units30)
}
for (const [sku, market, units] of OTHER_AMAZON) await sales(sku, 'AMAZON', market, units)
for (const [sku, rows] of Object.entries(OWN_SALES)) for (const [channel, units] of rows) await sales(sku, channel, channel === 'EBAY' ? 'EBAY-GLOBAL' : 'IT', units)

/* ── the FBA stock read, Amazon's inbound, Restock ("Amazon says") ────────────────────────────── */

// The latest read just before the latest run; none the day before (that run is SKIPPED: stale); one the day before that.
const lastRead = romeAt(D0, 5, 45)
await insert('CronRun', { id: id('cron'), jobName: 'amazon-inventory-sync', startedAt: romeAt(RUN_DAYS[0], 1, 0), finishedAt: romeAt(RUN_DAYS[0], 1, 4),
  status: 'SUCCESS', outputSummary: 'fetched=214 errors=0', triggeredBy: 'cron' })
await insert('CronRun', { id: id('cron'), jobName: 'amazon-inventory-sync', startedAt: lastRead, finishedAt: new Date(lastRead.getTime() + 4 * 60_000),
  status: 'SUCCESS', outputSummary: 'fetched=218 errors=0', triggeredBy: 'cron' })
for (const r of INBOUND) {
  await insert('FbaInventoryDetail', { id: id('fbainv'), productId: P(r.sku).id, sku: r.sku, marketplaceId: MARKETPLACE_IDS[r.market], fulfillmentCenterId: 'ALL',
    condition: 'INBOUND', quantity: r.shipped + r.receiving, lastSyncedAt: r.stale ? ago(3.5 * DAY) : lastRead,
    rawData: { working: 0, shipped: r.shipped, receiving: r.receiving }, updatedAt: new Date() })
}
const restockAge: Record<string, number> = { IT: 2, DE: 2, FR: 9 }
for (const [market, days] of Object.entries(restockAge)) {
  const at = romeAt(addDays(TODAY, -days), 4, 30)
  const rid = id('restock')
  const skus = FBA_SKUS.filter((f) => f.market === market || (market === 'FR' && f.sku === 'GALE-JKT-BLK-S'))
  await insert('FbaRestockReport', { id: rid, marketplace: MARKETPLACE_IDS[market], marketplaceCode: market, status: 'DONE', reportId: `ov2-report-${market}`,
    requestedAt: at, processedAt: at, rowCount: skus.length, triggeredBy: 'cron', durationMs: 4200 })
  for (const f of skus) {
    const v = (speedUnits.get(f.sku) ?? 0) / 30
    const says = f.band === 'OK' ? 0 : Math.ceil(v * 30)
    await insert('FbaRestockRow', { id: id('restockrow'), reportId: rid, sku: f.sku, marketplace: MARKETPLACE_IDS[market], recommendedReplenishmentQty: says,
      daysOfSupply: f.cover.toFixed(2), daysToInbound: 9, salesPace30dUnits: speedUnits.get(f.sku) ?? 0, salesShortageUnits: f.band === 'CRITICAL' ? Math.ceil(v * 5) : 0,
      alertType: f.band === 'OK' ? null : 'Recommended Restock', recommendedShipDate: f.band === 'OK' ? null : ahead(2 * DAY), asOf: at })
  }
}

/* ── Send-to-FBA plans ────────────────────────────────────────────────────────────────────────── */

const money = (amount: number) => ({ amount, currency: 'EUR' })
const fee = (target: string, description: string, amount: number, type = 'FEE') => ({ type, target, description, value: money(amount) })
let opN = 0
const step = (s: string, call: string | null, at: Date, result: 'SUCCESS' | 'FAILED' | 'IN_PROGRESS' = 'SUCCESS', problems: unknown[] = [], note: string | null = null, shipmentId: string | null = null) =>
  ({ step: s, call, operationId: call ? `ov2-op-${++opN}` : null, shipmentId, startedAt: at.toISOString(), finishedAt: result === 'IN_PROGRESS' ? null : new Date(at.getTime() + 90_000).toISOString(), result, problems, note })
const sentSteps = (sentAt: Date, upTo: 'PLACE' | 'CONFIRM' | 'LABELS') => {
  const t = (min: number) => new Date(sentAt.getTime() + min * 60_000)
  const list = [step('CREATE', 'createInboundPlan', t(1)), step('PACK', 'generatePackingOptions', t(3)), step('PACK', 'confirmPackingOption', t(5)),
    step('BOXES', 'setPackingInformation', t(7)), step('PLACE', 'generatePlacementOptions', t(9))]
  if (upTo === 'PLACE') return list
  list.push(step('QUOTE', 'generateTransportationOptions', t(12)), step('QUOTE', 'generateDeliveryWindowOptions', t(14)))
  if (upTo === 'CONFIRM') return list
  list.push(step('CONFIRM', 'confirmPlacementOption', t(60)), step('CONFIRM', 'confirmTransportationOptions', t(62)), step('LABELS', null, t(65)))
  return list
}
type Line = { sku: string; qty: number; cases?: number; shipped?: number; held?: boolean }
const shipmentIds: string[] = []
const planIds: string[] = []
async function plan(p: {
  name: string; status: string; currentStep: string; market: 'IT' | 'DE'; source?: string; createdAt: Date; sentAt?: Date; lines: Line[]
  packing?: unknown; options?: unknown; choice?: unknown; steps?: unknown[]; lastError?: string; nextCheckAt?: Date; confirmed?: boolean; cancelledAt?: Date; amazonIds?: string[]
}): Promise<string> {
  const pid = id('fbav')
  planIds.push(pid)
  await insert('FbaInboundPlanV2', {
    id: pid, planId: p.status === 'DRAFT' ? null : `wfov2${pid.replace(/\D/g, '').padStart(6, '0')}`, name: p.name, status: p.status, currentStep: p.currentStep,
    source: p.source ?? 'matrix', marketplaceId: MARKETPLACE_IDS[p.market], sourceLocationId: MAIN, channelConnectionId: amazonConnection,
    shipmentIds: p.amazonIds ?? [], readyToShipOn: p.sentAt ? new Date(p.sentAt.getTime() + DAY) : null, packing: p.packing ?? null, options: p.options ?? null,
    choice: p.choice ?? null, steps: p.steps ?? null, lastError: p.lastError ?? null, lastErrorAt: p.lastError ? ago(40 * 60_000) : null, nextCheckAt: p.nextCheckAt ?? null,
    confirmedBy: p.confirmed ? PERSON : null, confirmedAt: p.confirmed && p.sentAt ? new Date(p.sentAt.getTime() + HOUR) : null, cancelledAt: p.cancelledAt ?? null,
    createdBy: PERSON, createdAt: p.createdAt, updatedAt: new Date(),
  })
  for (const l of p.lines) {
    const f = FBA_SKUS.find((x) => x.sku === l.sku) ?? fail(`plan line ${l.sku} is not an FBA SKU`)
    const cases = l.cases ?? 0
    const shipped = l.shipped ?? 0
    const reservationId = l.held && p.sentAt ? await hold(l.sku, l.qty - shipped, p.sentAt) : null
    await insert('FbaInboundPlanLine', { id: id('fbavline'), planRowId: pid, productId: P(l.sku).id, msku: p.status === 'DRAFT' ? null : l.sku, quantity: l.qty,
      caseCounts: cases ? [{ unitsPerCase: f.upc, cases }] : [], looseUnits: l.qty - cases * f.upc, prepOwner: p.status === 'DRAFT' ? null : 'SELLER',
      labelOwner: p.status === 'DRAFT' ? null : 'SELLER', reservationId, shippedQuantity: shipped, updatedAt: new Date() })
  }
  return pid
}
/** `receivedAt`: when Amazon counted the line (the plan's story day); a received line without one falls back to the sync time. */
type Item = { sku: string; sent: number; received?: number; amazonShipped?: number | null; receivedAt?: Date }
async function fbaShipment(s: {
  planRowId: string | null; confirmation: string; amazonId: string | null; name: string; fc: string; status: string; amazonStatus?: string | null; createdAt: Date
  boxes?: unknown[]; transport?: unknown; tracking?: unknown; shippedAt?: Date | null; amazonShippedSeenAt?: Date | null; receivedSyncedAt?: Date | null; items: Item[]
}) {
  const sid = id('fbas')
  shipmentIds.push(sid)
  await insert('FBAShipment', { id: sid, shipmentId: s.confirmation, name: s.name, status: s.status, destinationFC: s.fc, planRowId: s.planRowId, amazonShipmentId: s.amazonId,
    sourceLocationId: MAIN, boxes: s.boxes ?? null, transport: s.transport ?? null, tracking: s.tracking ?? null, shippedAt: s.shippedAt ?? null,
    shippedBy: s.shippedAt ? PERSON : null, amazonStatus: s.amazonStatus ?? null, amazonStatusAt: s.amazonStatus ? ago(25 * 60_000) : null,
    receivedSyncedAt: s.receivedSyncedAt ?? null, amazonShippedSeenAt: s.amazonShippedSeenAt ?? null, createdAt: s.createdAt, updatedAt: new Date() })
  for (const it of s.items) {
    const f = FBA_SKUS.find((x) => x.sku === it.sku)
    await insert('FBAShipmentItem', { id: id('fbasitem'), shipmentId: sid, productId: P(it.sku).id, quantitySent: it.sent, quantityReceived: it.received ?? 0,
      msku: it.sku, fnsku: f?.fnsku ?? null, quantityShippedAmazon: it.amazonShipped ?? null, receivedAt: it.received ? (it.receivedAt ?? s.receivedSyncedAt ?? ago(30 * 60_000)) : null })
  }
  return sid
}
const box = (boxId: string, kind: 'case' | 'mixed', kg: number, items: Array<[string, number]>, cm: [number, number, number] = [60, 40, 35]) =>
  ({ boxId, kind, lengthCm: cm[0], widthCm: cm[1], heightCm: cm[2], weightKg: kg, items: items.map(([msku, quantity]) => ({ msku, quantity })) })
const transportOptions = (shId: string, quote: number, expiresAt: Date) => [
  { transportationOptionId: `to-${shId}-pcp`, shipmentId: shId, carrierName: 'UPS', carrierCode: 'UPSN', shippingMode: 'GROUND_SMALL_PARCEL',
    shippingSolution: 'AMAZON_PARTNERED_CARRIER', quote: { cost: money(quote), expiresAt: expiresAt.toISOString(), voidableUntil: null }, preconditions: [] },
  { transportationOptionId: `to-${shId}-own`, shipmentId: shId, carrierName: null, carrierCode: null, shippingMode: 'GROUND_SMALL_PARCEL',
    shippingSolution: 'USE_YOUR_OWN_CARRIER', quote: null, preconditions: ['CONFIRMED_DELIVERY_WINDOW'] },
]
const windows = (shId: string, from: Date, validUntil: Date) => [0, 1].map((k) => ({
  deliveryWindowOptionId: `dw-${shId}-${k + 1}`, start: new Date(from.getTime() + (3 + k * 2) * DAY).toISOString(), end: new Date(from.getTime() + (5 + k * 2) * DAY).toISOString(),
  availabilityType: 'AVAILABLE', validUntil: validUntil.toISOString(),
}))
function placements(market: 'IT' | 'DE', tag: string, expiresAt: Date, readAt: Date, quotes: number[][], fees: number[], discounts: number[]) {
  return {
    readAt: readAt.toISOString(), expiresAt: expiresAt.toISOString(),
    placements: quotes.map((perShipment, k) => ({
      placementOptionId: `po-${tag}-${k + 1}`, status: 'OFFERED', expiresAt: expiresAt.toISOString(),
      fees: fees[k] ? [fee('Placement Services', 'Inbound placement service fee', fees[k])] : [fee('Placement Services', 'Amazon-optimised split: no fee', 0)],
      discounts: discounts[k] ? [fee('Placement Services', 'Placement discount', discounts[k], 'DISCOUNT')] : [],
      shipments: perShipment.map((quote, s) => {
        const shId = `sh${tag}${k + 1}${s + 1}`
        const [fc, town] = FC[market][s]
        return { shipmentId: shId, destinationFc: fc, destinationTown: town, transport: transportOptions(shId, quote, expiresAt), deliveryWindows: windows(shId, readAt, expiresAt) }
      }),
    })),
  }
}
const packingOf = (tag: string, at: Date, boxFee: number, items: Array<[string, number]>) => ({
  packingOptionId: `pk-${tag}`, sentAt: at.toISOString(),
  fees: [fee('Packing', 'Box content information', boxFee), fee('Packing', 'Prep: polybag', 0.6)],
  groups: [{ packingGroupId: `pg-${tag}-1`, items: items.map(([msku, quantity]) => ({ msku, quantity })), boxes: [] }],
})

// a. DRAFT made by a person (Matrix dialog) — boots to Amazon IT.
const pDraft = await plan({ name: 'IT boots top-up', status: 'DRAFT', currentStep: 'CREATE', market: 'IT', createdAt: ago(5 * HOUR), lines: [{ sku: 'MOSS-BOOT-BRN-42', qty: 2 }] })

// b. WAITING_FOR_CHOICE — sent yesterday; 3 placement options (1 FC no fee · 2 FCs with a discount · 3 FCs), each shipment
//    a partnered quote and an own-carrier option with 2 delivery windows; the options expire in 2 d 5 h.
{
  const sentAt = ago(20 * HOUR)
  const expires = ahead(2 * DAY + 5 * HOUR)
  const options = placements('DE', 'wc', expires, new Date(sentAt.getTime() + 15 * 60_000), [[38.4], [21.1, 19.7], [14.2, 13.9, 12.6]], [0, 0, 0], [0, 4.8, 0])
  await plan({ name: 'DE helmets 4 + 2', status: 'WAITING_FOR_CHOICE', currentStep: 'CONFIRM', market: 'DE', createdAt: new Date(sentAt.getTime() - HOUR), sentAt,
    packing: packingOf('wc', sentAt, 1.2, [['XAVIA-HLM-WHT-L', 4], ['XAVIA-HLM-WHT-M', 2]]), options, steps: sentSteps(sentAt, 'CONFIRM'),
    lines: [{ sku: 'XAVIA-HLM-WHT-L', qty: 4, cases: 1, held: true }, { sku: 'XAVIA-HLM-WHT-M', qty: 2, held: true }] })
}

// c. READY_TO_SHIP — sent 33 days ago (its hold ends in 12 days): 2 shipments, 4 case boxes + 2 mixed (one at 22.6 kg), quote, no tracking.
{
  const sentAt = ago(33 * DAY)
  const options = placements('DE', 'rs', new Date(sentAt.getTime() + 3 * DAY), new Date(sentAt.getTime() + 15 * 60_000), [[31.2, 24.8]], [0], [0])
  const chosen = options.placements[0]
  const pid = await plan({ name: 'DE restock GALE XL + mixed', status: 'READY_TO_SHIP', currentStep: 'TRACKING', market: 'DE', createdAt: new Date(sentAt.getTime() - HOUR), sentAt,
    packing: packingOf('rs', sentAt, 2.4, [['GALE-JKT-BLK-XL', 24], ['AIREON-PNT-GRY-34', 10], ['XAVIA-HLM-WHT-S', 8]]), options,
    choice: { placementOptionId: chosen.placementOptionId, shipments: chosen.shipments.map((s) => ({ shipmentId: s.shipmentId, transportationOptionId: s.transport[0].transportationOptionId, deliveryWindowOptionId: null })) },
    steps: sentSteps(sentAt, 'LABELS'), confirmed: true, amazonIds: chosen.shipments.map((s) => s.shipmentId),
    lines: [{ sku: 'GALE-JKT-BLK-XL', qty: 24, cases: 4, held: true }, { sku: 'AIREON-PNT-GRY-34', qty: 10, cases: 1, held: true }, { sku: 'XAVIA-HLM-WHT-S', qty: 8, held: true }] })
  const tr = (k: number) => ({ transportationOptionId: chosen.shipments[k].transport[0].transportationOptionId, carrierName: 'UPS', carrierCode: 'UPSN',
    shippingMode: 'GROUND_SMALL_PARCEL', shippingSolution: 'AMAZON_PARTNERED_CARRIER', deliveryWindow: null, quote: money(k === 0 ? 31.2 : 24.8) })
  await fbaShipment({ planRowId: pid, confirmation: 'FBA19RS0001A', amazonId: chosen.shipments[0].shipmentId, name: 'DE restock GALE XL + mixed · 1/2', fc: 'LEJ1',
    status: 'WORKING', amazonStatus: 'READY_TO_SHIP', createdAt: new Date(sentAt.getTime() + HOUR), transport: tr(0),
    boxes: [1, 2, 3, 4].map((k) => box(`FBA19RS0001AU00000${k}`, 'case', 9.4, [['GALE-JKT-BLK-XL', 6]])), items: [{ sku: 'GALE-JKT-BLK-XL', sent: 24 }] })
  await fbaShipment({ planRowId: pid, confirmation: 'FBA19RS0002B', amazonId: chosen.shipments[1].shipmentId, name: 'DE restock GALE XL + mixed · 2/2', fc: 'DTM2',
    status: 'WORKING', amazonStatus: 'READY_TO_SHIP', createdAt: new Date(sentAt.getTime() + HOUR), transport: tr(1),
    boxes: [box('FBA19RS0002BU000001', 'mixed', 22.6, [['AIREON-PNT-GRY-34', 10], ['XAVIA-HLM-WHT-S', 4]], [60, 40, 40]),
      box('FBA19RS0002BU000002', 'mixed', 7.9, [['XAVIA-HLM-WHT-S', 4]], [60, 40, 40])],
    items: [{ sku: 'AIREON-PNT-GRY-34', sent: 10 }, { sku: 'XAVIA-HLM-WHT-S', sent: 8 }] })
}

// d. READY_TO_SHIP that Amazon already shows shipped (Nexus did not mark it): amazonShippedSeenAt, shippedAt null.
{
  const sentAt = ago(3 * DAY)
  const options = placements('IT', 'as', new Date(sentAt.getTime() + 3 * DAY), new Date(sentAt.getTime() + 15 * 60_000), [[27.5]], [0], [0])
  const chosen = options.placements[0]
  const pid = await plan({ name: 'IT vests 2 cases', status: 'READY_TO_SHIP', currentStep: 'TRACKING', market: 'IT', createdAt: new Date(sentAt.getTime() - HOUR), sentAt,
    packing: packingOf('as', sentAt, 0.8, [['AIREON-VEST-YEL-L', 24]]), options, steps: sentSteps(sentAt, 'LABELS'), confirmed: true,
    choice: { placementOptionId: chosen.placementOptionId, shipments: [{ shipmentId: chosen.shipments[0].shipmentId, transportationOptionId: chosen.shipments[0].transport[0].transportationOptionId, deliveryWindowOptionId: null }] },
    amazonIds: [chosen.shipments[0].shipmentId], lines: [{ sku: 'AIREON-VEST-YEL-L', qty: 24, cases: 2, held: true }] })
  await fbaShipment({ planRowId: pid, confirmation: 'FBA19AS0001C', amazonId: chosen.shipments[0].shipmentId, name: 'IT vests 2 cases', fc: 'MXP5', status: 'WORKING',
    amazonStatus: 'SHIPPED', amazonShippedSeenAt: ago(4 * HOUR), createdAt: new Date(sentAt.getTime() + HOUR),
    transport: { transportationOptionId: chosen.shipments[0].transport[0].transportationOptionId, carrierName: 'UPS', carrierCode: 'UPSN', shippingMode: 'GROUND_SMALL_PARCEL', shippingSolution: 'AMAZON_PARTNERED_CARRIER', deliveryWindow: null, quote: money(27.5) },
    boxes: [1, 2].map((k) => box(`FBA19AS0001CU00000${k}`, 'case', 4.2, [['AIREON-VEST-YEL-L', 12]])), items: [{ sku: 'AIREON-VEST-YEL-L', sent: 24, amazonShipped: 24 }] })
}

// e. SHIPPED — marked shipped 2 days ago, tracking sent, Amazon has it in transit.
{
  const sentAt = ago(4 * DAY), shippedAt = ago(2 * DAY)
  const pid = await plan({ name: 'IT boots 2 cases', status: 'SHIPPED', currentStep: 'TRACKING', market: 'IT', createdAt: new Date(sentAt.getTime() - HOUR), sentAt,
    packing: packingOf('sh', sentAt, 0.8, [['MOSS-BOOT-BRN-42', 12]]), steps: [...sentSteps(sentAt, 'LABELS'), step('TRACKING', 'updateShipmentTrackingDetails', new Date(shippedAt.getTime() + 10 * 60_000))],
    confirmed: true, amazonIds: ['shsh11'], lines: [{ sku: 'MOSS-BOOT-BRN-42', qty: 12, cases: 2, shipped: 12 }] })
  await fbaShipment({ planRowId: pid, confirmation: 'FBA19SH0001D', amazonId: 'shsh11', name: 'IT boots 2 cases', fc: 'FCO1', status: 'IN_TRANSIT', amazonStatus: 'IN_TRANSIT',
    createdAt: new Date(sentAt.getTime() + HOUR), shippedAt, boxes: [1, 2].map((k) => box(`FBA19SH0001DU00000${k}`, 'case', 10.8, [['MOSS-BOOT-BRN-42', 6]])),
    transport: { transportationOptionId: 'to-shsh11-pcp', carrierName: 'UPS', carrierCode: 'UPSN', shippingMode: 'GROUND_SMALL_PARCEL', shippingSolution: 'AMAZON_PARTNERED_CARRIER', deliveryWindow: null, quote: money(26.9) },
    tracking: { boxes: [1, 2].map((k) => ({ boxId: `FBA19SH0001DU00000${k}`, trackingId: `1Z0000OV2000${k}` })), sentAt: new Date(shippedAt.getTime() + 10 * 60_000).toISOString() },
    items: [{ sku: 'MOSS-BOOT-BRN-42', sent: 12, amazonShipped: 12 }] })
}

// f. AT_AMAZON — one shipment RECEIVING (30/48, 10/24, synced 20 min ago), one CLOSED fully received.
{
  const sentAt = ago(12 * DAY), shippedAt = ago(9 * DAY)
  const pid = await plan({ name: 'DE GALE restock 1 Dec', status: 'AT_AMAZON', currentStep: 'TRACKING', market: 'DE', createdAt: new Date(sentAt.getTime() - HOUR), sentAt,
    steps: [...sentSteps(sentAt, 'LABELS'), step('TRACKING', 'updateShipmentTrackingDetails', new Date(shippedAt.getTime() + 10 * 60_000))], confirmed: true,
    amazonIds: ['shaa11', 'shaa12'], lines: [{ sku: 'GALE-JKT-BLK-S', qty: 48, cases: 8, shipped: 48 }, { sku: 'GALE-JKT-BLK-L', qty: 24, cases: 4, shipped: 24 }, { sku: 'MOSS-BOOT-BRN-44', qty: 36, cases: 6, shipped: 36 }] })
  await fbaShipment({ planRowId: pid, confirmation: 'FBA19AA0001E', amazonId: 'shaa11', name: 'DE GALE restock 1 Dec · 1/2', fc: 'LEJ1', status: 'RECEIVING', amazonStatus: 'RECEIVING',
    createdAt: new Date(sentAt.getTime() + HOUR), shippedAt, receivedSyncedAt: ago(20 * 60_000),
    tracking: { boxes: [{ boxId: 'FBA19AA0001EU000001', trackingId: '1Z0000OV2AA01' }], sentAt: new Date(shippedAt.getTime() + 10 * 60_000).toISOString() },
    // Amazon started receiving 6 days ago (3 days after the carrier took it); the L line was last counted 2 days ago.
    items: [{ sku: 'GALE-JKT-BLK-S', sent: 48, received: 30, amazonShipped: 48, receivedAt: ago(6 * DAY) }, { sku: 'GALE-JKT-BLK-L', sent: 24, received: 10, amazonShipped: 24, receivedAt: ago(2 * DAY) }] })
  await fbaShipment({ planRowId: pid, confirmation: 'FBA19AA0002F', amazonId: 'shaa12', name: 'DE GALE restock 1 Dec · 2/2', fc: 'MUC3', status: 'CLOSED', amazonStatus: 'CLOSED',
    createdAt: new Date(sentAt.getTime() + HOUR), shippedAt, receivedSyncedAt: ago(2 * DAY), items: [{ sku: 'MOSS-BOOT-BRN-44', sent: 36, received: 36, amazonShipped: 36, receivedAt: ago(5 * DAY) }] })
}

// g. CLOSED short — one shipment closed at 46/48, the other cancelled at Amazon.
{
  const sentAt = ago(25 * DAY), shippedAt = ago(22 * DAY)
  const pid = await plan({ name: 'IT vests + boots Nov', status: 'CLOSED', currentStep: 'TRACKING', market: 'IT', createdAt: new Date(sentAt.getTime() - HOUR), sentAt,
    steps: sentSteps(sentAt, 'LABELS'), confirmed: true, amazonIds: ['shcs11', 'shcs12'],
    lines: [{ sku: 'AIREON-VEST-YEL-L', qty: 48, cases: 4, shipped: 48 }, { sku: 'MOSS-BOOT-BRN-42', qty: 12, cases: 2, shipped: 0 }] })
  await fbaShipment({ planRowId: pid, confirmation: 'FBA19CS0001G', amazonId: 'shcs11', name: 'IT vests + boots Nov · 1/2', fc: 'MXP5', status: 'CLOSED', amazonStatus: 'CLOSED',
    createdAt: new Date(sentAt.getTime() + HOUR), shippedAt, receivedSyncedAt: ago(15 * DAY), items: [{ sku: 'AIREON-VEST-YEL-L', sent: 48, received: 46, amazonShipped: 48, receivedAt: ago(18 * DAY) }] })
  await fbaShipment({ planRowId: pid, confirmation: 'FBA19CS0002H', amazonId: 'shcs12', name: 'IT vests + boots Nov · 2/2', fc: 'BLQ1', status: 'CANCELLED', amazonStatus: 'CANCELLED',
    createdAt: new Date(sentAt.getTime() + HOUR), items: [{ sku: 'MOSS-BOOT-BRN-42', sent: 12, received: 0 }] })
}

// h. FAILED — Amazon refused the placement (problems in steps); the units stay held.
{
  const sentAt = ago(6 * HOUR)
  const refused = [{ code: 'FBA_INB_0182', message: 'The shipment contains an item that cannot be placed in the requested marketplace (GALE-JKT-GRY-M).', severity: 'ERROR', details: 'msku GALE-JKT-GRY-M' }]
  await plan({ name: 'DE grey jacket', status: 'FAILED', currentStep: 'PLACE', market: 'DE', createdAt: new Date(sentAt.getTime() - HOUR), sentAt,
    steps: [...sentSteps(sentAt, 'PLACE').slice(0, 4), step('PLACE', 'generatePlacementOptions', new Date(sentAt.getTime() + 9 * 60_000), 'FAILED', refused)],
    lastError: 'Amazon refused the placement: FBA_INB_0182 (GALE-JKT-GRY-M cannot be placed). Try again or cancel the plan.',
    lines: [{ sku: 'GALE-JKT-GRY-M', qty: 3, held: true }] })
}

// i. HELD — Amazon writes are off on this server: the job waits at LABELS and checks again.
{
  const sentAt = ago(26 * HOUR)
  await plan({ name: 'IT boots one case', status: 'HELD', currentStep: 'LABELS', market: 'IT', createdAt: new Date(sentAt.getTime() - HOUR), sentAt, confirmed: true,
    steps: sentSteps(sentAt, 'CONFIRM'), nextCheckAt: ahead(25 * 60_000),
    lastError: 'Held: Amazon writes are off on this server (NEXUS_AMAZON_WRITES). The plan goes on when they are switched on.',
    lines: [{ sku: 'MOSS-BOOT-BRN-42', qty: 6, cases: 1, held: true }] })
}

// j. CANCELLED by a person (before Amazon had it shipped); its hold was released.
{
  const sentAt = ago(6 * DAY), cancelledAt = ago(5 * DAY)
  await plan({ name: 'DE helmets (cancelled)', status: 'CANCELLED', currentStep: 'CANCEL', market: 'DE', createdAt: new Date(sentAt.getTime() - HOUR), sentAt, cancelledAt,
    steps: [...sentSteps(sentAt, 'CONFIRM'), step('CANCEL', 'cancelInboundPlan', cancelledAt)], lines: [{ sku: 'XAVIA-HLM-WHT-M', qty: 2 }] })
}

// --scenario review: the plan states the review round could not see (hold ending / ended, options expired, Amazon's cancel).
if (REVIEW) {
  const caseShipment = async (pid: string, tag: string, sentAt: Date, sku: string, cases: number, fc: string, name: string) => {
    const f = FBA_SKUS.find((x) => x.sku === sku) ?? fail(`review plan: ${sku} is not an FBA SKU`)
    const amazonId = `sh${tag}11`
    await fbaShipment({ planRowId: pid, confirmation: `FBA19${tag.toUpperCase()}0001R`, amazonId, name, fc, status: 'WORKING', amazonStatus: 'READY_TO_SHIP',
      createdAt: new Date(sentAt.getTime() + HOUR), transport: { transportationOptionId: `to-${amazonId}-pcp`, carrierName: 'UPS', carrierCode: 'UPSN', shippingMode: 'GROUND_SMALL_PARCEL',
        shippingSolution: 'AMAZON_PARTNERED_CARRIER', deliveryWindow: null, quote: money(19.4) },
      boxes: Array.from({ length: cases }, (_, k) => box(`FBA19${tag.toUpperCase()}0001RU00000${k + 1}`, 'case', f.caseKg, [[sku, f.upc]])), items: [{ sku, sent: cases * f.upc }] })
    return amazonId
  }
  // k. READY_TO_SHIP, its hold ends in 20 h (sent 44 d 4 h ago; a hold lasts 45 days).
  {
    const sentAt = ago(45 * DAY - 20 * HOUR)
    const pid = await plan({ name: 'DE trousers (hold ending)', status: 'READY_TO_SHIP', currentStep: 'TRACKING', market: 'DE', createdAt: new Date(sentAt.getTime() - HOUR), sentAt,
      steps: sentSteps(sentAt, 'LABELS'), confirmed: true, amazonIds: ['shhe11'], lines: [{ sku: 'AIREON-PNT-GRY-34', qty: 10, cases: 1, held: true }] })
    await caseShipment(pid, 'he', sentAt, 'AIREON-PNT-GRY-34', 1, 'DTM2', 'DE trousers (hold ending)')
  }
  // l. READY_TO_SHIP, its hold ended yesterday (sent 46 days ago); the hold still stands until a person acts.
  {
    const sentAt = ago(46 * DAY)
    const pid = await plan({ name: 'IT helmets (hold ended)', status: 'READY_TO_SHIP', currentStep: 'TRACKING', market: 'IT', createdAt: new Date(sentAt.getTime() - HOUR), sentAt,
      steps: sentSteps(sentAt, 'LABELS'), confirmed: true, amazonIds: ['shhx11'], lines: [{ sku: 'XAVIA-HLM-WHT-S', qty: 4, cases: 1, held: true }] })
    await caseShipment(pid, 'hx', sentAt, 'XAVIA-HLM-WHT-S', 1, 'FCO1', 'IT helmets (hold ended)')
  }
  // m. WAITING_FOR_CHOICE whose placement options expired 6 h ago (sent 4 days ago, nobody picked one).
  {
    const sentAt = ago(4 * DAY)
    const options = placements('DE', 'ox', ago(6 * HOUR), new Date(sentAt.getTime() + 15 * 60_000), [[29.8], [16.4, 15.2]], [0, 0], [0, 3.1])
    await plan({ name: 'DE boots (options expired)', status: 'WAITING_FOR_CHOICE', currentStep: 'CONFIRM', market: 'DE', createdAt: new Date(sentAt.getTime() - HOUR), sentAt,
      packing: packingOf('ox', sentAt, 0.8, [['MOSS-BOOT-BRN-44', 6]]), options, steps: sentSteps(sentAt, 'CONFIRM'),
      lines: [{ sku: 'MOSS-BOOT-BRN-44', qty: 6, cases: 1, held: true }] })
  }
  // n. CANCELLED by Amazon: every shipment CANCELLED at Amazon, no cancel by a person (cancelledAt null); holds released.
  {
    const sentAt = ago(9 * DAY)
    const pid = await plan({ name: 'IT vests (cancelled by Amazon)', status: 'CANCELLED', currentStep: 'TRACKING', market: 'IT', createdAt: new Date(sentAt.getTime() - HOUR), sentAt,
      steps: sentSteps(sentAt, 'LABELS'), confirmed: true, amazonIds: ['shca11', 'shca12'],
      lastError: 'Amazon cancelled both shipments of this plan (FBA_INB_0326: inbound for this destination is closed).',
      lines: [{ sku: 'AIREON-VEST-YEL-L', qty: 24, cases: 2 }, { sku: 'MOSS-BOOT-BRN-42', qty: 6, cases: 1 }] })
    await fbaShipment({ planRowId: pid, confirmation: 'FBA19CA0001S', amazonId: 'shca11', name: 'IT vests (cancelled by Amazon) · 1/2', fc: 'MXP5', status: 'CANCELLED',
      amazonStatus: 'CANCELLED', createdAt: new Date(sentAt.getTime() + HOUR), items: [{ sku: 'AIREON-VEST-YEL-L', sent: 24 }] })
    await fbaShipment({ planRowId: pid, confirmation: 'FBA19CA0002T', amazonId: 'shca12', name: 'IT vests (cancelled by Amazon) · 2/2', fc: 'BLQ1', status: 'CANCELLED',
      amazonStatus: 'CANCELLED', createdAt: new Date(sentAt.getTime() + HOUR), items: [{ sku: 'MOSS-BOOT-BRN-42', sent: 6 }] })
  }
}

// The fixture's 3 plans (seed-outbound): their Amazon shipment rows, so the board shows FC, boxes and status.
{
  const fixturePlans = (await q(`SELECT id, status, "shipmentIds", name, "createdAt" FROM "FbaInboundPlanV2" WHERE "workspaceId" = $1 AND id LIKE 'ov2\\_fbaplan\\_%' ORDER BY id`, ws)).rows
  const FIX_FC: Record<string, string> = { FBA19X7K2M: 'LEJ1', FBA19W2P8Q: 'MXP5', FBA19V4D7N: 'LEJ1' }
  for (const fp of fixturePlans) {
    const conf = (fp.shipmentIds as string[])[0]
    const lines = (await q(`SELECT p.sku, l.quantity FROM "FbaInboundPlanLine" l JOIN "Product" p ON p.id = l."productId" WHERE l."planRowId" = $1`, [fp.id])).rows as Array<{ sku: string; quantity: number }>
    const shipped = fp.status === 'SHIPPED'
    const shippedAt = conf === 'FBA19V4D7N' ? ago(4 * DAY) : shipped ? ago(1 * DAY) : null
    await fbaShipment({ planRowId: fp.id, confirmation: conf, amazonId: `sh${conf.toLowerCase()}`, name: fp.name, fc: FIX_FC[conf] ?? 'LEJ1',
      status: shipped ? (conf === 'FBA19V4D7N' ? 'IN_TRANSIT' : 'SHIPPED') : 'WORKING', amazonStatus: shipped ? 'IN_TRANSIT' : 'READY_TO_SHIP', createdAt: fp.createdAt, shippedAt,
      items: lines.map((l) => ({ sku: l.sku, sent: l.quantity, amazonShipped: shipped ? l.quantity : null })) })
  }
}

// Sealed cases at IT-MAIN for 6 SKUs (free ones + the ones the held lines above keep).
for (const [sku, cases] of [['AIREON-VEST-YEL-L', 3], ['GALE-JKT-BLK-L', 1], ['XAVIA-HLM-WHT-L', 2], ['GALE-JKT-BLK-XL', 4], ['AIREON-PNT-GRY-34', 1], ['MOSS-BOOT-BRN-42', 1]] as const) {
  await setSealed(sku, cases)
}

/* ── FBA automation: switch, business numbers, rules ──────────────────────────────────────────── */

await insert('AutomationSwitch', { id: 'ov2_switch_fba_send', key: 'fba-send', mode: 'PROPOSE', reason: 'Seeded: proposals after 2 OBSERVE runs', setBy: 'user:ov2-demo', setAt: ago(6 * DAY) })
const brandValues = { ...settingsRow, fbaAutoRunAt: `${String(RUN_HH).padStart(2, '0')}:${String(RUN_MM).padStart(2, '0')}`, fbaAutoKill: false, fbaAutoMaxUnitsPerRun: 400, fbaAutoMaxUnitsPerSku: 60, fbaAutoMinUnits: 2,
  fbaAutoStaleHours: 26, fbaAutoIgnoreStuckDays: 30, fbaAutoFeedLocationIds: [MAIN] }
const brand = (await q(`SELECT id FROM "BrandSettings" WHERE "workspaceId" = $1 ORDER BY "createdAt" LIMIT 1`, ws)).rows[0]
if (brand) {
  const cols = Object.keys(brandValues)
  await q(`UPDATE "BrandSettings" SET ${cols.map((c, i) => `"${c}" = $${i + 2}`).join(', ')}, "updatedAt" = now() WHERE id = $1`, [brand.id, ...cols.map((c) => (brandValues as Record<string, unknown>)[c])])
} else {
  await insert('BrandSettings', { id: 'ov2_brand', companyName: 'OV2 Demo Business', ...brandValues, updatedAt: new Date() })
}

type Trigger = { reorderPoint: boolean; unitsAtOrBelow: number | null; coverAtOrBelowDays: number | null }
type Rule = { id: string; name: string; level: 'OFF' | 'OBSERVE' | 'PROPOSE'; scope: 'BUSINESS' | 'BRAND' | 'SKU'; market: 'IT' | 'DE'; brands: string[]; skus: string[]
  trigger: Trigger; overrides: Partial<FbaSendSettings> | null; maxUnitsPerSku: number | null; minLineUnits: number | null; minDraftUnits: number | null; note: string; createdAt: Date }
const RULES: Rule[] = [
  { id: 'ov2_fbarule_gale_de', name: 'GALE jackets → Amazon DE', level: 'PROPOSE', scope: 'BRAND', market: 'DE', brands: ['GALE'], skus: [],
    trigger: { reorderPoint: true, unitsAtOrBelow: 25, coverAtOrBelowDays: null }, overrides: null, maxUnitsPerSku: 60, minLineUnits: 2, minDraftUnits: null,
    note: 'Touring jackets, cases where sealed', createdAt: ago(20 * DAY) },
  { id: 'ov2_fbarule_vest_it', name: 'AIREON vest L → Amazon IT', level: 'OBSERVE', scope: 'SKU', market: 'IT', brands: [], skus: ['AIREON-VEST-YEL-L'],
    trigger: { reorderPoint: false, unitsAtOrBelow: null, coverAtOrBelowDays: 60 }, overrides: { packMode: 'CASE_ONLY', rounding: 'NEAREST', targetCoverDays: 70 }, maxUnitsPerSku: null,
    minLineUnits: null, minDraftUnits: null, note: 'Hi-vis vests in full cases of 12 only (watch first)', createdAt: ago(18 * DAY) },
  { id: 'ov2_fbarule_moss_it', name: 'MOSS boots → Amazon IT', level: 'PROPOSE', scope: 'BRAND', market: 'IT', brands: ['MOSS'], skus: [],
    trigger: { reorderPoint: false, unitsAtOrBelow: null, coverAtOrBelowDays: 50 }, overrides: { targetCoverDays: 60 }, maxUnitsPerSku: null, minLineUnits: null,
    minDraftUnits: null, note: 'Boots: aim for 60 days', createdAt: ago(16 * DAY) },
  { id: 'ov2_fbarule_all_de', name: 'Everything else → Amazon DE', level: 'OFF', scope: 'BUSINESS', market: 'DE', brands: [], skus: [],
    trigger: { reorderPoint: true, unitsAtOrBelow: null, coverAtOrBelowDays: null }, overrides: null, maxUnitsPerSku: null, minLineUnits: null, minDraftUnits: 10,
    note: 'Off until the helmets are re-boxed', createdAt: ago(14 * DAY) },
]
// --scenario review: two more PROPOSE rules, made yesterday at 03:00 Rome (so they ran yesterday, SKIPPED, and today).
const REVIEW_RULES: Rule[] = REVIEW ? [
  { id: 'ov2_fbarule_xavia_de', name: 'XAVIA helmets → Amazon DE', level: 'PROPOSE', scope: 'BRAND', market: 'DE', brands: ['XAVIA'], skus: [],
    trigger: { reorderPoint: true, unitsAtOrBelow: null, coverAtOrBelowDays: null }, overrides: null, maxUnitsPerSku: 40, minLineUnits: 2, minDraftUnits: null,
    note: 'Helmets in cases of 4', createdAt: romeAt(RUN_DAYS[1], 3) },
  { id: 'ov2_fbarule_trousers_de', name: 'AIREON trousers → Amazon DE', level: 'PROPOSE', scope: 'SKU', market: 'DE', brands: [], skus: ['AIREON-PNT-GRY-34'],
    trigger: { reorderPoint: false, unitsAtOrBelow: null, coverAtOrBelowDays: 70 }, overrides: { targetCoverDays: 90 }, maxUnitsPerSku: null, minLineUnits: null,
    minDraftUnits: null, note: 'Trousers: keep three months at Amazon', createdAt: romeAt(RUN_DAYS[1], 3) },
] : []
RULES.push(...REVIEW_RULES)
for (const r of RULES) {
  await insert('FbaAutomationRule', { id: r.id, name: r.name, level: r.level, scope: r.scope, market: r.market, fromLocationIds: [MAIN], brands: r.brands, productTypes: [],
    productIds: r.skus.map((s) => P(s).id), trigger: r.trigger, overrides: r.overrides, maxUnitsPerSku: r.maxUnitsPerSku, minLineUnits: r.minLineUnits,
    minDraftUnits: r.minDraftUnits, note: r.note, createdBy: 'user:ov2-demo', createdAt: r.createdAt, updatedAt: r.createdAt })
}

/* ── what the run reads, per SKU (the same terms as fba-send-qty.service), now ────────────────── */

const LIVE = new Set(['DRAFT', 'CLOSED', 'CANCELLED'])
const planLines = (await q(`SELECT p.sku, l.quantity, l."shippedQuantity", pl.status, pl."marketplaceId", pl."sourceLocationId" FROM "FbaInboundPlanLine" l
  JOIN "FbaInboundPlanV2" pl ON pl.id = l."planRowId" JOIN "Product" p ON p.id = l."productId" WHERE pl."workspaceId" = $1 AND pl.source IS NOT NULL`, ws)).rows as
  Array<{ sku: string; quantity: number; shippedQuantity: number; status: string; marketplaceId: string | null; sourceLocationId: string | null }>
async function liveInput(sku: string, market: string, settings: FbaSendSettings): Promise<FbaSendQtyInput> {
  const main = (await level(MAIN, sku)) ?? fail(`${sku}: no IT-MAIN level`)
  const upc = FBA_SKUS.find((f) => f.sku === sku)?.upc
  const sealed: CaseCount[] = upc && sealedAt.get(sku) ? [{ unitsPerCase: upc, cases: sealedAt.get(sku)! }] : []
  const mine = planLines.filter((l) => l.sku === sku)
  const amazonUnits = Number((await q(`SELECT COALESCE(sum("unitsSold"),0)::int AS n FROM "DailySalesAggregate" WHERE "workspaceId" = $1 AND sku = $2 AND channel = 'AMAZON'
    AND marketplace = $3 AND day >= $4`, [workspace, sku, market, ago(30 * DAY)])).rows[0].n)
  const ownUnits = Number((await q(`SELECT COALESCE(sum("unitsSold"),0)::int AS n FROM "DailySalesAggregate" WHERE "workspaceId" = $1 AND sku = $2 AND channel <> 'AMAZON'
    AND day >= $3`, [workspace, sku, ago(30 * DAY)])).rows[0].n)
  const drafts = mine.filter((l) => l.status === 'DRAFT' && l.quantity > 0)
  return {
    fbaAvailable: await poolAvailable(sku, market),
    amazonInTransit: inboundOf(sku), amazonInTransitStale: INBOUND.some((r) => r.sku === sku && r.stale),
    markedShipped: mine.filter((l) => ['READY_TO_SHIP', 'SHIPPED'].includes(l.status)).reduce((n, l) => n + l.shippedQuantity, 0),
    inOpenPlans: mine.filter((l) => !LIVE.has(l.status)).reduce((n, l) => n + Math.max(0, l.quantity - l.shippedQuantity), 0),
    inDrafts: drafts.filter((l) => l.marketplaceId === MARKETPLACE_IDS[market]).reduce((n, l) => n + l.quantity, 0),
    speed: amazonUnits / 30, ownChannelsPerDay: ownUnits / 30,
    fromAvailable: Math.max(0, main.available), inOpenDraftsFromHere: drafts.filter((l) => l.sourceLocationId === MAIN).reduce((n, l) => n + l.quantity, 0),
    freeSealed: caseSplit({ quantity: main.quantity, reserved: main.reserved, cases: sealed }).freeSealed, soldFbaAndFbm: false, settings,
  }
}

/* ── runs, snapshots, proposals (the last 3 Rome days: DONE · SKIPPED stale · DONE) ───────────── */

type Decision = { snapshotId: string; sku: string; inputs: FbaSendQtyInput; result: FbaSendQtyResult; steps: string[]; ours: number | null; pack: FbaPack | null
  decision: 'PROPOSE' | 'OBSERVE' | 'OK' | 'SKIP' | 'IN_DRAFT' | 'CAPPED' | 'BELOW_MIN'; reason: string | null }
const URGENT = new Set(['CRITICAL', 'HIGH'])
function triggerMet(t: Trigger, r: FbaSendQtyResult): { due: boolean; why: string } {
  if (t.reorderPoint && (r.band === 'CRITICAL' || r.band === 'HIGH' || r.band === 'REORDER')) return { due: true, why: `band ${r.band}` }
  const atAmazon = r.fbaAvailable + r.fbaInTransit
  if (t.unitsAtOrBelow !== null && atAmazon <= t.unitsAtOrBelow) return { due: true, why: `${atAmazon} units at or below ${t.unitsAtOrBelow}` }
  if (t.coverAtOrBelowDays !== null && r.fbaCover !== null && r.fbaCover <= t.coverAtOrBelowDays) return { due: true, why: `cover ${r.fbaCover} d at or below ${t.coverAtOrBelowDays} d` }
  const words: string[] = []
  if (t.reorderPoint) words.push(r.band ? `band ${r.band}` : 'no cover (no Amazon sales)')
  if (t.unitsAtOrBelow !== null) words.push(`${atAmazon} units > ${t.unitsAtOrBelow}`)
  if (t.coverAtOrBelowDays !== null) words.push(r.fbaCover === null ? 'no cover' : `cover ${r.fbaCover} d > ${t.coverAtOrBelowDays} d`)
  return { due: false, why: `Not due: ${words.join(', ')}` }
}
/** The run's decision for one SKU (run.service.ts `decide`, From #1 only: From is always IT-MAIN here). */
function decide(rule: Rule, input: FbaSendQtyInput): Decision {
  const result = fbaSendQty(input)
  const base: Decision = { snapshotId: id('fbasnap'), sku: '', inputs: input, result, steps: [...result.steps], ours: null, pack: null, decision: 'OK', reason: null }
  if (result.skip) return { ...base, decision: 'SKIP', reason: result.skip.words }
  const met = triggerMet(rule.trigger, result)
  if (!met.due) return { ...base, reason: met.why }
  if (result.need === 0) return { ...base, reason: 'Due, but nothing is needed: enough at, to and planned for Amazon' }
  if (input.inDrafts > 0) return { ...base, decision: 'IN_DRAFT', reason: `${input.inDrafts} units already in an open draft` }
  let pack = result.ours
  if (!pack || pack.units === 0) return { ...base, ours: 0, decision: 'CAPPED', reason: result.limitedBy === 'CASES' ? 'No whole case fits what may leave the warehouse' : `Warehouse free is ${result.warehouseFree}` }
  let decision: Decision['decision'] = rule.level === 'OBSERVE' ? 'OBSERVE' : 'PROPOSE'
  let reason: string | null = met.why
  const cap = [rule.maxUnitsPerSku, brandValues.fbaAutoMaxUnitsPerSku].filter((c): c is number => typeof c === 'number').reduce((a, b) => Math.min(a, b), Infinity)
  if (Number.isFinite(cap) && pack.units > cap) {
    pack = fbaPack({ need: cap, cap, freeSealed: input.freeSealed, packMode: input.settings.packMode, rounding: 'DOWN' })
    base.steps.push(`Capped: at most ${cap} units per SKU → ${pack.units}`)
    decision = 'CAPPED'; reason = `Capped at ${cap} units per SKU`
  }
  if (rule.minLineUnits !== null && pack.units < rule.minLineUnits && !URGENT.has(result.band ?? '')) {
    base.steps.push(`Below the smallest line (${pack.units} < ${rule.minLineUnits}): waits`)
    return { ...base, ours: pack.units, pack, decision: 'BELOW_MIN', reason: `Too small (${pack.units} < ${rule.minLineUnits}), waits` }
  }
  return { ...base, ours: pack.units, pack, decision, reason }
}
const ownedBy = (rule: Rule): string[] => {
  const inPool = FBA_SKUS.filter((f) => f.market === rule.market || (rule.market === 'IT' && ['MOSS-BOOT-BRN-44'].includes(f.sku)))
  if (rule.scope === 'SKU') return rule.skus
  if (rule.scope === 'BRAND') return inPool.filter((f) => rule.brands.includes(P(f.sku).brand) && !RULES.some((o) => o.scope === 'SKU' && o.market === rule.market && o.skus.includes(f.sku))).map((f) => f.sku)
  return inPool.filter((f) => !RULES.some((o) => o !== rule && o.market === rule.market && o.scope !== 'BUSINESS' && (o.brands.includes(P(f.sku).brand) || o.skus.includes(f.sku)))).map((f) => f.sku)
}
/** History: what differed 2 days ago (more stock at Amazon, no draft yet, the boots not shipped yet, a jacket still free). */
const BEFORE: Record<string, Partial<FbaSendQtyInput>> = {
  'GALE-JKT-BLK-L': { fbaAvailable: 220 }, 'GALE-JKT-BLK-S': { fbaAvailable: 120 }, 'GALE-JKT-BLK-XL': { fbaAvailable: 90 }, 'GALE-JKT-GRY-M': { fbaAvailable: 30 },
  'GALE-JKT-BLK-M': { fromAvailable: 2, inDrafts: 0, inOpenDraftsFromHere: 0 },
  'MOSS-BOOT-BRN-42': { amazonInTransit: 0, markedShipped: 0, inOpenPlans: 24, inDrafts: 0, inOpenDraftsFromHere: 0 },
}
const dataAges = (day: string, ok: boolean) => {
  const read = ok ? (day === D0 ? lastRead : romeAt(RUN_DAYS[0], 1, 0)) : romeAt(RUN_DAYS[0], 1, 0)
  const hours = Math.floor((runAt(day).getTime() - read.getTime()) / HOUR)
  return { fbaStockAt: read.toISOString(), fbaStockHours: hours, fbaStockFailed: false, staleHours: 26, salesDay: addDays(day, -1), salesOk: true, amazonAccountOk: true }
}
let runs = 0, snapshots = 0
const proposalIds: Record<string, string> = {}
async function run(rule: Rule, day: string): Promise<{ runId: string; decisions: Decision[] }> {
  const runId = id('fbarun'); runs++
  const startedAt = runAt(day)
  const settings = fbaSendSettingsOf({ ...BUSINESS, ...(rule.overrides ?? {}) })
  const stale = day === RUN_DAYS[1]
  const ages = dataAges(day, !stale)
  const base = { id: runId, ruleId: rule.id, kind: 'SCHEDULED', level: rule.level, runDay: dayDate(day), dedupeKey: `sched:${rule.id}:${day}`,
    settings: { ...settings, rule: { trigger: rule.trigger, maxUnitsPerSku: rule.maxUnitsPerSku, minLineUnits: rule.minLineUnits, minDraftUnits: rule.minDraftUnits } },
    dataAges: ages, fbaSyncAt: new Date(ages.fbaStockAt), startedBy: null, startedAt, finishedAt: new Date(startedAt.getTime() + 40_000) }
  if (stale) {
    await insert('FbaAutomationRun', { ...base, status: 'SKIPPED', skipReason: `The Amazon FBA stock read is ${ages.fbaStockHours} h old (limit 26 h)`, counts: {} })
    return { runId, decisions: [] }
  }
  const decisions: Decision[] = []
  for (const sku of ownedBy(rule)) {
    const live = await liveInput(sku, rule.market, settings)
    const input = day === D0 ? live : { ...live, ...(BEFORE[sku] ?? {}), inDrafts: BEFORE[sku]?.inDrafts ?? 0, inOpenDraftsFromHere: BEFORE[sku]?.inOpenDraftsFromHere ?? 0 }
    decisions.push({ ...decide(rule, input), sku })
  }
  const inCard = decisions.filter((d) => ['PROPOSE', 'OBSERVE', 'CAPPED'].includes(d.decision) && (d.ours ?? 0) > 0)
  const counts = { looked: decisions.length, due: decisions.filter((d) => d.decision !== 'OK' && d.decision !== 'SKIP').length, proposed: inCard.length,
    skipped: decisions.filter((d) => d.decision === 'SKIP').length, capped: decisions.filter((d) => d.decision === 'CAPPED').length,
    inDraft: decisions.filter((d) => d.decision === 'IN_DRAFT').length, belowMin: decisions.filter((d) => d.decision === 'BELOW_MIN').length,
    units: inCard.reduce((n, d) => n + (d.ours ?? 0), 0), proposals: inCard.length ? 1 : 0 }
  await insert('FbaAutomationRun', { ...base, status: 'DONE', counts })
  for (const d of decisions) {
    snapshots++
    const { steps: _steps, ...result } = d.result
    await insert('FbaAutomationSkuSnapshot', { id: d.snapshotId, runId, ruleId: rule.id, productId: P(d.sku).id, sku: d.sku, market: rule.market, fromLocationId: MAIN,
      runDay: dayDate(day), inputs: { ...d.inputs, amazonSays: null, name: P(d.sku).name, thumbnailUrl: null, from: 'IT-MAIN' }, result, steps: d.steps,
      band: d.result.band, cover: d.result.fbaCover, need: d.result.need, ours: d.ours, decision: d.decision, reason: d.reason, createdAt: startedAt })
  }
  await insert('CronRun', { id: id('cron'), jobName: 'fba-automation', startedAt, finishedAt: base.finishedAt, status: 'SUCCESS', triggeredBy: 'cron',
    outputSummary: `rule=${rule.id} proposals=${counts.proposals} units=${counts.units}` })
  return { runId, decisions }
}
async function card(rule: Rule, day: string, runId: string, decisions: Decision[], status: string, extra: Record<string, unknown> = {},
  edit?: (lines: Array<Record<string, unknown>>) => void): Promise<string | null> {
  const kept = decisions.filter((d) => ['PROPOSE', 'OBSERVE', 'CAPPED'].includes(d.decision) && (d.ours ?? 0) > 0)
  if (kept.length === 0) return null
  const lines: Array<Record<string, unknown>> = kept.map((d) => ({ productId: P(d.sku).id, sku: d.sku, cases: d.pack?.cases ?? [], looseUnits: d.pack?.looseUnits ?? 0,
    units: d.ours ?? 0, snapshotId: d.snapshotId, skipped: false, proposedUnits: d.ours ?? 0 }))
  edit?.(lines)
  const active = lines.filter((l) => !l.skipped && (l.units as number) > 0)
  const pid = id('fbaprop')
  await insert('FbaAutomationProposal', { id: pid, runId, ruleId: rule.id, market: rule.market, fromLocationId: MAIN, runDay: dayDate(day), status, lines,
    units: active.reduce((n, l) => n + (l.units as number), 0), skus: active.length, expiresAt: new Date(runAt(day).getTime() + 3 * DAY),
    createdAt: new Date(runAt(day).getTime() + 40_000), updatedAt: new Date(), ...extra })
  return pid
}

const [galeDe, vestIt, mossIt] = RULES
// 2 days ago — GALE: only GALE-JKT-BLK-M was due and free → approved at 08:40 → the automation draft (below).
{
  const r = await run(galeDe, RUN_DAYS[0])
  proposalIds.approved = (await card(galeDe, RUN_DAYS[0], r.runId, r.decisions, 'APPROVED', { decidedBy: PERSON, decidedAt: romeAt(RUN_DAYS[0], 8, 40) },
    (lines) => { for (const l of lines) l.inDraft = true })) ?? fail('the GALE run 2 days ago made no card: check BEFORE')
  const v = await run(vestIt, RUN_DAYS[0])
  proposalIds.expired = (await card(vestIt, RUN_DAYS[0], v.runId, v.decisions, 'EXPIRED')) ?? fail('the vest run 2 days ago made no card')
  const m = await run(mossIt, RUN_DAYS[0])
  proposalIds.skipped = (await card(mossIt, RUN_DAYS[0], m.runId, m.decisions, 'SKIPPED', { decidedBy: PERSON, decidedAt: romeAt(RUN_DAYS[0], 9, 5),
    skipReason: 'The boots go with the plan already under way' })) ?? fail('the MOSS run 2 days ago made no card: check BEFORE')
}
// The APPROVED card's draft (source automation), made before the next runs read the drafts.
{
  const lines = (await q(`SELECT lines FROM "FbaAutomationProposal" WHERE id = $1`, [proposalIds.approved])).rows[0].lines as Array<{ sku: string; units: number; cases: CaseCount[] }>
  const draft = await plan({ name: `Auto ${RUN_DAYS[0]} · IT-MAIN → Amazon DE`, status: 'DRAFT', currentStep: 'CREATE', market: 'DE', source: 'automation',
    createdAt: romeAt(RUN_DAYS[0], 8, 40), lines: lines.map((l) => ({ sku: l.sku, qty: l.units, cases: l.cases.reduce((n, c) => n + c.cases, 0) })) })
  await q(`UPDATE "FbaAutomationProposal" SET "planId" = $2 WHERE id = $1`, [proposalIds.approved, draft])
  planLines.push(...lines.map((l) => ({ sku: l.sku, quantity: l.units, shippedQuantity: 0, status: 'DRAFT', marketplaceId: MARKETPLACE_IDS.DE, sourceLocationId: MAIN })))
}
// Yesterday — every rule SKIPPED: the FBA stock read was too old.
for (const rule of [galeDe, vestIt, mossIt]) await run(rule, RUN_DAYS[1])
// The latest run — GALE: a PENDING card, one line edited by a person; the vest: OBSERVED (the older one expired); MOSS: nothing due.
{
  const r = await run(galeDe, D0)
  proposalIds.pending = (await card(galeDe, D0, r.runId, r.decisions, 'PENDING', {}, (lines) => {
    const l = lines.find((x) => (x.units as number) >= 2 && (x.looseUnits as number) >= 1) ?? fail('the latest GALE card has no loose line to edit')
    l.units = (l.units as number) - 1; l.looseUnits = Math.max(0, (l.looseUnits as number) - 1); l.editedBy = PERSON; l.editedAt = ahead(-30 * 60_000).toISOString()
    l.editReason = 'Keep one for the shop window'
  })) ?? fail('the latest GALE run made no card')
  await q(`UPDATE "FbaAutomationProposal" SET "editedBy" = $2, "editedAt" = $3 WHERE id = $1`, [proposalIds.pending, PERSON, ago(30 * 60_000)])
  const v = await run(vestIt, D0)
  proposalIds.observed = (await card(vestIt, D0, v.runId, v.decisions, 'OBSERVED')) ?? fail('the latest vest run made no card')
  await run(mossIt, D0)
}
// --scenario review: the two extra rules — yesterday SKIPPED with the others, today a PENDING card each (3 PENDING in all).
for (const rule of REVIEW_RULES) {
  await run(rule, RUN_DAYS[1])
  const r = await run(rule, D0)
  proposalIds[rule.id] = (await card(rule, D0, r.runId, r.decisions, 'PENDING')) ?? fail(`review: the latest run of ${rule.name} made no card: ${JSON.stringify(r.decisions.map((d) => [d.sku, d.decision, d.reason]))}`)
}

await q('COMMIT')

/* ── read back: rows per state ────────────────────────────────────────────────────────────────── */

const groups = async (sql: string) => Object.fromEntries((await q(sql, ws)).rows.map((r) => [r.k as string, r.n as number]))
const fba = {
  plans: await groups(`SELECT status AS k, count(*)::int AS n FROM "FbaInboundPlanV2" WHERE "workspaceId" = $1 AND id LIKE 'ov2\\_%' GROUP BY status`),
  planSources: await groups(`SELECT source AS k, count(*)::int AS n FROM "FbaInboundPlanV2" WHERE "workspaceId" = $1 AND id LIKE 'ov2\\_%' GROUP BY source`),
  shipments: await groups(`SELECT status::text AS k, count(*)::int AS n FROM "FBAShipment" WHERE "workspaceId" = $1 AND id LIKE 'ov2\\_%' GROUP BY status`),
  amazonShownShipped: (await q(`SELECT count(*)::int AS n FROM "FBAShipment" WHERE "workspaceId" = $1 AND id LIKE 'ov2\\_%' AND "amazonShippedSeenAt" IS NOT NULL AND "shippedAt" IS NULL`, ws)).rows[0].n,
  holds, salesRows,
  bands: Object.fromEntries((['CRITICAL', 'HIGH', 'REORDER', 'OK'] as Band[]).map((b) => [b, FBA_SKUS.filter((f) => f.band === b).length])),
  rules: await groups(`SELECT level AS k, count(*)::int AS n FROM "FbaAutomationRule" WHERE "workspaceId" = $1 AND id LIKE 'ov2\\_%' GROUP BY level`),
  runs: await groups(`SELECT status AS k, count(*)::int AS n FROM "FbaAutomationRun" WHERE "workspaceId" = $1 AND id LIKE 'ov2\\_%' GROUP BY status`),
  snapshots: await groups(`SELECT decision AS k, count(*)::int AS n FROM "FbaAutomationSkuSnapshot" WHERE "workspaceId" = $1 AND id LIKE 'ov2\\_%' GROUP BY decision`),
  proposals: await groups(`SELECT status AS k, count(*)::int AS n FROM "FbaAutomationProposal" WHERE "workspaceId" = $1 AND id LIKE 'ov2\\_%' GROUP BY status`),
  proposalsEdited: (await q(`SELECT count(*)::int AS n FROM "FbaAutomationProposal" WHERE "workspaceId" = $1 AND id LIKE 'ov2\\_%' AND "editedBy" IS NOT NULL`, ws)).rows[0].n,
  runDays: RUN_DAYS, purgedRows: purged,
}
await client.end()
const seedFile = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : { workspace }
seedFile.counts = { ...(seedFile.counts ?? {}), fba }
writeFileSync(out, JSON.stringify(seedFile, null, 2))
chmodSync(out, 0o600)
console.log(`✓ ov2 FBA seed in ${workspace}: ${JSON.stringify(fba)}`)
void runs; void snapshots; void shipmentIds; void planIds; void pDraft
