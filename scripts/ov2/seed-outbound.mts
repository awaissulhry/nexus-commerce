#!/usr/bin/env -S npx tsx
/**
 * Outbound v2 (local build only) — seed the ONE Outbound sample data set (canvas/outbound/FIXTURES.json) into the
 * throwaway local database of `scripts/ov2/stack.sh`, so every rebuilt screen can be compared with its board.
 * This folder is dropped before the final PR (`chore(ov2): drop local stack scripts`).
 *
 * SAFETY
 * - The target must be loopback and its database name must contain "test" (`sheetFixtureDatabaseConfig`).
 * - Imports NOTHING from apps/api/src: its db.js loads env.ts, which reads the root .env (production). `pg` + SQL only.
 * - Channel connections are made WITHOUT credentials; it refuses to run when an active connection holds credentials.
 * - Every id starts `ov2_`. The product names, SKUs and buyers come from the untracked --fixtures file (made-up data).
 *
 * WHAT
 * Business `--workspace` (default the legacy one): 4 channel connections, warehouse IT-MAIN (+ its location, 9 bins),
 * one Amazon FBA location per market, 49 products with a photo each (inline SVG), stock, holds, 34 orders with their
 * parcels, tracking uploads, MCF requests, 3 Send-to-FBA plans, notes, and a mock-only Sendcloud carrier.
 * Dates: the fixture clock is Wed 9 Dec 2026 15:00 Europe/Rome; every date moves by (now − that), so "Due today" is
 * due today on the day you seed. Reseed before every board comparison.
 * --scenario picking: the 4 orders of pick list PL-0912 get READY_TO_PICK parcels in one open pick batch (Ready 8).
 *
 * Idempotent: it first deletes its own rows (and every row that points at them, e.g. what a builder made by clicking),
 * then inserts, in one transaction.
 *
 *   npx tsx scripts/ov2/seed-outbound.mts --url postgresql://postgres@127.0.0.1:55450/nexus_ov2_test \
 *     --fixtures <abs FIXTURES.json> --enc-key-file <file> --out <file> [--workspace <id>] [--scenario base|picking]
 */
import { createCipheriv, randomBytes } from 'node:crypto'
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import pg from 'pg'
import { sheetFixtureDatabaseConfig } from '../ci/sheet-fixture-target.mjs'

const args = process.argv.slice(2)
const value = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const fail = (message: string): never => { console.error(`✗ ${message}`); process.exit(1) }

const database = sheetFixtureDatabaseConfig(value('--url') ?? '')
const fixturesPath = value('--fixtures') ?? fail('--fixtures <absolute path to FIXTURES.json> is required')
if (!isAbsolute(fixturesPath)) fail('--fixtures must be an absolute path')
const out = value('--out') ?? fail('--out <file> is required')
const encKeyFile = value('--enc-key-file') ?? fail('--enc-key-file <file> is required (the API key: openssl rand -base64 32)')
const workspace = value('--workspace') ?? 'nexus_legacy_workspace'
const scenario = value('--scenario') ?? 'base'
if (!['base', 'picking'].includes(scenario)) fail('--scenario must be base or picking')

const encKey = Buffer.from(readFileSync(encKeyFile, 'utf8').trim(), 'base64')
if (encKey.length !== 32) fail('--enc-key-file must hold 32 bytes in base64')
/** The API's credential envelope (apps/api/src/lib/crypto.ts encryptSecret): v1:<iv>.<tag>.<ciphertext>, base64url. */
function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encKey, iv)
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return `v1:${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${ct.toString('base64url')}`
}

/* ── fixtures ──────────────────────────────────────────────────────────────────────────────────── */

type Item = { sku: string; title: string; variant: string; qty: number; unitPrice: number; vatPct: number; vatStored: boolean; thumb: string; brand: string }
type Parcel = {
  id: string; n: number; status: string; carrier: string; service: string; rate: number | null; labelCost: number | null
  tracking: string | null; heldWhy?: string; upload: Record<string, string>; weight?: string; dims?: string; items?: string[]
  labelAt?: string; splitFrom?: number; uploadError?: string; shippedAt?: string; uploadCode?: string; uploadAttempts?: string
}
type FixtureOrder = {
  orderNo: string; channel: string; channelCode: 'AMAZON' | 'EBAY' | 'SHOPIFY' | 'ETSY'; market: string | null; fulfilment: string
  prime: boolean; business: boolean; buyer: { name: string; email: string; country: string; address: string[] }; orderedAt: string
  shipBy: { at: string; urgency: string }; status: string; list: string | null; items: Item[]; total: number; currency: string
  stock: { state: string; lines?: Array<{ sku: string; kind: string }> }; parcels: Parcel[]; hold?: { reason: string }
  snoozedUntil?: string; notes?: Array<{ who: string; when: string; body: string }>; fiscal?: string; deliverBy?: string
  mcf?: { fulfillmentOrderId: string; speed: string; status: string; fbaStock: string; carrier?: string; tracking?: string }
}
type FixtureProduct = {
  sku: string; brand: string; title: string; variant: string; unitPrice: number; thumb: string; bin: string; weightKg: number
  hs: string; origin: string; onHand: number; reserved: number; available: number
  fba?: Record<string, { onHand: number; reserved: number; available: number; inbound: number }>
}
const F = JSON.parse(readFileSync(fixturesPath, 'utf8')) as {
  products: FixtureProduct[]; orders: FixtureOrder[]
  pick: { pickList: { id: string; orders: string[] }; bins: Array<{ code: string; sku: string }> }
  fbaShipments: Array<{ id: string; name: string; destination: string; status: string; planStatus?: string; boxes: number; lines: Array<{ sku: string; fnsku: string; qty: number }>; shippedAt?: string }>
}
if (F.products?.length !== 49 || F.orders?.length !== 34) fail(`unexpected fixtures: ${F.products?.length} products, ${F.orders?.length} orders (expected 49, 34)`)

/* ── time: the fixture clock is Wed 9 Dec 2026 15:00 Europe/Rome = 14:00Z; CET is UTC+1 in December ─────────────── */

const FIXTURE_NOW = Date.UTC(2026, 11, 9, 14, 0)
const shiftMs = Date.now() - FIXTURE_NOW
/** "Tue 8 Dec 18:00" | "Today 10:12" (Rome, 2026) → the shifted Date; "" → null. */
function at(text: string | undefined | null): Date | null {
  if (!text) return null
  const today = /^Today (\d{1,2}):(\d{2})$/.exec(text)
  const dated = /^(?:\w{3} )?(\d{1,2}) Dec (\d{1,2}):(\d{2})$/.exec(text)
  const [day, hh, mm] = today ? [9, +today[1], +today[2]] : dated ? [+dated[1], +dated[2], +dated[3]] : fail(`unreadable fixture time "${text}"`)
  return new Date(Date.UTC(2026, 11, day, hh - 1, mm) + shiftMs)
}
/** "Fri 11 Dec" → that day 18:00 Rome. */
const day = (text: string | undefined) => text ? at(`${text} 18:00`) : null

/* ── ids and helpers ──────────────────────────────────────────────────────────────────────────── */

const counters = new Map<string, number>()
const id = (kind: string) => { const n = (counters.get(kind) ?? 0) + 1; counters.set(kind, n); return `ov2_${kind}_${n}` }
const MARKETPLACE_IDS: Record<string, string> = { IT: 'APJ6JRA9NG5V4', DE: 'A1PA6795UKMFR9', FR: 'A13V1IB3VIYZZH', ES: 'A1RKKUPIHCS9HS' }
const CARRIER_CODE: Record<string, string> = { 'Amazon Buy Shipping': 'AMAZON_BUY_SHIPPING', Sendcloud: 'SENDCLOUD', 'Manual carrier': 'MANUAL' }
const UPLOAD_STATUS: Record<string, string> = { confirmed: 'SUCCESS', failed: 'FAILED', stopped: 'DEAD_LETTER', pending: 'PENDING' }
const THUMB_COLOURS: Record<string, string> = { jacket: '#3b4252', gloves: '#b23a3a', helmet: '#e5e7eb', vest: '#f2c418', trousers: '#7b8088', boots: '#6b4a2f', bag: '#4f7a4a', keyring: '#6b7a3a' }
const grams = (text?: string) => { const m = /([\d.]+)\s*kg/.exec(text ?? ''); return m ? Math.round(+m[1] * 1000) : null }
const dims = (text?: string) => { const m = /([\d.]+)\s*×\s*([\d.]+)\s*×\s*([\d.]+)\s*cm/.exec(text ?? ''); return m ? [+m[1], +m[2], +m[3]] : [null, null, null] }
const cents = (eur: number | null | undefined) => eur == null ? null : Math.round(eur * 100)

/** A neutral product drawing (no network): a rounded square in the product's colour with its kind written on it. */
function photo(kind: string): string {
  const fill = THUMB_COLOURS[kind] ?? '#9ca3af'
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200"><rect width="200" height="200" fill="#f3f4f6"/><rect x="40" y="40" width="120" height="120" rx="18" fill="${fill}"/><text x="100" y="186" font-family="Inter, sans-serif" font-size="18" text-anchor="middle" fill="#374151">${kind}</text></svg>`
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
}
/** "Black · L" → {Color: "Black", Size: "L"}; "Green" → {Color: "Green"}. */
function variantAttributes(variant: string) {
  const [color, size] = variant.split('·').map((s) => s.trim())
  return size ? { Color: color, Size: size } : { Color: color }
}
/** The fixture's 4 address lines → the stored shape (shipToOf in apps/api/src/services/orders/ship-to.ts). */
function address(buyer: FixtureOrder['buyer']) {
  const [name, street, place] = buyer.address
  let postalCode: string | null = null, city: string | null = null, stateOrProvince: string | null = null
  const digits = /^(\d{3,5})\s+(.+?)(?:\s+([A-Z]{2}))?$/.exec(place)
  const ukFirst = /^([A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2})\s+(.+)$/.exec(place)
  const ukLast = /^(.+?)\s+([A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2})$/.exec(place)
  if (digits) [postalCode, city, stateOrProvince] = [digits[1], digits[2], digits[3] ?? null]
  else if (ukFirst) [postalCode, city] = [ukFirst[1], ukFirst[2]]
  else if (ukLast) [city, postalCode] = [ukLast[1], ukLast[2]]
  else fail(`unreadable fixture address "${place}"`)
  return { name, addressLine1: street, city, postalCode, stateOrProvince, countryCode: buyer.country, phone: null }
}

/* ── the database ─────────────────────────────────────────────────────────────────────────────── */

const client = new pg.Client(database)
await client.connect()
const q = (sql: string, params: unknown[] = []) => client.query(sql, params)
/** Prisma's @updatedAt columns are NOT NULL without a database default: fill each such timestamp with now. */
const stamped = new Map<string, string[]>()
const insert = async (table: string, given: Record<string, unknown>) => {
  if (!stamped.has(table)) {
    stamped.set(table, (await q(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1
      AND is_nullable = 'NO' AND column_default IS NULL AND data_type LIKE 'timestamp%'`, [table])).rows.map((r) => r.column_name as string))
  }
  const row = { ...given }
  for (const col of stamped.get(table)!) if (row[col] == null) row[col] = new Date()
  const cols = Object.keys(row)
  await q(`INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`,
    cols.map((c) => { const v = row[c]; return v !== null && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v) ? JSON.stringify(v) : v }))
}

/** Every foreign key in the public schema: who points at which table. */
const fks = (await q(`SELECT tc.table_name AS child, kcu.column_name AS col, ccu.table_name AS parent
  FROM information_schema.table_constraints tc
  JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
  JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
  WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'`)).rows as Array<{ child: string; col: string; parent: string }>
let purged = 0
/** Delete the rows of `table` matching `where`, after every row (in any table) that points at them, depth first. */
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

await q('BEGIN')
await q(`SELECT set_config('nexus.workspace_id', $1, true)`, [workspace])

// Refusals first: the business and its markets exist; no active connection holds credentials; no foreign default warehouse.
if (!(await q(`SELECT 1 FROM "Workspace" WHERE id = $1`, [workspace])).rowCount) fail(`business ${workspace} does not exist (run prepare-test-database first)`)
if (!(await q(`SELECT 1 FROM "Marketplace" WHERE "workspaceId" = $1`, [workspace])).rowCount) fail(`business ${workspace} has no markets (run prepare-test-database first)`)
const credentialed = (await q(`SELECT count(*)::int AS n FROM "ChannelConnection" WHERE "workspaceId" = $1 AND "isActive" AND id NOT LIKE 'ov2\\_%'
  AND (COALESCE("accessToken","refreshToken","ebayAccessToken","ebayRefreshToken","credentialsEnc") IS NOT NULL)`, [workspace])).rows[0].n
if (credentialed) fail(`REFUSED: ${credentialed} active channel connection(s) in ${workspace} hold credentials`)
if ((await q(`SELECT 1 FROM "Warehouse" WHERE "workspaceId" = $1 AND "isDefault" AND id NOT LIKE 'ov2\\_%'`, [workspace])).rowCount) {
  fail(`REFUSED: ${workspace} already has a default warehouse that is not the seed's`)
}
if ((await q(`SELECT 1 FROM "Carrier" WHERE "workspaceId" = $1 AND code = 'SENDCLOUD' AND id <> 'ov2_carrier_sendcloud'`, [workspace])).rowCount) {
  fail(`REFUSED: ${workspace} already has a Sendcloud carrier that is not the seed's`)
}

// Delete the seed's own rows (and whatever points at them), so a reseed starts clean.
const ws = [workspace]
await purge('Shipment', `"workspaceId" = $1 AND ("orderId" LIKE 'ov2\\_%' OR "warehouseId" LIKE 'ov2\\_%')`, ws)
await purge('PickBatch', `"workspaceId" = $1 AND "warehouseId" LIKE 'ov2\\_%'`, ws)
await purge('Order', `"workspaceId" = $1 AND id LIKE 'ov2\\_%'`, ws)
await purge('FbaInboundPlanV2', `"workspaceId" = $1 AND id LIKE 'ov2\\_%'`, ws)
await purge('StockLevel', `"workspaceId" = $1 AND ("locationId" LIKE 'ov2\\_%' OR "productId" LIKE 'ov2\\_%')`, ws)
await purge('StockBin', `"workspaceId" = $1 AND "locationId" LIKE 'ov2\\_%'`, ws)
await purge('Product', `"workspaceId" = $1 AND id LIKE 'ov2\\_%'`, ws)
await purge('StockLocation', `"workspaceId" = $1 AND id LIKE 'ov2\\_%'`, ws)
await purge('Warehouse', `"workspaceId" = $1 AND id LIKE 'ov2\\_%'`, ws)
await purge('ChannelConnection', `"workspaceId" = $1 AND id LIKE 'ov2\\_%'`, ws)
await purge('Carrier', `"workspaceId" = $1 AND id = 'ov2_carrier_sendcloud'`, ws)
counters.clear()

/* ── connections, warehouse, locations, carrier ───────────────────────────────────────────────── */

const connection: Record<string, string> = {}
for (const [i, ch] of (['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY'] as const).entries()) {
  connection[ch] = `ov2_conn_${ch.toLowerCase()}`
  await insert('ChannelConnection', { id: connection[ch], channelType: ch, displayName: `OV2 ${ch} (no credentials)`, isActive: true,
    isPrimary: true, sortOrder: i, marketplace: ch === 'AMAZON' ? 'IT' : null, accountLabel: `OV2 ${ch}`, updatedAt: new Date() })
}
const warehouseId = 'ov2_wh_it_main'
await insert('Warehouse', { id: warehouseId, code: 'IT-MAIN', name: 'IT-MAIN', addressLine1: 'Via dell\'Esempio 1', city: 'Milano',
  postalCode: '20121', country: 'IT', provinceCode: 'MI', pickupPhone: '+39 000 0000000', isDefault: true, isActive: true, kind: 'PRIMARY', updatedAt: new Date() })
const mainLocation = 'ov2_loc_it_main'
await insert('StockLocation', { id: mainLocation, type: 'WAREHOUSE', code: 'IT-MAIN', name: 'IT-MAIN', isActive: true, warehouseId,
  servesMarketplaces: ['IT', 'DE', 'FR', 'ES'], updatedAt: new Date() })
const fbaMarkets = [...new Set(F.products.flatMap((p) => Object.keys(p.fba ?? {})))].sort()
const fbaLocation: Record<string, string> = {}
for (const market of fbaMarkets) {
  fbaLocation[market] = `ov2_loc_fba_${market.toLowerCase()}`
  await insert('StockLocation', { id: fbaLocation[market], type: 'AMAZON_FBA', code: `OV2-FBA-${market}`, name: `Amazon FBA ${market}`,
    isActive: true, servesMarketplaces: [market], externalChannel: 'AMAZON', updatedAt: new Date() })
}
await insert('Carrier', { id: 'ov2_carrier_sendcloud', code: 'SENDCLOUD', name: 'Sendcloud', isActive: true, accountLabel: 'OV2 mock (no real account)',
  credentialsEncrypted: encryptSecret(JSON.stringify({ publicKey: 'ov2-mock-public', privateKey: 'ov2-mock-private' })), updatedAt: new Date() })

/* ── products, photos, stock, bins ────────────────────────────────────────────────────────────── */

const productId: Record<string, string> = {}
const levelId: Record<string, string> = {}
for (const p of F.products) {
  if (p.available !== p.onHand - p.reserved) fail(`${p.sku}: available ${p.available} ≠ on hand ${p.onHand} − reserved ${p.reserved}`)
  productId[p.sku] = id('product')
  await insert('Product', { id: productId[p.sku], sku: p.sku, name: p.title, brand: p.brand, basePrice: p.unitPrice, totalStock: p.onHand,
    weightValue: p.weightKg, weightUnit: 'kg', hsCode: p.hs || null, countryOfOrigin: p.origin || null, status: 'ACTIVE',
    variantAttributes: variantAttributes(p.variant), updatedAt: new Date() })
  await insert('ProductImage', { id: id('image'), productId: productId[p.sku], url: photo(p.thumb), alt: `${p.title} ${p.variant}`, type: 'MAIN',
    sortOrder: 0, isPrimary: true, mimeType: 'image/svg+xml', width: 200, height: 200, updatedAt: new Date() })
  levelId[p.sku] = id('level')
  await insert('StockLevel', { id: levelId[p.sku], locationId: mainLocation, productId: productId[p.sku], quantity: p.onHand, reserved: p.reserved, available: p.available })
  for (const [market, n] of Object.entries(p.fba ?? {})) {
    if (n.available !== n.onHand - n.reserved) fail(`${p.sku} FBA ${market}: available ≠ on hand − reserved`)
    await insert('StockLevel', { id: id('level'), locationId: fbaLocation[market], productId: productId[p.sku], quantity: n.onHand, reserved: n.reserved, available: n.available })
  }
}
for (const bin of F.pick.bins) {
  const binId = id('bin')
  await insert('StockBin', { id: binId, locationId: mainLocation, code: bin.code, name: bin.code, zone: bin.code.slice(0, 1), isActive: true, updatedAt: new Date() })
  const p = F.products.find((x) => x.sku === bin.sku) ?? fail(`bin ${bin.code}: unknown SKU ${bin.sku}`)
  await insert('StockBinQuantity', { id: id('binqty'), stockLevelId: levelId[bin.sku], binId, quantity: p.onHand })
}

/* ── orders ───────────────────────────────────────────────────────────────────────────────────── */

const orderId: Record<string, string> = {}
const itemId: Record<string, string> = {} // `${orderNo}|${sku}` → OrderItem id
const queueOrders: FixtureOrder[] = []
let shipments = 0, uploads = 0, mcf = 0, notes = 0
const unlinked = (o: FixtureOrder, sku: string) => (o.stock.lines ?? []).some((l) => l.sku === sku && l.kind === 'UNLINKED')

for (const o of F.orders) {
  const oid = orderId[o.orderNo] = id('order')
  const purchaseDate = at(o.orderedAt)
  const shipBy = at(o.shipBy.at)
  const parcelsLeft = o.parcels.filter((p) => ['SHIPPED', 'IN_TRANSIT', 'DELIVERED'].includes(p.status))
  const delivered = parcelsLeft.length > 0 && parcelsLeft.every((p) => p.status === 'DELIVERED')
  const shippedAt = parcelsLeft.length ? parcelsLeft.map((p) => at(p.shippedAt) ?? at('Today 12:00')!).sort((a, b) => +a - +b)[0] : null
  const mcfComplete = o.mcf?.status === 'COMPLETE'
  const status = o.status === 'shipped' ? (delivered ? 'DELIVERED' : 'SHIPPED') : mcfComplete ? 'SHIPPED' : 'PROCESSING'
  const [piva, sdi] = o.fiscal ? [/P\.IVA (\S+)/.exec(o.fiscal)?.[1] ?? null, /SDI (\S+)/.exec(o.fiscal)?.[1] ?? null] : [null, null]
  // Lead ruling B Q2 — what production stores: the eBay order writer (ebay-order-writer.ts) always writes 'EBAY-GLOBAL';
  // no stored eBay data holds the site, so the board's eBay market (IT/DE/UK) is not seeded. The screen shows "eBay".
  const orderMarket = o.channelCode === 'EBAY' ? 'EBAY-GLOBAL' : o.market
  await insert('Order', {
    id: oid, channel: o.channelCode, marketplace: orderMarket, channelOrderId: o.orderNo, channelConnectionId: connection[o.channelCode],
    status, totalPrice: o.total, currencyCode: o.currency, customerName: o.buyer.name, customerEmail: o.buyer.email,
    shippingAddress: address(o.buyer), purchaseDate, paidAt: purchaseDate, shipByDate: shipBy, shipBySource: shipBy ? 'CHANNEL' : null,
    latestDeliveryDate: day(o.deliverBy), isPrime: o.prime,
    fulfillmentMethod: o.channelCode === 'AMAZON' ? (o.fulfilment === 'FBA' ? 'AFN' : 'MFN') : null,
    amazonMetadata: o.channelCode === 'AMAZON' ? { IsBusinessOrder: o.business, IsPrime: o.prime } : null,
    partitaIva: piva, codiceDestinatario: sdi, fiscalKind: piva ? 'BUSINESS' : null,
    shipSnoozedUntil: at(o.snoozedUntil), shipSnoozedBy: o.snoozedUntil ? 'Sara M.' : null,
    shippedAt: status === 'PROCESSING' ? null : (shippedAt ?? (mcfComplete ? at('Sat 5 Dec 10:00') : null)),
    deliveredAt: delivered ? at(parcelsLeft[0].shippedAt) && new Date(at(parcelsLeft[0].shippedAt)!.getTime() + 24 * 3_600_000) : null,
    deliveredAtSource: delivered ? 'CARRIER' : null,
    createdAt: purchaseDate, updatedAt: new Date(),
  })
  for (const [i, it] of o.items.entries()) {
    const iid = itemId[`${o.orderNo}|${it.sku}`] = id('item')
    await insert('OrderItem', { id: iid, orderId: oid, productId: unlinked(o, it.sku) ? null : productId[it.sku] ?? fail(`unknown SKU ${it.sku}`),
      sku: it.sku, quantity: it.qty, price: it.unitPrice, externalLineItemId: `${o.orderNo}-${i + 1}`, itVatRatePct: it.vatStored ? it.vatPct : null,
      updatedAt: new Date() })
  }
  for (const note of o.notes ?? []) {
    notes++
    await insert('OrderNote', { id: id('note'), orderId: oid, body: note.body, authorEmail: `${note.who.split(' ')[0].toLowerCase()}@example.test`,
      createdAt: at(note.when), updatedAt: at(note.when) })
  }
  if (['ready', 'waiting', 'held', 'snoozed'].includes(o.status)) queueOrders.push(o)

  // Parcels: one Shipment per fixture parcel, with its items (a held parcel without a list carries every line).
  const shipmentOfN = new Map<number, string>()
  for (const p of [...o.parcels].sort((a, b) => a.n - b.n)) {
    const sid = id('shipment'); shipments++
    shipmentOfN.set(p.n, sid)
    const [l, w, h] = dims(p.dims)
    const left = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED'].includes(p.status)
    const leftAt = left ? at(p.shippedAt) ?? at('Today 12:00') : null
    const carrierCode = CARRIER_CODE[p.carrier] ?? fail(`unknown carrier ${p.carrier}`)
    const upload = Object.entries(p.upload).find(([k]) => k !== 'state')
    const uploadStatus = upload ? UPLOAD_STATUS[upload[1]] : undefined
    await insert('Shipment', {
      id: sid, orderId: oid, warehouseId, carrierCode, status: p.status,
      serviceName: carrierCode === 'MANUAL' ? null : p.service, trackingNumber: p.tracking,
      trackingCarrier: p.tracking ? (carrierCode === 'AMAZON_BUY_SHIPPING' ? p.service.split(' ')[0] : 'BRT') : null,
      weightGrams: grams(p.weight), lengthCm: l, widthCm: w, heightCm: h,
      costCents: cents(p.labelCost ?? p.rate), currencyCode: 'EUR',
      costSource: p.labelCost != null || p.rate != null ? (carrierCode === 'AMAZON_BUY_SHIPPING' ? 'BUY_SHIPPING_QUOTE' : 'SENDCLOUD_ESTIMATE') : null,
      packedAt: ['PACKED', 'LABEL_PRINTED'].includes(p.status) || left ? (at(p.labelAt) ?? purchaseDate) : null,
      labelPrintedAt: p.status === 'LABEL_PRINTED' || (left && p.tracking) ? (at(p.labelAt) ?? leftAt) : null,
      // A printed label the board shows live (Print label, Void label): a fake local label file (loopback only, never an
      // outside host) and a fake carrier shipment id, so the void path has what it needs.
      ...(p.status === 'LABEL_PRINTED' ? {
        labelUrl: `http://localhost/ov2-labels/${sid}.pdf`,
        carrierShipmentId: carrierCode === 'SENDCLOUD' ? `9${sid.replace(/\D/g, '').padStart(8, '0')}` : `ov2-fake-${carrierCode.toLowerCase()}-${sid}`,
      } : {}),
      shippedAt: leftAt, deliveredAt: p.status === 'DELIVERED' && leftAt ? new Date(leftAt.getTime() + 24 * 3_600_000) : null,
      heldAt: p.status === 'ON_HOLD' ? purchaseDate : null, heldReason: p.status === 'ON_HOLD' ? (p.heldWhy ?? o.hold?.reason ?? null) : null,
      splitFromShipmentId: p.splitFrom ? shipmentOfN.get(p.splitFrom) ?? null : null,
      trackingPushedAt: uploadStatus === 'SUCCESS' && leftAt ? new Date(leftAt.getTime() + 10 * 60_000) : null,
      trackingPushError: uploadStatus === 'FAILED' || uploadStatus === 'DEAD_LETTER' ? p.uploadError ?? null : null,
      createdAt: purchaseDate, updatedAt: new Date(),
    })
    const skus = p.items ?? o.items.map((it) => it.sku)
    for (const sku of skus) {
      const it = o.items.find((x) => x.sku === sku) ?? fail(`${o.orderNo} parcel ${p.n}: SKU ${sku} is not on the order`)
      await insert('ShipmentItem', { id: id('shipitem'), shipmentId: sid, orderItemId: itemId[`${o.orderNo}|${sku}`],
        productId: unlinked(o, sku) ? null : productId[sku], sku, quantity: it.qty })
    }
    if (uploadStatus) {
      uploads++
      const [tries, max] = (p.uploadAttempts ?? (uploadStatus === 'FAILED' ? '3 of 8' : uploadStatus === 'SUCCESS' ? '1 of 8' : '0 of 8')).split(' of ').map(Number)
      await insert('TrackingMessageLog', {
        id: id('upload'), shipmentId: sid, channel: o.channelCode, marketplace: orderMarket, status: uploadStatus,
        attemptCount: uploadStatus === 'FAILED' && !p.uploadAttempts ? 3 : tries, maxAttempts: max,
        nextAttemptAt: uploadStatus === 'FAILED' ? new Date(Date.now() + 30 * 60_000) : uploadStatus === 'PENDING' ? new Date(Date.now() + 5 * 60_000) : null,
        lastAttemptedAt: uploadStatus === 'PENDING' ? null : leftAt && new Date(leftAt.getTime() + 10 * 60_000),
        lastError: p.uploadError ?? null, lastErrorCode: p.uploadCode ?? (uploadStatus === 'FAILED' ? 'CHANNEL_REFUSED' : null),
        requestPayload: { trackingNumber: p.tracking, carrier: p.carrier, service: p.service },
        responsePayload: uploadStatus === 'SUCCESS' ? { ok: true } : null,
        createdAt: leftAt, updatedAt: new Date(),
      })
    }
  }

  if (o.mcf) {
    mcf++
    const market = /Amazon (\w{2}) FBA/.exec(o.mcf.fbaStock)?.[1] ?? 'DE'
    await insert('MCFShipment', { id: id('mcf'), orderId: oid, amazonFulfillmentOrderId: o.mcf.fulfillmentOrderId,
      sellerFulfillmentOrderId: o.mcf.fulfillmentOrderId, status: o.mcf.status, marketplaceId: MARKETPLACE_IDS[market],
      displayableOrderId: o.orderNo, shippingSpeedCategory: o.mcf.speed, requestedAt: purchaseDate,
      shippedAt: mcfComplete ? at('Sat 5 Dec 10:00') : null, trackingNumber: o.mcf.tracking ?? null, carrier: o.mcf.carrier ?? null,
      updatedAt: new Date() })
  }
}

/* ── holds: the reserved units are this queue's HARD holds, in ship-by order (ship-readiness.ts) ─────────────── */

const reservedLeft = new Map(F.products.map((p) => [p.sku, p.reserved]))
const byShipBy = (a: FixtureOrder, b: FixtureOrder) =>
  (at(a.shipBy.at)?.getTime() ?? Infinity) - (at(b.shipBy.at)?.getTime() ?? Infinity) || at(a.orderedAt)!.getTime() - at(b.orderedAt)!.getTime()
let holds = 0
const far = new Date(Date.now() + 30 * 86_400_000)
for (const group of ['ready', 'held', 'snoozed']) {
  for (const o of queueOrders.filter((x) => x.status === group).sort(byShipBy)) {
    for (const it of o.items) {
      const units = Math.min(it.qty, reservedLeft.get(it.sku) ?? 0)
      if (units <= 0 || unlinked(o, it.sku)) continue
      reservedLeft.set(it.sku, (reservedLeft.get(it.sku) ?? 0) - units)
      holds++
      await insert('StockReservation', { id: id('hold'), stockLevelId: levelId[it.sku], quantity: units, orderId: orderId[o.orderNo],
        reason: 'OPEN_ORDER', kind: 'HARD', expiresAt: far })
    }
  }
}
for (const [sku, units] of reservedLeft) {
  if (units <= 0) continue
  holds++
  await insert('StockReservation', { id: id('hold'), stockLevelId: levelId[sku], quantity: units, reason: 'MANUAL_HOLD', kind: 'HARD', expiresAt: far })
}

/* ── Send-to-FBA plans (FBA shipments page) ───────────────────────────────────────────────────── */

for (const s of F.fbaShipments) {
  const pid = id('fbaplan')
  const market = /Amazon (\w{2})/.exec(s.destination)?.[1] ?? 'DE'
  const status = s.status === 'SHIPPED' ? 'SHIPPED' : (s.planStatus ?? 'READY_TO_SHIP')
  await insert('FbaInboundPlanV2', { id: pid, planId: `ov2-plan-${s.id}`, name: s.name, status, currentStep: 'TRACKING', source: 'matrix',
    shipmentIds: [s.id], marketplaceId: MARKETPLACE_IDS[market], sourceLocationId: mainLocation, channelConnectionId: connection.AMAZON,
    readyToShipOn: at('Today 09:00'), confirmedAt: at('Today 09:00'), confirmedBy: 'Sara M.',
    createdAt: at(s.shippedAt) ?? at('Today 08:00'), updatedAt: new Date() })
  for (const line of s.lines) {
    await insert('FbaInboundPlanLine', { id: id('fbaline'), planRowId: pid, productId: productId[line.sku] ?? fail(`FBA plan: unknown SKU ${line.sku}`),
      msku: line.sku, quantity: line.qty, shippedQuantity: status === 'SHIPPED' ? line.qty : 0, updatedAt: new Date() })
  }
}

/* ── scenario "picking": PL-0912's 4 orders get READY_TO_PICK parcels in one open pick batch ────────────────── */

let pickBatch: string | null = null
if (scenario === 'picking') {
  pickBatch = 'ov2_pickbatch_1'
  await insert('PickBatch', { id: pickBatch, code: F.pick.pickList.id, warehouseId, status: 'OPEN', notes: 'Morning wave', createdAt: at('Today 09:30'), updatedAt: new Date() })
  for (const orderNo of F.pick.pickList.orders) {
    const o = F.orders.find((x) => x.orderNo === orderNo) ?? fail(`pick list: unknown order ${orderNo}`)
    const sid = id('shipment'); shipments++
    await insert('Shipment', { id: sid, orderId: orderId[orderNo], warehouseId, carrierCode: o.channelCode === 'AMAZON' ? 'AMAZON_BUY_SHIPPING' : 'SENDCLOUD',
      status: 'READY_TO_PICK', pickBatchId: pickBatch, currencyCode: 'EUR', createdAt: at('Today 09:30'), updatedAt: new Date() })
    for (const it of o.items) {
      await insert('ShipmentItem', { id: id('shipitem'), shipmentId: sid, orderItemId: itemId[`${orderNo}|${it.sku}`], productId: productId[it.sku], sku: it.sku, quantity: it.qty })
    }
  }
}

await q('COMMIT')
const count = async (sql: string) => (await q(sql, [workspace])).rows[0].n as number
const counts = {
  orders: await count(`SELECT count(*)::int AS n FROM "Order" WHERE "workspaceId" = $1 AND id LIKE 'ov2\\_%'`),
  products: await count(`SELECT count(*)::int AS n FROM "Product" WHERE "workspaceId" = $1 AND id LIKE 'ov2\\_%'`),
  connectionsWithCredentials: await count(`SELECT count(*)::int AS n FROM "ChannelConnection" WHERE "workspaceId" = $1
    AND COALESCE("accessToken","refreshToken","ebayAccessToken","ebayRefreshToken","credentialsEnc") IS NOT NULL`),
  shipments, trackingUploads: uploads, mcf, notes, holds, fbaPlans: F.fbaShipments.length, bins: F.pick.bins.length, pickBatch: pickBatch ? 1 : 0,
  purgedRows: purged,
}
await client.end()
writeFileSync(out, JSON.stringify({ workspace, shiftMs, scenario, counts }, null, 2))
chmodSync(out, 0o600)
console.log(`✓ ov2 seed (${scenario}) in ${workspace}: ${JSON.stringify(counts)}`)
