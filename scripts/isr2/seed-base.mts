#!/usr/bin/env -S npx tsx
/**
 * ISR v2 (local build only) — the BASE seed every ISR page seed stands on. Ids `isr2_b_`. Made-up data only.
 *
 * WHAT (P3 §3): the ONE product catalogue of the fulfillment canvases (canvas/outbound/FIXTURES.json products[], R-12) plus
 * the 2 SKUs only Replenishment draws, each with a photo (inline SVG, no network); a parent product per family (Color · Size);
 * 4 channel connections WITHOUT credentials; warehouses IT-MAIN (default) · IT-RICCIONE · IT-OVF and the receive-only
 * IT-RCV-E2E (Inbound specs receive there, so Stock numbers never move), each with its stock location; IT-MAIN's bins
 * (every catalogue product's bin); one Amazon FBA location per market with the catalogue's FBA levels (read only);
 * every supplier any ISR board names.
 * NOT here: own-warehouse stock levels, reservations, movements (seed-stock), POs and shipments (seed-inbound),
 * supplier products, forecasts, events (seed-replenishment).
 *
 *   npx tsx scripts/isr2/seed-base.mts --url postgresql://postgres@127.0.0.1:55460/nexus_isr2_test --enc-key-file <f> --out <isr2-seed.json>
 */
import { CATALOGUE, begin, fail, finish, ids, insert, photo, purge, purgePrefix, q, readJson, WORKSPACE } from './lib.mts'

type CatalogueProduct = {
  sku: string; brand: string; title: string; variant: string; unitPrice: number; thumb: string; bin: string; weightKg: number
  hs: string; origin: string; fba?: Record<string, { onHand: number; reserved: number; available: number; inbound: number }>
}
const F = readJson<{ products: CatalogueProduct[] }>(CATALOGUE)
if (F.products?.length !== 49) fail(`unexpected catalogue: ${F.products?.length} products (expected 49)`)
const inboundCost = readJson<{ products: Record<string, { unitCostCents?: number }> }>(
  CATALOGUE.replace('/outbound/', '/inbound/')).products
// Only Replenishment draws these two (re-b): same shape as the catalogue.
const EXTRA: CatalogueProduct[] = [
  { sku: 'GALE-PNT-BLK-32', brand: 'GALE', title: 'GALE Touring Trousers', variant: 'Black · 32', unitPrice: 139, thumb: 'trousers', bin: 'A-06-1', weightKg: 1.2, hs: '6203.43', origin: 'CN' },
  { sku: 'MOSS-KEY-BLK', brand: 'MOSS', title: 'MOSS Keyring', variant: 'Black', unitPrice: 6.9, thumb: 'keyring', bin: 'F-01-2', weightKg: 0.03, hs: '7326.20', origin: 'IT' },
]
const PRODUCTS = [...F.products, ...EXTRA]

/** Every supplier an ISR board names: Inbound (canvas/inbound D, P, M) and Replenishment (re-a SUP, re-b rb1 SUP). */
const SUPPLIERS = [
  { key: 'D', name: 'Dongguan Riders Gear Co.', country: 'CN', currency: 'USD', lead: 35, email: 'sales@dongguanriders.example', phone: '+86 769 2200 1188', terms: 'T/T 30% deposit' },
  { key: 'P', name: 'Pakistan Leatherworks', country: 'PK', currency: 'USD', lead: 40, email: 'export@pkleather.example', phone: '+92 52 355 1200', terms: 'T/T 50% deposit' },
  { key: 'M', name: 'Moto Textil S.r.l.', country: 'IT', currency: 'EUR', lead: 14, email: 'ordini@mototextil.example', phone: '+39 0331 55 10 20', terms: '30gg DF' },
  { key: 'SRW', name: 'Shenzhen Ridewear Co.', country: 'CN', currency: 'USD', lead: 45, email: 'sales@ridewear.example', phone: '+86 755 2661 0390', terms: 'T/T 30% deposit' },
  { key: 'CBL', name: 'Carbonline Srl', country: 'IT', currency: 'EUR', lead: 21, email: 'ordini@carbonline.example', phone: '+39 035 410 220', terms: '60gg DF FM' },
  { key: 'MOS', name: 'MOSS Outdoor GmbH', country: 'DE', currency: 'EUR', lead: 18, email: 'orders@mossoutdoor.example', phone: '+49 89 2101 330', terms: 'Net 30' },
  { key: 'GMG', name: 'Guangzhou MotoGear Ltd.', country: 'CN', currency: 'USD', lead: 50, email: 'export@motogear.example', phone: '+86 20 8350 1122', terms: 'T/T 30% deposit' },
  { key: 'CAS', name: 'Casco Lab Srl', country: 'IT', currency: 'EUR', lead: 21, email: 'ordini@cascolab.example', phone: '+39 035 412 880', terms: '30gg DF' },
  { key: 'MOT', name: 'Moto Tessile Srl', country: 'IT', currency: 'EUR', lead: 14, email: 'vendite@mototessile.example', phone: '+39 0331 77 42 10', terms: '30gg DF' },
  { key: 'POR', name: 'Porto Textile Lda', country: 'PT', currency: 'EUR', lead: 28, email: null, phone: null, terms: 'Net 30' },   // rb5: no phone or e-mail on file
  { key: 'BRE', name: 'Brescia Leather srl', country: 'IT', currency: 'EUR', lead: 10, email: 'info@brescialeather.example', phone: '+39 030 221 905', terms: '30gg DF' },
]

const WAREHOUSES = [
  { code: 'IT-MAIN', name: 'Main warehouse', city: 'Milano', postal: '20121', province: 'MI', isDefault: true, kind: 'PRIMARY', serves: ['IT', 'DE', 'FR', 'ES'] },
  { code: 'IT-RICCIONE', name: 'Riccione store', city: 'Riccione', postal: '47838', province: 'RN', isDefault: false, kind: 'STORE', serves: ['IT'] },
  { code: 'IT-OVF', name: 'Overflow store', city: 'Milano', postal: '20142', province: 'MI', isDefault: false, kind: 'OVERFLOW', serves: [] },
  // Receive-only, for the Inbound e2e specs: they receive here, so no Stock board number moves (P3 §3).
  { code: 'IT-RCV-E2E', name: 'E2E receiving (tests only)', city: 'Milano', postal: '20121', province: 'MI', isDefault: false, kind: 'RECEIVING', serves: [] },
]

await begin()
const credentialed = (await q(`SELECT count(*)::int AS n FROM "ChannelConnection" WHERE "workspaceId" = $1 AND "isActive" AND id NOT LIKE 'isr2\\_%'
  AND (COALESCE("accessToken","refreshToken","ebayAccessToken","ebayRefreshToken","credentialsEnc") IS NOT NULL)`, [WORKSPACE])).rows[0].n
if (credentialed) fail(`REFUSED: ${credentialed} active channel connection(s) in ${WORKSPACE} hold credentials`)
if ((await q(`SELECT 1 FROM "Warehouse" WHERE "workspaceId" = $1 AND "isDefault" AND id NOT LIKE 'isr2\\_%'`, [WORKSPACE])).rowCount) {
  fail(`REFUSED: ${WORKSPACE} already has a default warehouse that is not the seed's`)
}

// A base reseed starts clean: every isr2 row of the business (the page seeds run again right after, stack.sh seed_all).
for (const t of ['PurchaseOrder', 'InboundShipment', 'StockLevel', 'Product', 'StockBin', 'StockLocation', 'Warehouse', 'Supplier', 'ChannelConnection']) {
  await purgePrefix(t, 'isr2_')
}
const id = ids('b')

/* ── channel connections (no credentials) ─────────────────────────────────────────────────────── */
for (const [i, ch] of (['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY'] as const).entries()) {
  await insert('ChannelConnection', { id: id.of('conn', ch), channelType: ch, displayName: `ISR2 ${ch} (no credentials)`, isActive: true,
    isPrimary: true, sortOrder: i, marketplace: ch === 'AMAZON' ? 'IT' : null, accountLabel: `ISR2 ${ch}`, updatedAt: new Date() })
}

/* ── warehouses, locations, bins ──────────────────────────────────────────────────────────────── */
for (const w of WAREHOUSES) {
  const wid = id.of('wh', w.code)
  await insert('Warehouse', { id: wid, code: w.code, name: w.name, addressLine1: 'Via dell\'Esempio 1', city: w.city, postalCode: w.postal,
    country: 'IT', provinceCode: w.province, isDefault: w.isDefault, isActive: true, kind: w.kind, updatedAt: new Date() })
  await insert('StockLocation', { id: id.of('loc', w.code), type: 'WAREHOUSE', code: w.code, name: w.name, isActive: true, warehouseId: wid,
    servesMarketplaces: w.serves, updatedAt: new Date() })
}
// Every catalogue product's bin + the receive bins the Inbound boards draw (I13 / I20 / I29: A-02-1…4, C-03-1).
const bins = [...new Set([...PRODUCTS.map((p) => p.bin), 'A-02-1', 'A-02-2', 'A-02-3', 'A-02-4', 'B-01-4', 'C-03-1'].filter(Boolean))].sort()
for (const code of bins) {
  await insert('StockBin', { id: id.of('bin', code), locationId: id.of('loc', 'IT-MAIN'), code, name: code, zone: code.slice(0, 1), isActive: true, updatedAt: new Date() })
}
// IT-OVF's one bin (I29 OVF-B-01).
await insert('StockBin', { id: id.of('bin', 'OVF-B-01'), locationId: id.of('loc', 'IT-OVF'), code: 'OVF-B-01', name: 'OVF-B-01', zone: 'B', isActive: true, updatedAt: new Date() })
const fbaMarkets = [...new Set(PRODUCTS.flatMap((p) => Object.keys(p.fba ?? {})))].sort()
for (const m of fbaMarkets) {
  await insert('StockLocation', { id: id.of('loc', `fba_${m}`), type: 'AMAZON_FBA', code: `AMAZON-${m}-FBA`, name: `Amazon FBA ${m}`, isActive: true,
    servesMarketplaces: [m], externalChannel: 'AMAZON', updatedAt: new Date() })
}

/* ── products: a parent per family, the children, photos, FBA levels (read only) ──────────────── */
const families = new Map<string, CatalogueProduct[]>()
for (const p of PRODUCTS) {
  if (!p.variant.includes('·')) continue
  const key = p.sku.replace(/-[^-]+$/, '')
  families.set(key, [...(families.get(key) ?? []), p])
}
for (const [key, kids] of families) {
  const first = kids[0]
  await insert('Product', { id: id.of('parent', key), sku: key, name: first.title, brand: first.brand, basePrice: first.unitPrice, status: 'ACTIVE',
    isParent: true, variationTheme: 'Color-Size', variationAxes: ['Color', 'Size'], productType: first.thumb, updatedAt: new Date() })
  await insert('ProductImage', { id: id.next('image'), productId: id.of('parent', key), url: photo(first.thumb), alt: first.title, type: 'MAIN',
    sortOrder: 0, isPrimary: true, mimeType: 'image/svg+xml', width: 200, height: 200, updatedAt: new Date() })
}
let fbaLevels = 0
for (const p of PRODUCTS) {
  const [color, size] = p.variant.split('·').map((s) => s.trim())
  const family = size ? p.sku.replace(/-[^-]+$/, '') : null
  const costCents = inboundCost[p.sku]?.unitCostCents ?? Math.round(p.unitPrice * 40)
  const pid = id.of('product', p.sku)
  await insert('Product', { id: pid, sku: p.sku, name: p.title, brand: p.brand, basePrice: p.unitPrice, totalStock: 0, status: 'ACTIVE',
    weightValue: p.weightKg, weightUnit: 'kg', hsCode: p.hs || null, countryOfOrigin: p.origin || null, productType: p.thumb,
    costPrice: costCents / 100, weightedAvgCostCents: costCents,
    variantAttributes: size ? { Color: color, Size: size } : { Color: color },
    parentId: family ? id.of('parent', family) : null, updatedAt: new Date() })
  await insert('ProductImage', { id: id.next('image'), productId: pid, url: photo(p.thumb), alt: `${p.title} ${p.variant}`, type: 'MAIN',
    sortOrder: 0, isPrimary: true, mimeType: 'image/svg+xml', width: 200, height: 200, updatedAt: new Date() })
  for (const [m, n] of Object.entries(p.fba ?? {})) {
    if (n.available !== n.onHand - n.reserved) fail(`${p.sku} FBA ${m}: available ≠ on hand − reserved`)
    fbaLevels++
    await insert('StockLevel', { id: id.next('fbalevel'), locationId: id.of('loc', `fba_${m}`), productId: pid, quantity: n.onHand, reserved: n.reserved, available: n.available })
  }
}

/* ── suppliers ────────────────────────────────────────────────────────────────────────────────── */
for (const s of SUPPLIERS) {
  await insert('Supplier', { id: id.of('sup', s.key), name: s.name, country: s.country, defaultCurrency: s.currency, leadTimeDays: s.lead,
    email: s.email, phone: s.phone, paymentTerms: s.terms, contactName: s.email ? 'Sales desk' : null, isActive: true, updatedAt: new Date() })
}

await finish('base', {
  products: PRODUCTS.length, parents: families.size, warehouses: WAREHOUSES.length, bins: bins.length, fbaMarkets: fbaMarkets.length,
  fbaLevels, suppliers: SUPPLIERS.length, connections: 4,
}, { workspace: WORKSPACE, supplierIds: Object.fromEntries(SUPPLIERS.map((s) => [s.key, id.of('sup', s.key)])) })
