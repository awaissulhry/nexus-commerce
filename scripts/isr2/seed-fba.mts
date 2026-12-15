#!/usr/bin/env -S npx tsx
/**
 * ISR v2 (local build only) — the FBA v3 seed (lane F): made-up FBA rows for the Outbound › FBA screens, the Supply
 * alerts and their e2e. Ids `isr2_fba_`. Runs AFTER seed-base (products, warehouses, the Amazon connection, FBA levels)
 * and seed-replenishment (BrandSettings, PO-2662). Spec: docs/fulfillment-redesign/fba-v3/plan-notes/P2-web-process.md §3.
 *
 * WHAT
 * - FbaMarketSetting IT · DE · ES · FR (FB-10): IT + DE + FR terms ticked, ES not; pallets confirmed nowhere; ES 2D box content;
 *   capacity typed (ES 41 d ago = stale).
 * - The business limits (FB-11, BrandSettings.fbaAutoLimits + run time 02:00) and the business level (AutomationSwitch
 *   'fba-send' = PROPOSE). 15 rules IT/DE/ES at every level (OFF · Watch · Propose · Auto), business/brand/SKU scope.
 * - 30 nights of runs (one SKIPPED night, one FAILED run), a proposal + FbaSendDecision per card per night, the verdicts
 *   worked out by the real pure maths (@nexus/shared fba-send-qty, fba-limits, fba-exceptions, fba-cap-reason).
 * - Last night: SKU snapshots, one OBSERVED card, the capped card (GALE-JKT-BLK-M waits for own stock, refill PO-2662 =
 *   the FC story) and one PENDING card per exception: EUR_PER_SEND, AMAZON_FEE_NONZERO, PREP_OWNER, MANUAL_BOX_COUNT,
 *   PALLET, HAZMAT, NO_FNSKU, CAPACITY, TERMS_NOT_ACCEPTED, DATA_STALE, OWN_FLOOR, WEIGHT_UNVERIFIED, QUOTE_EXPIRED,
 *   NOT_WORKING_DAY (the seed refuses to finish if a card's primary exception is not the one meant).
 * - Plans in every send step: draft (quantities), draft (cartons), pack & weigh (FbaPackedBox + photo/scale proof),
 *   placement, your pick, three booked plans whose void window is open / near its end / passed (voidableUntil on the
 *   picked quote, from the WALL clock at seeding), labels printed (FB-16 LABEL_PDF proof), shipped (tracking from Amazon),
 *   receiving with a difference, closed, failed, cancelled. FBAShipment rows only for plans past placement. No FBA
 *   quantity, no StockReservation (holds are Stock's), no Amazon call: the runner only runs when a person dispatches.
 * - The three cases of FW-37: a draft to FR whose capacity is known (FR has only STANDARD typed and every unit there has a size,
 *   so F50's bars show); a plan Auto stopped (both placement options have a fee, its FbaSendDecision from the real
 *   checkFbaLimits); a pack & weigh plan with boxes nobody opened yet. And for FW-32: a plan Auto is booking (CONFIRMING,
 *   confirmedBy 'auto:<its PASS decision>', nothing confirmed at Amazon yet).
 * - Case packs (F50/F51): an FBA case-pack template for the SKUs of the two drafts and the pack & weigh plan (weights not
 *   verified by a scale), and 2 sealed cases of 6 at IT-MAIN for AIREON-VEST-YEL-L (the one SKU there with units on hand).
 * - Supply alerts (FB-6/7): settings (quiet hours, digest, webhook), a loopback webhook (nothing listens), deliveries:
 *   SENT in-app/e-mail/webhook, a FAILED webhook, WAITING (quiet hours), SKIPPED (snoozed), a digest; 3 snoozes
 *   (until, level change, mute). Never BOUNCED (no source).
 * - Business B (`smoke_business_b`, the brand wall): its own location, rule, run, PENDING card + decision, plans, market
 *   setting, alert setting and delivery. Its rows are counted apart (extra.businessB), never in `rows`.
 * Rows other seeds own are never changed (stock levels, POs, reservations), but for one: the unit size (dimLength/Width/Height/
 * Unit) of the four SKUs in UNIT_SIZES, which seed-base leaves empty. Unique keys this seed owns by KEY,
 * not by prefix (a UI save makes them too): FbaMarketSetting IT/DE/ES/FR, SupplyAlertSetting, AutomationSwitch 'fba-send',
 * FbaAutomationRule by the seed's names — those rows are replaced in both businesses.
 * BrandSettings: only fbaAutoLimits / fbaAutoRunAt / fbaAutoKill of the row seed-replenishment made.
 *
 *   npx tsx scripts/isr2/seed-fba.mts --url postgresql://postgres@127.0.0.1:55460/nexus_isr2_test --enc-key-file <f> --out <isr2-seed.json>
 */
import { FBA_EXCEPTION_CODES, FBA_LIMIT_EXCEPTION_CODES, fbaExceptionsFor, primaryException, type FbaException, type FbaExceptionFacts } from '@nexus/shared/fba-exceptions'
import { FBA_AUTO_LIMIT_DEFAULTS, checkFbaLimits, effectiveFbaLimits, fbaLimitsOf, type FbaAutoLimits, type FbaLimitSend } from '@nexus/shared/fba-limits'
import { FBA_SEND_DEFAULTS, fbaSendQty, type FbaSendQtyInput } from '@nexus/shared/fba-send-qty'
import { fbaCapReason, type FbaLineCap } from '@nexus/shared/fba-cap-reason'
import { MIXED_BOX_DEFAULT } from '@nexus/shared/fba-send'
import { begin, daysAgo, fail, finish, ids, insert, inserted, photo, purge, purgePrefix, q, rome, WORKSPACE } from './lib.mts'

const id = ids('fba')
const PREFIX = 'isr2_fba_'
const B = 'smoke_business_b'
const MARKET_ID: Record<string, string> = { IT: 'APJ6JRA9NG5V4', DE: 'A1PA6795UKMFR9', ES: 'A1RKKUPIHCS9HS', FR: 'A13V1IB3VIYZZH' }
const CONN = 'isr2_b_conn_amazon'
const LOC = { main: 'isr2_b_loc_it_main', ric: 'isr2_b_loc_it_riccione' } as const
const CODE: Record<string, string> = { [LOC.main]: 'IT-MAIN', [LOC.ric]: 'IT-RICCIONE' }
const DAY_MS = 86_400_000
const iso = (d: Date) => d.toISOString()
const romeDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
const dayDate = (d: Date) => new Date(`${romeDay(d)}T00:00:00Z`)
const round2 = (n: number) => Math.round(n * 100) / 100
const BOARD_NOW = daysAgo(0)
/** The void windows run on the wall clock (the countdowns in the browser do), not on the board clock. */
const WALL_NOW = Date.now()

/* ── guards, then purge (own prefix in both businesses; the unique keys this seed owns) ──────────────── */
await begin()
const product = new Map((await q(`SELECT id, sku FROM "Product" WHERE "workspaceId" = $1 AND id LIKE 'isr2\\_b\\_product\\_%'`, [WORKSPACE])).rows.map((r) => [r.sku as string, r.id as string]))
if (product.size < 51) fail(`base seed missing: ${product.size} products (run stack.sh reseed base)`)
const pid = (sku: string) => product.get(sku) ?? fail(`unknown SKU ${sku}`)
for (const l of [LOC.main, LOC.ric, CONN]) {
  if (!(await q(`SELECT 1 FROM "${l === CONN ? 'ChannelConnection' : 'StockLocation'}" WHERE id = $1 AND "workspaceId" = $2`, [l, WORKSPACE])).rowCount) fail(`base row ${l} missing`)
}
const po2662: string = (await q(`SELECT id FROM "PurchaseOrder" WHERE "workspaceId" = $1 AND "poNumber" = 'PO-2662' AND "deletedAt" IS NULL LIMIT 1`, [WORKSPACE])).rows[0]?.id
  ?? fail('PO-2662 missing (run stack.sh reseed replenishment first)')
const brandRow: string = (await q(`SELECT id FROM "BrandSettings" WHERE "workspaceId" = $1 LIMIT 1`, [WORKSPACE])).rows[0]?.id
  ?? fail('BrandSettings missing (run stack.sh reseed replenishment first)')
const ownerRow = (await q(`SELECT u.id, u.email FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
  WHERE m."workspaceId" = $1 AND u.email LIKE 'smoke-owner-%' LIMIT 1`, [WORKSPACE])).rows[0]
if (!ownerRow) fail('no smoke owner in the business (run stack.sh db)')
const OWNER = { id: ownerRow.id as string, email: ownerRow.email as string }
const bOk = (await q(`SELECT 1 FROM "Workspace" WHERE id = $1`, [B])).rowCount
if (!bOk) fail(`business ${B} missing (run stack.sh db)`)
const bProducts = (await q(`SELECT id, sku FROM "Product" WHERE "workspaceId" = $1 ORDER BY sku`, [B])).rows as Array<{ id: string; sku: string }>
if (bProducts.length < 1) fail(`business ${B} has no product (run stack.sh db)`)
const bOwner = (await q(`SELECT u.id, u.email FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId" WHERE m."workspaceId" = $1 LIMIT 1`, [B])).rows[0] as { id: string; email: string } | undefined

const TABLES = ['FbaPackedBox', 'FbaProofFile', 'FbaSendDecision', 'FbaAutomationSkuSnapshot', 'FbaAutomationProposal', 'FbaAutomationRun',
  'FbaAutomationRule', 'FBAShipment', 'FbaInboundPlanV2', 'FbaMarketSetting', 'SupplyAlertDelivery', 'SupplyAlertSnooze', 'SupplyAlertSetting',
  'NotificationWebhook', 'Notification', 'AutomationSwitch', 'StockLocation']
for (const t of TABLES) {
  await purgePrefix(t, PREFIX)
  await purge(t, `"workspaceId" = $1 AND id LIKE $2`, [B, 'isr2\\_fba\\_%'])
}
for (const ws of [WORKSPACE, B]) {
  await purge('FbaMarketSetting', `"workspaceId" = $1 AND marketplace = ANY($2)`, [ws, ['IT', 'DE', 'ES', 'FR']])
  await purge('SupplyAlertSetting', `"workspaceId" = $1`, [ws])
  await purge('AutomationSwitch', `"workspaceId" = $1 AND key = 'fba-send'`, [ws])
}

/* ── case packs (FB-9): replaced by SKU, because a save in the UI makes the same rows; counts go with them (cascade) ── */
const CASE_PACKS: Array<{ sku: string; units: number; cm: [number, number, number]; kg: number; sealed?: number }> = [
  { sku: 'GALE-JKT-BLK-S', units: 6, cm: [60, 40, 40], kg: 9.6 },
  { sku: 'GALE-JKT-BLK-XL', units: 6, cm: [60, 40, 45], kg: 11.4 },
  { sku: 'AIREON-VEST-YEL-L', units: 6, cm: [40, 30, 25], kg: 2.4, sealed: 2 },
  { sku: 'XAVIA-HLM-WHT-S', units: 4, cm: [60, 60, 35], kg: 7.2 },
  { sku: 'XAVIA-GLV-RED-M', units: 10, cm: [40, 30, 30], kg: 3.1 },
]
await purge('ProductCaseSize', `"workspaceId" = $1 AND "productId" = ANY($2)`, [WORKSPACE, CASE_PACKS.map((c) => pid(c.sku))])
for (const c of CASE_PACKS) {
  const sizeId = id.of('casesize', c.sku.toLowerCase().replace(/-/g, '_'))
  await insert('ProductCaseSize', { id: sizeId, productId: pid(c.sku), unitsPerCase: c.units, caseLengthCm: c.cm[0], caseWidthCm: c.cm[1], caseHeightCm: c.cm[2],
    caseWeightKg: c.kg, fbaTemplate: true, templateSavedAt: rome(10, 11, 0), updatedBy: `user:${OWNER.id}`, createdAt: rome(10, 11, 0), updatedAt: rome(10, 11, 0) })
  if (!c.sealed) continue
  // Sealed cases never hold more than the units on hand (the rule of stock-cases.service.ts).
  const level = (await q(`SELECT id, quantity FROM "StockLevel" WHERE "workspaceId" = $1 AND "productId" = $2 AND "locationId" = $3 AND "variationId" IS NULL`, [WORKSPACE, pid(c.sku), LOC.main])).rows[0]
  const cases = level ? Math.min(c.sealed, Math.floor(Number(level.quantity) / c.units)) : 0
  if (cases > 0) await insert('StockCaseCount', { id: id.of('casecount', c.sku.toLowerCase().replace(/-/g, '_')), stockLevelId: level.id, caseSizeId: sizeId, cases, updatedBy: `user:${OWNER.id}`, updatedAt: rome(10, 11, 0) })
}

/* ── unit sizes (cm): what Amazon FR holds and what the FR draft sends, so FR's capacity can be counted ──────────── */
const UNIT_SIZES: Array<{ sku: string; cm: [number, number, number] }> = [
  { sku: 'GALE-JKT-BLK-S', cm: [40, 30, 10] }, { sku: 'AIREON-VEST-YEL-L', cm: [30, 25, 4] },
  { sku: 'MOSS-BAG-GRN-12', cm: [40, 30, 20] }, { sku: 'GALE-GLV-BLK-L', cm: [28, 18, 8] },
]
for (const u of UNIT_SIZES) {
  await q(`UPDATE "Product" SET "dimLength" = $3, "dimWidth" = $4, "dimHeight" = $5, "dimUnit" = 'cm' WHERE id = $1 AND "workspaceId" = $2`, [pid(u.sku), WORKSPACE, ...u.cm])
}

/* ── business B rows are counted apart ─────────────────────────────────────────────────────────── */
const bRows = new Map<string, number>()
async function insertB(table: string, row: Record<string, unknown>) {
  await insert(table, { ...row, workspaceId: B })
  bRows.set(table, (bRows.get(table) ?? 0) + 1)
}
/** Inserts into B's rows need B as the database's business (the reference triggers compare it). */
async function asB<T>(fn: () => Promise<T>): Promise<T> {
  await q(`SELECT set_config('nexus.workspace_id', $1, true)`, [B])
  try { return await fn() } finally { await q(`SELECT set_config('nexus.workspace_id', $1, true)`, [WORKSPACE]) }
}

/* ── business numbers: limits (FB-11), run time, level ─────────────────────────────────────────── */
const BUSINESS_LIMITS: Partial<FbaAutoLimits> = { sendEurCents: 25_000, monthEurCents: 150_000, ownFloorDays: 14, dataMaxHours: 6 }
await q(`UPDATE "BrandSettings" SET "fbaAutoLimits" = $2, "fbaAutoRunAt" = '02:00', "fbaAutoKill" = false WHERE id = $1`, [brandRow, JSON.stringify(BUSINESS_LIMITS)])
const limitsA = fbaLimitsOf(BUSINESS_LIMITS)
await insert('AutomationSwitch', { id: id.of('switch', 'fba_send'), key: 'fba-send', mode: 'PROPOSE', reason: 'Propose for 14 days, then Auto per rule', setBy: `user:${OWNER.id}`, setAt: rome(1, 9, 0) })

/* ── market settings (FB-10) ──────────────────────────────────────────────────────────────────── */
const monthKey = (d: Date) => romeDay(d).slice(0, 7)
const THIS_MONTH = monthKey(BOARD_NOW)
const addMonth = (key: string, by: number) => { const [y, m] = key.split('-').map(Number); const t = y * 12 + (m - 1) + by; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}` }
const LAST_MONTH = addMonth(THIS_MONTH, -1)
const NEXT_MONTH = addMonth(THIS_MONTH, 1)
/** A time in a month by its key: `on(LAST_MONTH, 2, 9)` = the 2nd of last month, 09:00 Rome (CET). */
const on = (key: string, day: number, hh: number, mm = 0) => new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, day, hh - 1, mm))
type CapacityEntry = { month: string; typed: Date; m3: Record<string, number> }
/** ES typed this month's and last month's numbers 41 days ago (stale: older than 35 d). */
const ES_TYPED = new Date(BOARD_NOW.getTime() - 41 * DAY_MS)
const MARKETS: Record<'IT' | 'DE' | 'ES' | 'FR', { terms: Date | null; pallet: boolean; box: string; capacity: CapacityEntry[] }> = {
  IT: { terms: rome(10, 10, 15, 11), pallet: false, box: 'API', capacity: [
    { month: LAST_MONTH, typed: on(LAST_MONTH, 1, 9, 10), m3: { STANDARD: 17.5, OVERSIZE: 3, APPAREL: 5.5 } },
    { month: THIS_MONTH, typed: on(THIS_MONTH, 1, 9, 30), m3: { STANDARD: 18.4, OVERSIZE: 3.2, APPAREL: 6 } },
    { month: NEXT_MONTH, typed: on(THIS_MONTH, 1, 9, 30), m3: { STANDARD: 18.4, OVERSIZE: 3.2, APPAREL: 6 } }] },
  DE: { terms: rome(12, 11, 0, 11), pallet: false, box: 'API', capacity: [
    { month: LAST_MONTH, typed: on(LAST_MONTH, 1, 10, 0), m3: { STANDARD: 11, APPAREL: 4 } },
    { month: THIS_MONTH, typed: on(THIS_MONTH, 2, 9, 45), m3: { STANDARD: 12, APPAREL: 4.5 } }] },
  ES: { terms: null, pallet: false, box: 'BARCODE_2D', capacity: [
    { month: LAST_MONTH, typed: ES_TYPED, m3: { STANDARD: 6.5 } }, { month: THIS_MONTH, typed: ES_TYPED, m3: { STANDARD: 6.5 } }] },
  // STANDARD only: with APPAREL typed Nexus cannot tell a SKU's storage type (@nexus/shared/fba-capacity), so nothing is counted.
  FR: { terms: rome(12, 11, 0, 11), pallet: false, box: 'API', capacity: [{ month: THIS_MONTH, typed: on(THIS_MONTH, 1, 9, 50), m3: { STANDARD: 2.5 } }] },
}
for (const [m, s] of Object.entries(MARKETS)) {
  const last = new Date(Math.max(...s.capacity.map((c) => c.typed.getTime())))
  await insert('FbaMarketSetting', { id: id.of('market', m), marketplace: m, partneredTermsAcceptedAt: s.terms, partneredTermsAcceptedBy: s.terms ? OWNER.id : null,
    palletPcpConfirmed: s.pallet, boxContentMode: s.box, updatedBy: OWNER.id, createdAt: s.capacity[0].typed, updatedAt: last,
    capacity: Object.fromEntries(s.capacity.map((c) => [c.month, { m3ByType: c.m3, enteredAt: iso(c.typed), enteredBy: OWNER.id }])) })
}
/** The market facts the exception engine reads (market-settings marketReadiness), as at `at`: the month of `at`, typed before it. */
function marketFacts(m: keyof typeof MARKETS, at: Date): NonNullable<FbaExceptionFacts['market']> {
  const s = MARKETS[m]
  const entry = s.capacity.find((c) => c.month === monthKey(at) && c.typed.getTime() <= at.getTime())
  const staleDays = entry ? Math.floor((at.getTime() - entry.typed.getTime()) / DAY_MS) : 0
  return { termsAccepted: !!s.terms && s.terms.getTime() <= at.getTime(), palletConfirmed: s.pallet, boxContentMode: s.box,
    capacity: entry ? { month: entry.month, stale: staleDays > 35, staleDays } : null }
}

/* ── rules (IT / DE / ES, every level and scope) ─────────────────────────────────────────────────── */
type Rule = { key: string; name: string; market: 'IT' | 'DE' | 'ES'; level: 'OFF' | 'OBSERVE' | 'PROPOSE' | 'AUTO'; scope: 'BUSINESS' | 'BRAND' | 'SKU'
  froms: string[]; brands?: string[]; types?: string[]; skus?: string[]; limits?: Partial<FbaAutoLimits>; note?: string; id?: string }
const RULES: Rule[] = [
  { key: 'it_all', name: 'IT · all products', market: 'IT', level: 'PROPOSE', scope: 'BUSINESS', froms: [LOC.main, LOC.ric] },
  { key: 'it_gale_jkt', name: 'IT · GALE jackets', market: 'IT', level: 'AUTO', scope: 'BRAND', froms: [LOC.main], brands: ['GALE'], types: ['jacket'] },
  { key: 'it_xavia_hlm', name: 'IT · XAVIA helmets', market: 'IT', level: 'PROPOSE', scope: 'BRAND', froms: [LOC.main], brands: ['XAVIA'], types: ['helmet'] },
  { key: 'it_aireon_vest', name: 'IT · AIREON vests', market: 'IT', level: 'OBSERVE', scope: 'BRAND', froms: [LOC.main], brands: ['AIREON'], types: ['vest'] },
  { key: 'it_moss_boot', name: 'IT · MOSS boots', market: 'IT', level: 'PROPOSE', scope: 'BRAND', froms: [LOC.main], brands: ['MOSS'], types: ['boots'] },
  { key: 'it_gale_glv', name: 'IT · GALE heated gloves', market: 'IT', level: 'PROPOSE', scope: 'BRAND', froms: [LOC.main], brands: ['GALE'], types: ['gloves'] },
  { key: 'it_xavia_glv', name: 'IT · XAVIA gloves', market: 'IT', level: 'PROPOSE', scope: 'BRAND', froms: [LOC.main], brands: ['XAVIA'], types: ['gloves'] },
  { key: 'it_moss_pnt', name: 'IT · MOSS trousers', market: 'IT', level: 'PROPOSE', scope: 'BRAND', froms: [LOC.main], brands: ['MOSS'], types: ['trousers'] },
  { key: 'de_all', name: 'DE · all products', market: 'DE', level: 'PROPOSE', scope: 'BUSINESS', froms: [LOC.main, LOC.ric] },
  { key: 'de_moss_boot', name: 'DE · MOSS boots', market: 'DE', level: 'PROPOSE', scope: 'BRAND', froms: [LOC.main], brands: ['MOSS'], types: ['boots'] },
  { key: 'de_gale_jkt', name: 'DE · GALE jackets', market: 'DE', level: 'AUTO', scope: 'BRAND', froms: [LOC.main], brands: ['GALE'], types: ['jacket'], limits: { sendEurCents: 20_000 } },
  { key: 'de_aireon_pnt36', name: 'DE · AIREON-PNT-GRY-36', market: 'DE', level: 'PROPOSE', scope: 'SKU', froms: [LOC.main], skus: ['AIREON-PNT-GRY-36'] },
  { key: 'de_xavia_hlm', name: 'DE · XAVIA helmets', market: 'DE', level: 'PROPOSE', scope: 'BRAND', froms: [LOC.main], brands: ['XAVIA'], types: ['helmet'] },
  { key: 'es_all', name: 'ES · all products', market: 'ES', level: 'PROPOSE', scope: 'BUSINESS', froms: [LOC.main] },
  { key: 'es_xavia_hlm', name: 'ES · XAVIA helmets', market: 'ES', level: 'OFF', scope: 'BRAND', froms: [LOC.main], brands: ['XAVIA'], types: ['helmet'], note: 'product ending' },
]
await purge('FbaAutomationRule', `"workspaceId" = $1 AND name = ANY($2)`, [WORKSPACE, RULES.map((r) => r.name)])
const RULE = new Map<string, Rule>()
for (const r of RULES) {
  r.id = id.of('rule', r.key)
  RULE.set(r.key, r)
  await insert('FbaAutomationRule', { id: r.id, name: r.name, level: r.level, scope: r.scope, market: r.market, fromLocationIds: r.froms,
    brands: r.brands ?? [], productTypes: r.types ?? [], productIds: (r.skus ?? []).map(pid),
    trigger: { reorderPoint: true, unitsAtOrBelow: null, coverAtOrBelowDays: r.scope === 'SKU' ? 21 : null },
    overrides: r.key === 'it_gale_jkt' ? { targetCoverDays: 42 } : r.key === 'it_all' ? { keepBackDays: 5 } : null, maxUnitsPerSku: r.key === 'de_all' ? 120 : null,
    minLineUnits: null, minDraftUnits: r.scope === 'BUSINESS' ? 6 : null, limits: r.limits ?? {}, note: r.note ?? null,
    createdBy: OWNER.email, updatedBy: OWNER.email, createdAt: rome(24, 10, 0, 11), updatedAt: rome(1, 9, 0) })
}

/* ── the send maths: snapshots, lines, caps, limits, exceptions, decisions ───────────────────────── */
type LineSpec = { sku: string; units: number; fba?: number; ownPerDay?: number; from?: number; need?: number; keepBackDays?: number }
type Line = { productId: string; sku: string; cases: Array<{ unitsPerCase: number; cases: number }>; looseUnits: number; units: number
  snapshotId: string | null; skipped: boolean; proposedUnits: number; cap: FbaLineCap | null }
type Snap = { spec: LineSpec; input: FbaSendQtyInput; result: ReturnType<typeof fbaSendQty>; decision: string; reason: string | null }
const SETTINGS = { ...FBA_SEND_DEFAULTS }
const TARGET_DAYS = SETTINGS.daysToAmazon + SETTINGS.safetyDays + SETTINGS.targetCoverDays

function snapOf(spec: LineSpec): Snap {
  const fba = spec.fba ?? 2
  const own = spec.ownPerDay ?? 0
  const need = spec.need ?? spec.units
  const settings = { ...SETTINGS, keepBackDays: spec.keepBackDays ?? SETTINGS.keepBackDays }
  // The speed that makes Amazon's need come out at `need` (the need rounds up); the warehouse holds enough unless told.
  const speed = round2((need + fba - 0.3) / TARGET_DAYS)
  const input: FbaSendQtyInput = { fbaAvailable: fba, amazonInTransit: 0, amazonInTransitStale: false, markedShipped: 0, inOpenPlans: 0, inDrafts: 0,
    speed, ownChannelsPerDay: own, fromAvailable: spec.from ?? need + 20 + Math.ceil(own * settings.keepBackDays), inOpenDraftsFromHere: 0,
    freeSealed: [], soldFbaAndFbm: false, settings }
  const result = fbaSendQty(input)
  const ours = result.ours?.units ?? 0
  const decision = result.need === 0 ? 'OK' : ours < result.need ? 'CAPPED' : 'PROPOSE'
  return { spec, input, result, decision, reason: decision === 'CAPPED' ? (ours === 0 ? 'Own stock is short: waits for the refill' : 'Capped by the warehouse') : null }
}
const REFILL = { poId: po2662, poNumber: 'PO-2662', inboundId: null, eta: romeDay(rome(18, 12, 0)), units: 60 }
function lineOf(s: Snap, snapshotId: string | null): Line {
  const ours = s.result.ours
  const units = ours?.units ?? 0
  const cap = units < s.result.need ? fbaCapReason({
    need: s.result.need, own: { from: 'IT-MAIN', available: s.input.fromAvailable, inOpenDrafts: 0, floorUnits: s.result.keepBack, floorDays: s.input.settings.keepBackDays },
    sends: units, cases: ours?.cases ?? [], refill: s.spec.sku === 'GALE-JKT-BLK-M' ? REFILL : null,
  }) : null
  return { productId: pid(s.spec.sku), sku: s.spec.sku, cases: ours?.cases ?? [], looseUnits: ours?.looseUnits ?? 0, units, snapshotId, skipped: false, proposedUnits: units, cap }
}

type CardFacts = { estimateCents?: number | null; boxes?: number | null; pallets?: number | null; feeCents?: number | null; dataAgeHours?: number
  capacity?: { fits: boolean; words?: string } | null; facts?: Partial<FbaExceptionFacts> }
/** One card's limits decision and exceptions, as run.service `checkCard` makes them (the pure functions, in its order). */
function decide(rule: Rule, lines: Line[], snaps: Snap[], f: CardFacts, monthToDate: number, at: Date, businessLimits: FbaAutoLimits = limitsA) {
  const active = lines.filter((l) => !l.skipped && l.units > 0)
  const bySku = new Map(snaps.map((s) => [s.spec.sku, s]))
  const ownDaysAfter = (l: Line) => {
    const s = bySku.get(l.sku)
    if (!s || !(s.input.ownChannelsPerDay > 0)) return null
    return Math.max(0, s.input.fromAvailable - l.units) / s.input.ownChannelsPerDay
  }
  const limits = effectiveFbaLimits(businessLimits, rule.limits ?? {})
  const send: FbaLimitSend = { units: active.reduce((n, l) => n + l.units, 0), skus: active.map((l) => ({ sku: l.sku, units: l.units, ownDaysAfter: ownDaysAfter(l) })),
    estimateCents: f.estimateCents ?? null, boxes: f.boxes ?? null, pallets: f.pallets ?? 0 }
  const facts = { dataAgeHours: f.dataAgeHours ?? 2.2, amazonFeeCents: f.feeCents === undefined ? 0 : f.feeCents, capacity: f.capacity === undefined ? { fits: true } : f.capacity }
  const pre = checkFbaLimits(send, limits, monthToDate, facts)
  const keepFloor = (l: Line) => {
    const s = bySku.get(l.sku)
    if (!s || !(s.input.ownChannelsPerDay > 0)) return null
    return Math.max(0, s.input.fromAvailable - Math.ceil(s.input.ownChannelsPerDay * limits.ownFloorDays))
  }
  const exceptions: FbaException[] = fbaExceptionsFor({
    noFnsku: [], noCasePack: [], weightUnverified: [], hazmat: [], prep: { amazon: [], unset: [] }, market: marketFacts(rule.market, at),
    carrier: { partnered: true, expiresAt: iso(new Date(at.getTime() + 2 * DAY_MS)) }, placement: { shipments: 1, max: 2 }, workingDay: { ok: true },
    ...f.facts, checks: pre.checks, stuckInbound: [], now: iso(at),
    lines: active.map((l) => ({ sku: l.sku, units: l.units, keepFloorUnits: keepFloor(l) })),
  })
  const held = (code: string) => pre.checks.find((c) => c.code === code)?.pass === true
  const extra = exceptions.filter((e) => !FBA_LIMIT_EXCEPTION_CODES.includes(e.code) || (e.code === 'CAPACITY' && held('CAPACITY')))
  const result = checkFbaLimits(send, limits, monthToDate, { ...facts, exceptions: extra.map((e) => ({ code: e.code, words: e.words })) })
  return { limits, send, result, exceptions, primary: primaryException(exceptions)?.code ?? null }
}

/** A proposal card + (PROPOSE/AUTO) its decision. Returns ids and the verdict. */
async function storeCard(o: { rule: Rule; runId: string; at: Date; from: string; lines: Line[]; snaps: Snap[]; status: string; f: CardFacts; month: number
  decidedBy?: string; skipReason?: string; planId?: string | null; ws?: string; businessLimits?: FbaAutoLimits }) {
  const ins = o.ws === B ? insertB : insert
  const pId = o.ws === B ? `isr2_fba_b_prop_${o.rule.key}_${romeDay(o.at).replace(/-/g, '')}` : id.next('prop')
  const deciding = o.rule.level === 'PROPOSE' || o.rule.level === 'AUTO'
  const d = deciding ? decide(o.rule, o.lines, o.snaps, o.f, o.month, o.at, o.businessLimits) : null
  const active = o.lines.filter((l) => !l.skipped && l.units > 0)
  const decided = ['APPROVED', 'SKIPPED'].includes(o.status)
  await ins('FbaAutomationProposal', { id: pId, runId: o.runId, ruleId: o.rule.id, market: o.rule.market, fromLocationId: o.from, runDay: dayDate(o.at), status: o.status,
    lines: o.lines, units: active.reduce((n, l) => n + l.units, 0), skus: active.length, planId: o.planId ?? null,
    decidedBy: decided ? (o.decidedBy ?? OWNER.email) : null, decidedAt: decided ? new Date(o.at.getTime() + 7 * 3_600_000) : null, skipReason: o.skipReason ?? null,
    expiresAt: new Date(o.at.getTime() + 3 * DAY_MS), exceptionCode: d?.primary ?? null, exceptions: d?.exceptions ?? [], exceptionAt: d ? o.at : null,
    exceptionDecision: null, createdAt: o.at, updatedAt: decided ? new Date(o.at.getTime() + 7 * 3_600_000) : o.at })
  let decisionId: string | null = null
  if (d) {
    decisionId = o.ws === B ? `${pId}_dec` : id.next('dec')
    await ins('FbaSendDecision', { id: decisionId, runId: o.runId, proposalId: pId, planRowId: o.planId ?? null, ruleId: o.rule.id, level: o.rule.level, verdict: d.result.verdict,
      checks: d.result.checks, money: { estimateCents: d.send.estimateCents ?? null, monthToDateCents: o.month, feeCents: o.f.feeCents === undefined ? 0 : o.f.feeCents,
        limits: { sendEurCents: d.limits.sendEurCents, monthEurCents: d.limits.monthEurCents } },
      decidedAt: o.at, decidedBy: 'auto', notes: d.result.words, createdAt: o.at })
  }
  return { proposalId: pId, decisionId, verdict: d?.result.verdict ?? null, primary: d?.primary ?? null, estimate: d?.send.estimateCents ?? null }
}

/* ── last night's cards: the capped story, the Watch card and one card per exception ─────────────── */
type Card = { code: string; rule: string; from: string; lines: LineSpec[]; f: CardFacts }
const NOW_RUN = (i: number) => rome(14, 2, i)
const CARDS: Card[] = [
  { code: 'CAPPED', rule: 'it_all', from: LOC.main, f: { estimateCents: 9_640, boxes: 3 }, lines: [
    { sku: 'GALE-JKT-BLK-M', units: 0, need: 46, fba: 0, from: 0 }, { sku: 'AIREON-VEST-YEL-L', units: 24 }, { sku: 'XAVIA-HLM-WHT-S', units: 8 }, { sku: 'MOSS-BOOT-BRN-42', units: 6 }] },
  { code: 'OWN_FLOOR', rule: 'it_all', from: LOC.ric, f: { estimateCents: 2_810, boxes: 1 }, lines: [{ sku: 'GALE-JKT-BLK-L', units: 4, ownPerDay: 0.5, from: 10, keepBackDays: 5 }] },
  { code: 'EUR_PER_SEND', rule: 'it_gale_jkt', from: LOC.main, f: { estimateCents: 31_240, boxes: 8 }, lines: [
    { sku: 'GALE-JKT-BLK-S', units: 36 }, { sku: 'GALE-JKT-GRY-M', units: 24 }, { sku: 'GALE-JKT-BLK-XL', units: 30 }] },
  { code: 'WEIGHT_UNVERIFIED', rule: 'it_xavia_hlm', from: LOC.main, f: { estimateCents: 6_420, boxes: 3, facts: { weightUnverified: ['XAVIA-HLM-WHT-M'] } }, lines: [{ sku: 'XAVIA-HLM-WHT-M', units: 12 }] },
  { code: 'QUOTE_EXPIRED', rule: 'it_moss_boot', from: LOC.main, f: { estimateCents: 7_110, boxes: 4, facts: { carrier: { partnered: true, expiresAt: iso(rome(13, 22, 0)) } } }, lines: [
    { sku: 'MOSS-BOOT-BRN-43', units: 10 }, { sku: 'MOSS-BOOT-BRN-44', units: 12 }] },
  { code: 'HAZMAT', rule: 'it_gale_glv', from: LOC.main, f: { estimateCents: 4_380, boxes: 2, facts: { hazmat: ['GALE-GLV-BLK-M', 'GALE-GLV-BLK-L'] } }, lines: [
    { sku: 'GALE-GLV-BLK-M', units: 20 }, { sku: 'GALE-GLV-BLK-L', units: 16 }] },
  { code: 'NOT_WORKING_DAY', rule: 'it_xavia_glv', from: LOC.main, lines: [{ sku: 'XAVIA-GLV-RED-S', units: 20 }, { sku: 'XAVIA-GLV-RED-L', units: 10 }],
    f: { estimateCents: 3_990, boxes: 2, facts: { workingDay: { ok: false, words: 'Booked tonight, the void window ends Tue 02:00; Mon 8 Dec is a holiday here, so no working day starts inside it.' } } } },
  { code: 'MANUAL_BOX_COUNT', rule: 'it_moss_pnt', from: LOC.main, lines: [{ sku: 'MOSS-PNT-GRN-32', units: 12 }, { sku: 'MOSS-PNT-GRN-30', units: 8 }],
    f: { estimateCents: 3_350, boxes: 2, facts: { market: { ...marketFacts('IT', NOW_RUN(0)), boxContentMode: 'MANUAL' } } } },
  { code: 'PALLET', rule: 'de_all', from: LOC.main, f: { estimateCents: 18_900, boxes: 18, pallets: 1 }, lines: [
    { sku: 'MOSS-BOOT-BRN-42', units: 48 }, { sku: 'AIREON-PNT-GRY-34', units: 60 }, { sku: 'GALE-JKT-BLK-L', units: 40 }, { sku: 'XAVIA-HLM-WHT-L', units: 24 }] },
  { code: 'CAPACITY', rule: 'de_all', from: LOC.ric, lines: [{ sku: 'GALE-JKT-BLK-S', units: 6 }, { sku: 'AIREON-VEST-YEL-M', units: 12 }],
    f: { estimateCents: 4_100, boxes: 2, capacity: { fits: false, words: 'Needs 1.4 m³ of apparel; 0.6 m³ left this month' } } },
  { code: 'AMAZON_FEE_NONZERO', rule: 'de_moss_boot', from: LOC.main, f: { estimateCents: 8_800, boxes: 5, feeCents: 180 }, lines: [{ sku: 'MOSS-BOOT-BRN-44', units: 30 }] },
  { code: 'DATA_STALE', rule: 'de_gale_jkt', from: LOC.main, f: { estimateCents: 7_900, boxes: 3, dataAgeHours: 31.5 }, lines: [{ sku: 'GALE-JKT-BLK-XL', units: 24 }] },
  { code: 'NO_FNSKU', rule: 'de_aireon_pnt36', from: LOC.main, f: { estimateCents: 3_700, boxes: 2, facts: { noFnsku: ['AIREON-PNT-GRY-36'] } }, lines: [{ sku: 'AIREON-PNT-GRY-36', units: 18 }] },
  { code: 'PREP_OWNER', rule: 'de_xavia_hlm', from: LOC.main, f: { estimateCents: 5_100, boxes: 2, facts: { prep: { amazon: [], unset: ['XAVIA-HLM-WHT-L'] } } }, lines: [{ sku: 'XAVIA-HLM-WHT-L', units: 8 }] },
  { code: 'TERMS_NOT_ACCEPTED', rule: 'es_all', from: LOC.main, f: { estimateCents: 6_900, boxes: 3 }, lines: [{ sku: 'XAVIA-HLM-WHT-S', units: 16 }, { sku: 'AIREON-PNT-GRY-34', units: 20 }] },
  { code: 'OBSERVED', rule: 'it_aireon_vest', from: LOC.main, f: {}, lines: [{ sku: 'AIREON-VEST-YEL-M', units: 12 }, { sku: 'AIREON-VEST-YEL-XL', units: 6 }] },
]
const ACTIVE_RULES = RULES.filter((r) => r.level !== 'OFF')
const cardsOf = (key: string) => CARDS.filter((c) => c.rule === key)

/* ── 30 nights of runs (oldest first): run, card(s), decision ───────────────────────────────────── */
const SKIPPED_NIGHT = 9
const FAILED = { night: 17, rule: 'de_moss_boot' }
const monthStart = new Date(`${THIS_MONTH}-01T00:00:00Z`).getTime() - 3_600_000
let month = 0
const tally = { runs: 0, runsByStatus: {} as Record<string, number>, proposals: {} as Record<string, number>, decisions: {} as Record<string, number>, snapshots: 0 }
const bump = (m: Record<string, number>, k: string) => { m[k] = (m[k] ?? 0) + 1 }
const lastNight: Record<string, { proposalId: string; decisionId: string | null; verdict: string | null; primary: string | null }> = {}
const approvedForDraft: { proposalId?: string } = {}

for (let n = 29; n >= 0; n--) {
  for (const [ri, rule] of ACTIVE_RULES.entries()) {
    const at = rome(14 - n, 2, ri)
    const runId = id.next('run')
    const status = n === SKIPPED_NIGHT ? 'SKIPPED' : n === FAILED.night && rule.key === FAILED.rule ? 'FAILED' : 'DONE'
    const cards = cardsOf(rule.key)
    const counts = { looked: 0, due: 0, proposed: 0, skipped: 0, capped: 0, inDraft: 0, belowMin: 0, units: 0, proposals: 0 }
    const fbaSyncAt = new Date(at.getTime() - (status === 'SKIPPED' ? 31 : rule.key === 'de_gale_jkt' && n === 0 ? 31.5 : 2.2) * 3_600_000)
    await insert('FbaAutomationRun', { id: runId, ruleId: rule.id, kind: 'SCHEDULED', level: rule.level, runDay: dayDate(at), dedupeKey: `sched:${rule.id}:${romeDay(at)}`,
      status: 'RUNNING', skipReason: status === 'SKIPPED' ? 'FBA stock read 31 h ago, older than 26 h: the whole run waits' : null,
      settings: { ...SETTINGS, ...(rule.key === 'it_gale_jkt' ? { targetCoverDays: 42 } : rule.key === 'it_all' ? { keepBackDays: 5 } : {}), rule: { trigger: { reorderPoint: true, unitsAtOrBelow: null, coverAtOrBelowDays: null }, maxUnitsPerSku: null, minLineUnits: null, minDraftUnits: null } },
      counts: {}, dataAges: { fbaStockAt: iso(fbaSyncAt), restockAt: iso(new Date(at.getTime() - 20 * 3_600_000)), salesDay: romeDay(new Date(at.getTime() - DAY_MS)) },
      fbaSyncAt, startedBy: null, startedAt: at, finishedAt: new Date(at.getTime() + 40_000 + ri * 1_000),
      error: status === 'FAILED' ? 'Amazon throttled the FBA inventory read (429) three times; nothing was proposed' : null })
    tally.runs++; bump(tally.runsByStatus, status)
    if (status === 'DONE') {
      for (const c of cards) {
        // History nights vary the units and the money; last night is the card as drawn.
        const vary = (u: number) => (n === 0 || u === 0 ? u : Math.max(2, Math.round(u * (0.7 + ((n * 7 + ri * 3) % 9) / 15))))
        const specs = c.lines.map((l) => ({ ...l, units: vary(l.units), need: l.need ?? vary(l.units) }))
        const snaps = specs.map(snapOf)
        const snapIds: string[] = []
        if (n === 0) {
          for (const s of snaps) {
            const sid = id.next('snap')
            snapIds.push(sid)
            const { steps, ...result } = s.result
            await insert('FbaAutomationSkuSnapshot', { id: sid, runId, ruleId: rule.id, productId: pid(s.spec.sku), sku: s.spec.sku, market: rule.market,
              fromLocationId: c.from, runDay: dayDate(at), inputs: { ...s.input, from: CODE[c.from] }, result, steps, band: s.result.band, cover: s.result.fbaCover,
              need: s.result.need, ours: s.result.ours?.units ?? null, decision: c.code === 'OBSERVED' ? 'OBSERVE' : s.decision, reason: s.reason, createdAt: at })
            tally.snapshots++
          }
        }
        const lines = snaps.map((s, i) => lineOf(s, snapIds[i] ?? null))
        let f: CardFacts = { ...c.f }
        let cardStatus = rule.level === 'OBSERVE' ? 'OBSERVED' : 'PENDING'
        if (n > 0) {
          // History: clean facts, money varied; some nights stop on the price, the fee or capacity.
          // Auto's own sends stay small, so the month used stays under its €1,500 (about €900).
          const est = Math.round((c.f.estimateCents ?? 5_000) * (0.55 + ((n * 5 + ri) % 7) / 10))
          f = { estimateCents: Math.min(est, rule.level === 'AUTO' ? 3_500 : 24_000), boxes: c.f.boxes ?? 2, pallets: 0 }
          if ((n + ri) % 11 === 3) f.estimateCents = 26_000 + ((n * 37) % 9) * 1_000
          if ((n + ri) % 7 === 4) f.feeCents = 120
          if ((n + ri) % 13 === 6) f.capacity = { fits: false, words: 'Does not fit the capacity left this month' }
          if (n % 10 === 2) f.estimateCents = null // no quote that night → a person decides
          cardStatus = 'EXPIRED'
        }
        const r = await storeCard({ rule, runId, at, from: c.from, lines, snaps, status: cardStatus, f, month })
        // History outcome: a PASS approved now and then, a STOP skipped now and then, the rest expired by the next run.
        if (n > 0 && r.verdict) {
          const draftSource = n === 1 && rule.key === 'it_all' && r.verdict === 'PASS'
          const outcome = draftSource || (r.verdict === 'PASS' && (n + ri) % 4 === 0) ? 'APPROVED' : r.verdict === 'STOP' && (n + ri) % 3 === 0 ? 'SKIPPED' : 'EXPIRED'
          if (outcome !== 'EXPIRED') {
            await q(`UPDATE "FbaAutomationProposal" SET status = $2, "decidedBy" = $3, "decidedAt" = $4, "skipReason" = $5 WHERE id = $1`,
              [r.proposalId, outcome, OWNER.email, new Date(at.getTime() + 7 * 3_600_000), outcome === 'SKIPPED' ? 'Over the limit: not this week' : null])
          }
          if (draftSource) approvedForDraft.proposalId = r.proposalId
          bump(tally.proposals, outcome)
        } else bump(tally.proposals, cardStatus)
        if (r.verdict) bump(tally.decisions, r.verdict)
        if (r.verdict === 'PASS' && rule.level === 'AUTO' && at.getTime() >= monthStart) month += r.estimate ?? 0
        if (n === 0) lastNight[c.code] = r
        const active = lines.filter((l) => l.units > 0)
        counts.looked += lines.length + 3; counts.due += lines.length; counts.proposed += active.length
        counts.capped += lines.filter((l) => l.cap).length; counts.units += active.reduce((s, l) => s + l.units, 0); counts.proposals++
      }
      if (!cards.length) counts.looked = 4
    }
    await q(`UPDATE "FbaAutomationRun" SET status = $2, counts = $3 WHERE id = $1`, [runId, status, JSON.stringify(counts)])
  }
}
// The cards meant to show one exception must show exactly that one first.
for (const c of CARDS) {
  const got = lastNight[c.code]
  if (!got) fail(`card ${c.code}: not stored`)
  if (c.code === 'CAPPED' && got.verdict !== 'PASS') fail(`capped card: verdict ${got.verdict}, expected PASS`)
  if (c.code !== 'CAPPED' && c.code !== 'OBSERVED' && got.primary !== c.code) fail(`card ${c.code}: primary exception is ${got.primary}`)
}

/* ── plans in every send step ─────────────────────────────────────────────────────────────────── */
const ADDRESS = { name: 'Nexus Logistics IT-MAIN', companyName: 'Nexus Moto Srl', addressLine1: "Via dell'Industria 12", city: 'Rimini', stateOrProvinceCode: 'RN',
  postalCode: '47923', countryCode: 'IT', phoneNumber: '+39 0541 000000', email: 'warehouse@isr2.example' }
type PlanLine = { sku: string; qty: number; perCase?: number; received?: number }
type PlanSpec = { key: string; status: string; step: string; market: 'IT' | 'DE' | 'ES' | 'FR'; created: Date; lines: PlanLine[]; source?: string; fc?: string
  voidMs?: number | null; boxes?: 'pack' | 'sent'; error?: string; shipState?: 'WORKING' | 'IN_TRANSIT' | 'RECEIVING' | 'CLOSED'
  /** Pack plans: how many boxes somebody opened (the last of them is open); the rest have no row. Absent = all. */
  opened?: number
  /** The placement fee of the two options, euro. */
  fees?: [number, number]
  /** Auto checked the options with this rule, and what came out: STOP = a person picks, PASS = it is booking. */
  auto?: { rule: string; verdict: 'STOP' | 'PASS' } }
const PLANS: PlanSpec[] = [
  { key: 'draft-quantities', status: 'DRAFT', step: 'CREATE', market: 'IT', created: rome(13, 7, 40), source: 'automation', lines: [{ sku: 'GALE-JKT-BLK-S', qty: 12 }, { sku: 'AIREON-VEST-YEL-L', qty: 24 }] },
  { key: 'draft-cartons', status: 'DRAFT', step: 'CREATE', market: 'IT', created: rome(14, 8, 55), source: 'matrix', lines: [{ sku: 'XAVIA-HLM-WHT-S', qty: 8, perCase: 4 }, { sku: 'XAVIA-GLV-RED-M', qty: 15, perCase: 10 }] },
  { key: 'pack-weigh', status: 'BOXES', step: 'BOXES', market: 'IT', created: rome(12, 9, 10), boxes: 'pack', lines: [{ sku: 'GALE-JKT-BLK-XL', qty: 24, perCase: 6 }, { sku: 'MOSS-BOOT-BRN-42', qty: 9 }] },
  { key: 'placement', status: 'PLACING', step: 'PLACE', market: 'IT', created: rome(11, 15, 30), boxes: 'sent', lines: [{ sku: 'AIREON-PNT-GRY-34', qty: 20, perCase: 10 }, { sku: 'MOSS-PNT-GRN-32', qty: 6 }] },
  { key: 'your-pick', status: 'WAITING_FOR_CHOICE', step: 'CONFIRM', market: 'DE', created: rome(11, 10, 0), boxes: 'sent', lines: [{ sku: 'MOSS-BOOT-BRN-44', qty: 18, perCase: 6 }, { sku: 'GALE-JKT-GRY-M', qty: 10 }] },
  { key: 'void-open', status: 'LABELS', step: 'LABELS', market: 'IT', created: rome(12, 9, 0), boxes: 'sent', fc: 'MXP5', voidMs: 19 * 3_600_000, shipState: 'WORKING',
    lines: [{ sku: 'XAVIA-HLM-WHT-M', qty: 8, perCase: 4 }, { sku: 'GALE-GLV-BLK-M', qty: 12 }] },
  { key: 'void-near-end', status: 'READY_TO_SHIP', step: 'TRACKING', market: 'IT', created: rome(12, 16, 0), boxes: 'sent', fc: 'FCO1', voidMs: 25 * 60_000, shipState: 'WORKING',
    lines: [{ sku: 'AIREON-VEST-YEL-XL', qty: 12, perCase: 6 }, { sku: 'MOSS-JKT-OLV-M', qty: 4 }] },
  { key: 'void-passed-labels', status: 'READY_TO_SHIP', step: 'TRACKING', market: 'DE', created: rome(10, 11, 0), boxes: 'sent', fc: 'MUC3', voidMs: -2 * 3_600_000, shipState: 'WORKING',
    lines: [{ sku: 'GALE-JKT-BLK-L', qty: 18, perCase: 6 }, { sku: 'XAVIA-GLV-RED-S', qty: 10, perCase: 10 }] },
  { key: 'shipped', status: 'SHIPPED', step: 'TRACKING', market: 'IT', created: rome(8, 10, 0), boxes: 'sent', fc: 'MXP5', voidMs: -5 * DAY_MS, shipState: 'IN_TRANSIT',
    lines: [{ sku: 'MOSS-BOOT-BRN-43', qty: 12, perCase: 6 }, { sku: 'AIREON-PNT-GRY-30', qty: 6 }] },
  { key: 'receiving', status: 'AT_AMAZON', step: 'TRACKING', market: 'IT', created: rome(1, 10, 0), boxes: 'sent', fc: 'MXP5', voidMs: -12 * DAY_MS, shipState: 'RECEIVING',
    lines: [{ sku: 'GALE-JKT-BLK-M', qty: 24, perCase: 6, received: 22 }, { sku: 'XAVIA-HLM-WHT-S', qty: 8, perCase: 4, received: 8 }, { sku: 'MOSS-VEST-GRN-M', qty: 5, received: 6 }] },
  { key: 'closed', status: 'CLOSED', step: 'TRACKING', market: 'DE', created: rome(10, 10, 0, 11), boxes: 'sent', fc: 'MUC3', voidMs: -30 * DAY_MS, shipState: 'CLOSED',
    lines: [{ sku: 'MOSS-BOOT-BRN-42', qty: 24, perCase: 6, received: 23 }] },
  { key: 'failed', status: 'FAILED', step: 'PLACE', market: 'ES', created: rome(13, 14, 0), boxes: 'sent', error: 'Amazon refused the placement: FBA_INB_0182 The item is not eligible for this destination marketplace.',
    lines: [{ sku: 'XAVIA-HLM-WHT-L', qty: 8, perCase: 4 }] },
  { key: 'cancelled', status: 'CANCELLED', step: 'CANCEL', market: 'IT', created: rome(9, 9, 0), lines: [{ sku: 'GALE-JKT-RED-S', qty: 6 }] },
  // FW-37's three cases. Last, so the plans above keep their tags (ISR201…13).
  { key: 'draft-capacity', status: 'DRAFT', step: 'CREATE', market: 'FR', created: rome(14, 9, 5), lines: [{ sku: 'MOSS-BAG-GRN-12', qty: 3 }, { sku: 'GALE-GLV-BLK-L', qty: 4 }] },
  { key: 'auto-stopped', status: 'WAITING_FOR_CHOICE', step: 'CONFIRM', market: 'IT', created: rome(12, 10, 0), boxes: 'sent', source: 'automation', fees: [9.6, 38.4], auto: { rule: 'it_gale_jkt', verdict: 'STOP' },
    lines: [{ sku: 'GALE-JKT-BLK-L', qty: 12, perCase: 6 }, { sku: 'GALE-JKT-GRY-M', qty: 6 }] },
  { key: 'pack-unopened', status: 'BOXES', step: 'BOXES', market: 'IT', created: rome(13, 9, 30), boxes: 'pack', opened: 3,
    lines: [{ sku: 'XAVIA-HLM-WHT-M', qty: 16, perCase: 4 }, { sku: 'AIREON-PNT-GRY-32', qty: 6 }] },
  // Nothing moves it on: no worker runs on this stack, and Nexus looks again only in 24 h.
  { key: 'auto-booking', status: 'CONFIRMING', step: 'CONFIRM', market: 'IT', created: rome(12, 10, 30), boxes: 'sent', source: 'automation', auto: { rule: 'it_gale_jkt', verdict: 'PASS' },
    lines: [{ sku: 'GALE-JKT-BLK-XL', qty: 12, perCase: 6 }] },
]
const WEIGHT: Record<string, number> = { jacket: 1.6, gloves: 0.3, helmet: 1.7, vest: 0.4, trousers: 1.1, boots: 2.1, bag: 0.9, keyring: 0.05 }
const kindOf = new Map((await q(`SELECT sku, "productType" AS t FROM "Product" WHERE "workspaceId" = $1 AND id LIKE 'isr2\\_b\\_product\\_%'`, [WORKSPACE])).rows.map((r) => [r.sku as string, r.t as string]))
const unitKg = (sku: string) => WEIGHT[kindOf.get(sku) ?? ''] ?? 1
const tally2 = { plans: {} as Record<string, number>, packedBoxes: {} as Record<string, number>, proofs: {} as Record<string, number>, shipments: 0 }
const planIds: Record<string, string> = {}
const voidUntil: Record<string, string> = {}
const step = (s: string, call: string | null, at: Date, result = 'SUCCESS', shipmentId: string | null = null, problems: unknown[] = []) =>
  ({ step: s, call, operationId: call ? `op-isr2-${Math.abs(hashOf(s + call + at.getTime())).toString(36)}` : null, shipmentId, startedAt: iso(at),
    finishedAt: result === 'IN_PROGRESS' ? null : iso(new Date(at.getTime() + 90_000)), result, problems, note: null })
function hashOf(s: string) { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) | 0; return h }
async function proof(planId: string, kind: string, at: Date, more: Record<string, unknown>) {
  const pfId = id.next('proof')
  await insert('FbaProofFile', { id: pfId, planId, kind, uploadedBy: OWNER.email, createdAt: at, keepUntil: new Date(at.getTime() + 548 * DAY_MS), ...more })
  bump(tally2.proofs, kind)
  return pfId
}

for (const [pi, p] of PLANS.entries()) {
  const planId = id.of('plan', p.key)
  planIds[p.key] = planId
  const tag = `ISR2${String(pi + 1).padStart(2, '0')}`
  const atAmazon = p.status !== 'DRAFT' && p.status !== 'CANCELLED'
  const t = (h: number) => new Date(p.created.getTime() + h * 3_600_000)
  // Boxes: one case box per whole case, one mixed box for the loose units (≤ 23 kg).
  type BoxPlan = { kind: 'case' | 'mixed'; packingGroupId: string; quantity: number; lengthCm: number; widthCm: number; heightCm: number; weightKg: number; items: Array<{ productId: string; msku: string; quantity: number }> }
  const group = `pg-isr2-${tag.toLowerCase()}`
  const boxPlans: BoxPlan[] = []
  const loose: Array<{ productId: string; msku: string; quantity: number }> = []
  for (const l of p.lines) {
    const cases = l.perCase ? Math.floor(l.qty / l.perCase) : 0
    if (cases) boxPlans.push({ kind: 'case', packingGroupId: group, quantity: cases, lengthCm: 58, widthCm: 38, heightCm: 34, weightKg: round2(l.perCase! * unitKg(l.sku) + 0.9), items: [{ productId: pid(l.sku), msku: l.sku, quantity: l.perCase! }] })
    const rest = l.qty - cases * (l.perCase ?? 0)
    if (rest) loose.push({ productId: pid(l.sku), msku: l.sku, quantity: rest })
  }
  if (loose.length) boxPlans.push({ kind: 'mixed', packingGroupId: group, quantity: 1, lengthCm: MIXED_BOX_DEFAULT.lengthCm, widthCm: MIXED_BOX_DEFAULT.widthCm, heightCm: MIXED_BOX_DEFAULT.heightCm,
    weightKg: round2(Math.min(22.5, MIXED_BOX_DEFAULT.emptyKg + loose.reduce((n, i) => n + i.quantity * unitKg(i.msku), 0))), items: loose })
  // The physical boxes, numbered as the plan's boxes (case boxes first, in line order, then the mixed one).
  const physical = boxPlans.flatMap((b) => Array.from({ length: b.quantity }, () => b))
  const sentAt = p.boxes === 'sent' ? t(20) : null
  const packing = atAmazon ? { packingOptionId: `pko-isr2-${tag.toLowerCase()}`, fees: [], sentAt: sentAt ? iso(sentAt) : null,
    groups: [{ packingGroupId: group, items: p.lines.map((l) => ({ msku: l.sku, quantity: l.qty })), boxes: boxPlans }] } : null

  // Amazon's offer: one placement, one shipment, the partnered carrier (quote + void window) and our own carrier.
  const shipmentId = `sh-isr2-${tag.toLowerCase()}`
  const placed = ['WAITING_FOR_CHOICE', 'CONFIRMING', 'LABELS', 'READY_TO_SHIP', 'SHIPPED', 'AT_AMAZON', 'CLOSED'].includes(p.status)
  const booked = p.voidMs !== undefined && p.voidMs !== null
  const quoteEur = round2(18 + physical.length * 6.4)
  const voidableUntil = booked ? iso(new Date(WALL_NOW + p.voidMs!)) : null
  if (voidableUntil) voidUntil[p.key] = voidableUntil
  const transport = [
    { transportationOptionId: `to-isr2-${tag.toLowerCase()}-ups`, shipmentId, carrierName: 'UPS', carrierCode: 'UPSN', shippingMode: 'GROUND_SMALL_PARCEL', shippingSolution: 'AMAZON_PARTNERED_CARRIER',
      quote: { cost: { amount: quoteEur, currency: 'EUR' }, expiresAt: iso(new Date(WALL_NOW + 2 * DAY_MS)), voidableUntil }, preconditions: [] },
    { transportationOptionId: `to-isr2-${tag.toLowerCase()}-own`, shipmentId, carrierName: null, carrierCode: null, shippingMode: 'GROUND_SMALL_PARCEL', shippingSolution: 'USE_YOUR_OWN_CARRIER', quote: null, preconditions: [] },
  ]
  const options = placed ? { readAt: iso(t(30)), expiresAt: iso(new Date(WALL_NOW + 2 * DAY_MS)), placements: [
    { placementOptionId: `plo-isr2-${tag.toLowerCase()}-1`, status: booked ? 'ACCEPTED' : 'OFFERED', expiresAt: iso(new Date(WALL_NOW + 2 * DAY_MS)),
      fees: [{ type: 'FEE', target: 'Placement Services', description: 'Amazon-optimised placement', value: { amount: p.fees?.[0] ?? 0, currency: 'EUR' } }], discounts: [],
      shipments: [{ shipmentId, destinationFc: p.fc ?? 'MXP5', destinationTown: p.fc === 'FCO1' ? 'Passo Corese' : p.fc === 'MUC3' ? 'Graben' : 'Castel San Giovanni', transport, deliveryWindows: [] }] },
    ...(booked ? [] : [{ placementOptionId: `plo-isr2-${tag.toLowerCase()}-2`, status: 'OFFERED', expiresAt: iso(new Date(WALL_NOW + 2 * DAY_MS)),
      fees: [{ type: 'FEE', target: 'Placement Services', description: 'Minimal shipment splits', value: { amount: p.fees?.[1] ?? 11.4, currency: 'EUR' } }], discounts: [],
      shipments: [{ shipmentId: `${shipmentId}-b`, destinationFc: 'FCO1', destinationTown: 'Passo Corese', deliveryWindows: [],
        transport: transport.map((o) => ({ ...o, shipmentId: `${shipmentId}-b`, transportationOptionId: `${o.transportationOptionId}-b`, quote: o.quote ? { ...o.quote, cost: { amount: round2(quoteEur * 0.8), currency: 'EUR' } } : null })) }] }]),
  ] } : null
  const choice = booked || p.status === 'CONFIRMING' ? { placementOptionId: `plo-isr2-${tag.toLowerCase()}-1`, shipments: [{ shipmentId, transportationOptionId: transport[0].transportationOptionId, deliveryWindowOptionId: null }] } : null

  const steps = !atAmazon ? [] : [
    step('CREATE', 'createInboundPlan', t(1)), step('PACK', 'generatePackingOptions', t(1.2)), step('PACK', 'confirmPackingOption', t(1.4)),
    ...(sentAt ? [step('BOXES', 'setPackingInformation', sentAt)] : []),
    ...(p.status === 'PLACING' ? [step('PLACE', 'generatePlacementOptions', t(24), 'IN_PROGRESS')] : []),
    ...(p.status === 'FAILED' ? [step('PLACE', 'generatePlacementOptions', t(24), 'FAILED', null, [{ code: 'FBA_INB_0182', message: 'The item is not eligible for this destination marketplace.', severity: 'ERROR', details: 'msku XAVIA-HLM-WHT-L' }])] : []),
    ...(placed ? [step('PLACE', 'generatePlacementOptions', t(24)), step('QUOTE', 'generateTransportationOptions', t(26), 'SUCCESS', shipmentId)] : []),
    ...(booked ? [step('CONFIRM', 'confirmPlacementOption', t(40)), step('CONFIRM', 'confirmTransportationOptions', t(40.2), 'SUCCESS', shipmentId), step('LABELS', null, t(41))] : []),
  ]
  await insert('FbaInboundPlanV2', { id: planId, planId: atAmazon ? `wfisr2${tag.toLowerCase()}` : null, name: `${p.market} · ${romeDay(p.created).slice(5)} · ${p.lines.map((l) => l.sku.split('-')[0]).filter((v, i, a) => a.indexOf(v) === i).join(' + ')}`,
    status: p.status, currentStep: p.step, operationIds: null, selectedPackingOptionId: packing?.packingOptionId ?? null, selectedPlacementOptionId: choice?.placementOptionId ?? null,
    selectedTransportationOptions: choice ? choice.shipments.map((s) => ({ shipmentId: s.shipmentId, transportationOptionId: s.transportationOptionId })) : null,
    shipmentIds: booked ? [shipmentId] : [], labels: null, createdBy: OWNER.email, createdAt: p.created, updatedAt: t(booked ? 41 : 2),
    lastError: p.error ?? null, lastErrorAt: p.error ? t(24) : null, channelConnectionId: CONN, marketplaceId: MARKET_ID[p.market], sourceLocationId: LOC.main,
    sourceAddress: ADDRESS, readyToShipOn: dayDate(t(48)), mixedBox: MIXED_BOX_DEFAULT, packing, options, choice, steps,
    nextCheckAt: p.status === 'PLACING' ? new Date(WALL_NOW + 5 * 60_000) : p.status === 'CONFIRMING' ? new Date(WALL_NOW + DAY_MS) : null,
    confirmedBy: booked ? OWNER.email : p.auto?.verdict === 'PASS' ? `auto:${id.of('dec', p.key)}` : null,
    confirmedAt: booked ? new Date(WALL_NOW + p.voidMs! - DAY_MS) : p.auto?.verdict === 'PASS' ? t(30.3) : null, // a parcel: the void window is 24 h from the booking
    cancelledAt: p.status === 'CANCELLED' ? t(3) : null, source: p.source ?? 'matrix' })
  bump(tally2.plans, p.status)
  // Auto's check after the options came, by the pure limits: a fee on the cheapest option stops it.
  if (p.auto) {
    const rule = RULE.get(p.auto.rule) ?? fail(`unknown rule ${p.auto.rule}`)
    const limits = effectiveFbaLimits(limitsA, rule.limits ?? {})
    const feeCents = Math.round((p.fees?.[0] ?? 0) * 100)
    const estimateCents = Math.round(quoteEur * 100) + feeCents
    const result = checkFbaLimits({ units: p.lines.reduce((n, l) => n + l.qty, 0), skus: p.lines.map((l) => ({ sku: l.sku, units: l.qty, ownDaysAfter: 21 })), estimateCents, boxes: physical.length, pallets: 0 },
      limits, month, { dataAgeHours: 2.2, amazonFeeCents: feeCents, capacity: p.auto.verdict === 'PASS' ? { fits: true, words: 'Fits the capacity left this month' }
        : { fits: null, words: `Capacity left in ${p.market} ${THIS_MONTH} not known: ${p.lines[0].sku} has no unit size` } })
    if (result.verdict !== p.auto.verdict) fail(`plan ${p.key}: Auto's verdict is ${result.verdict}, expected ${p.auto.verdict}`)
    await insert('FbaSendDecision', { id: id.of('dec', p.key), runId: null, proposalId: null, planRowId: planId, ruleId: rule.id, level: rule.level, verdict: result.verdict, checks: result.checks,
      money: { estimateCents, monthToDateCents: month, feeCents, limits: { sendEurCents: limits.sendEurCents, monthEurCents: limits.monthEurCents } },
      decidedAt: t(30.2), decidedBy: 'auto', notes: result.words, createdAt: t(30.2) })
  }
  const shippedAll = ['SHIPPED', 'AT_AMAZON', 'CLOSED'].includes(p.status)
  for (const l of p.lines) {
    const cases = l.perCase ? Math.floor(l.qty / l.perCase) : 0
    await insert('FbaInboundPlanLine', { id: id.next('pline'), planRowId: planId, productId: pid(l.sku), msku: p.status === 'DRAFT' ? null : l.sku, quantity: l.qty,
      caseCounts: cases ? [{ unitsPerCase: l.perCase, cases }] : [], looseUnits: l.qty - cases * (l.perCase ?? 0),
      prepOwner: p.status === 'DRAFT' ? null : 'SELLER', labelOwner: p.status === 'DRAFT' ? null : 'SELLER', reservationId: null,
      shippedQuantity: shippedAll ? l.qty : 0, createdAt: p.created, updatedAt: p.created })
  }

  // Real boxes (FB-15): the pack plan mid-way (scale-verified, typed, packed, open), the sent plans all SENT.
  if (p.boxes) {
    const opened = p.opened ?? physical.length
    for (const [bi, b] of physical.slice(0, opened).entries()) {
      const n = bi + 1
      const state = p.boxes === 'sent' ? 'SENT' : n === opened ? 'OPEN' : n <= 2 ? 'WEIGHED' : n === 3 ? 'WEIGHED' : 'PACKED'
      const scale = p.boxes === 'sent' || n <= 2
      const weighed = state === 'WEIGHED' || state === 'SENT'
      const at = t(4 + n * 0.2)
      const photoId = weighed || state === 'PACKED' ? await proof(planId, 'BOX_PHOTO', at, { boxRef: String(n), storageKey: `isr2/fba/${tag}/box-${n}.svg`, url: photo(kindOf.get(b.items[0].msku) ?? 'bag'),
        filename: `box-${n}.svg`, mime: 'image/svg+xml', bytes: 812, sha256: Math.abs(hashOf(`${planId}:${n}`)).toString(16).padStart(8, '0').repeat(8), takenAt: at }) : null
      const scaleId = weighed && scale ? await proof(planId, 'SCALE_WEIGHT', at, { boxRef: String(n), weightGrams: Math.round(b.weightKg * 1000), takenAt: at, note: 'Scale DYMO S250 · USB' }) : null
      await insert('FbaPackedBox', { id: id.next('box'), planId, boxNumber: n, packingGroupId: group,
        contents: state === 'OPEN' ? b.items.map((i) => ({ productId: i.productId, sku: i.msku, msku: i.msku, fnsku: null, units: Math.max(1, i.quantity - 2) }))
          : b.items.map((i) => ({ productId: i.productId, sku: i.msku, msku: i.msku, fnsku: null, units: i.quantity })),
        lengthCm: weighed ? b.lengthCm : null, widthCm: weighed ? b.widthCm : null, heightCm: weighed ? b.heightCm : null,
        weightKg: weighed ? b.weightKg : null, weightSource: weighed ? (scale ? 'SCALE' : 'TYPED') : null, weightVerified: weighed && scale,
        photoProofId: photoId, scaleProofId: scaleId, state, packedBy: OWNER.email, packedAt: state === 'OPEN' ? null : at, version: state === 'OPEN' ? 2 : 4, createdAt: at, updatedAt: at })
      bump(tally2.packedBoxes, state)
    }
  }

  // Amazon's shipment once placement is confirmed (booked plans).
  if (booked) {
    const fbaShip = id.of('ship', p.key)
    const shipmentConfirmationId = `FBA15${tag}`
    const boxes = physical.map((b, bi) => ({ boxId: `${shipmentConfirmationId}U${String(bi + 1).padStart(6, '0')}`, kind: b.kind, lengthCm: b.lengthCm, widthCm: b.widthCm, heightCm: b.heightCm,
      weightKg: b.weightKg, items: b.items.map((i) => ({ msku: i.msku, quantity: i.quantity })) }))
    const shipped = ['IN_TRANSIT', 'RECEIVING', 'CLOSED'].includes(p.shipState!)
    const shippedAt = shipped ? t(60) : null
    await insert('FBAShipment', { id: fbaShip, shipmentId: shipmentConfirmationId, name: `ISR2 ${p.key}`, status: p.shipState, destinationFC: p.fc, planRowId: planId,
      amazonShipmentId: shipmentId, sourceLocationId: LOC.main, boxes,
      transport: { transportationOptionId: transport[0].transportationOptionId, carrierName: 'UPS', carrierCode: 'UPSN', shippingMode: 'GROUND_SMALL_PARCEL',
        shippingSolution: 'AMAZON_PARTNERED_CARRIER', deliveryWindow: null, quote: { amount: quoteEur, currency: 'EUR' } },
      tracking: shipped ? { boxes: boxes.map((b, i) => ({ boxId: b.boxId, trackingId: `1ZISR2${tag}${String(i + 1).padStart(4, '0')}` })), sentAt: iso(t(61)), source: 'AMAZON' } : null,
      shippedAt, shippedBy: shipped ? OWNER.email : null, amazonStatus: p.shipState === 'WORKING' ? 'WORKING' : p.shipState, amazonStatusAt: t(shipped ? 70 : 42),
      receivedSyncedAt: p.shipState === 'RECEIVING' || p.shipState === 'CLOSED' ? new Date(BOARD_NOW.getTime() - 3 * 3_600_000) : null,
      amazonShippedSeenAt: shipped ? t(64) : null, createdAt: t(40), updatedAt: t(shipped ? 70 : 42) })
    tally2.shipments++
    for (const l of p.lines) {
      const receiving = p.shipState === 'RECEIVING' || p.shipState === 'CLOSED'
      await insert('FBAShipmentItem', { id: id.next('shipitem'), shipmentId: fbaShip, productId: pid(l.sku), quantitySent: l.qty, quantityReceived: receiving ? (l.received ?? l.qty) : 0,
        msku: l.sku, fnsku: null, quantityShippedAmazon: shipped ? l.qty : null, receivedAt: receiving ? t(150) : null })
    }
    if (p.key === 'void-passed-labels' || shipped) {
      await proof(planId, 'LABEL_PDF', t(42), { shipmentId: shipmentConfirmationId, storageKey: `isr2/fba/${tag}/labels.pdf`, url: 'data:application/pdf;base64,JVBERi0xLjQKJSVFT0YK',
        filename: `${shipmentConfirmationId}-labels.pdf`, mime: 'application/pdf', bytes: 17, note: `fba-labels: ${p.lines.reduce((n, l) => n + l.qty, 0) + physical.length} labels · ${Math.max(1, Math.ceil(physical.length / 2))} pages` })
    }
    if (p.shipState === 'RECEIVING' || p.shipState === 'CLOSED') {
      await proof(planId, 'CARRIER_PROOF', t(96), { shipmentId: shipmentConfirmationId, storageKey: `isr2/fba/${tag}/pod.svg`, url: photo('bag'), filename: 'ups-proof-of-delivery.svg', mime: 'image/svg+xml', bytes: 812 })
      await proof(planId, 'RECEIPT_EVIDENCE', t(150), { shipmentId: shipmentConfirmationId, storageKey: `isr2/fba/${tag}/receipt.svg`, url: photo('jacket'), filename: 'seller-central-receipt.svg', mime: 'image/svg+xml', bytes: 812 })
    }
  }
}
// The draft made from an approved proposal (source automation) points back at it.
if (approvedForDraft.proposalId) await q(`UPDATE "FbaAutomationProposal" SET "planId" = $2 WHERE id = $1`, [approvedForDraft.proposalId, planIds['draft-quantities']])

/* ── supply alerts (FB-6 / FB-7) ──────────────────────────────────────────────────────────────── */
const hookId = id.of('hook', 'ops')
await insert('NotificationWebhook', { id: hookId, userId: OWNER.id, label: 'Ops channel bridge (local, nothing listens)', url: 'http://127.0.0.1:9/isr2-supply-webhook',
  secretHash: 'isr2-seed-not-a-secret', secretPrefix: 'whsec_is', events: ['SUPPLY_STATUS'], isActive: true, consecutiveFails: 1, lastStatus: 500,
  lastError: 'HTTP 500 from the webhook', lastFiredAt: rome(14, 6, 12), createdAt: rome(1, 9, 0, 12), updatedAt: rome(14, 6, 12) })
const LEVELS = {
  OUT: { inApp: true, email: true, webhook: true, where: 'EITHER', roles: ['OWNER', 'OPS_MANAGER'], userIds: [] },
  CRITICAL: { inApp: true, email: true, webhook: true, where: 'EITHER', roles: ['OPS_MANAGER'], userIds: [OWNER.id] },
  LOW: { inApp: true, email: true, webhook: true, where: 'EITHER', roles: ['OPS_MANAGER'], userIds: [OWNER.id] },
  BACK_TO_OK: { inApp: true, email: false, webhook: true, where: 'EITHER', roles: ['OPS_MANAGER'], userIds: [OWNER.id] },
  OVER: { inApp: false, email: false, webhook: false, where: 'OWN', roles: ['OWNER'], userIds: [] },
}
await insert('SupplyAlertSetting', { id: id.of('supply', 'settings'), levels: LEVELS, soldWithinDays: 60, brands: [], quietHoursOn: true, quietFrom: '20:00', quietTo: '07:30',
  outIgnoresQuiet: true, timeZone: 'Europe/Rome', digestOn: true, digestAt: '07:30', digestDays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'], digestRoles: ['OWNER', 'OPS_MANAGER'],
  digestUserIds: [], digestEmails: ['buyer@isr2.example'], webhookId: hookId, seededAt: rome(1, 7, 30), updatedBy: OWNER.id, createdAt: rome(1, 7, 0), updatedAt: rome(10, 18, 20) })
const tally3 = { deliveries: {} as Record<string, number>, snoozes: 0 }
type Del = { sku: string | null; from?: string | null; level?: string | null; channel: string; status: string; at: Date; recipient?: string; kind?: string
  answerStatus?: number; answerMs?: number; error?: string; skipReason?: string; attempts?: number }
const deliveryIds = new Map<string, string>()
async function delivery(d: Del) {
  const day = romeDay(d.at)
  const productId = d.sku ? pid(d.sku) : null
  const kind = d.kind ?? 'LEVEL_CHANGE'
  const recipient = d.recipient ?? (d.channel === 'IN_APP' ? OWNER.id : d.channel === 'EMAIL' ? OWNER.email : hookId)
  const deliveryId = id.next('alert')
  if (d.channel === 'IN_APP' && d.sku && d.level) deliveryIds.set(`${d.sku}:${d.level}`, deliveryId)
  await insert('SupplyAlertDelivery', { id: deliveryId, kind, productId, sku: d.sku, fromLevel: d.from ?? null, level: d.level ?? null, channel: d.channel, recipient,
    eventId: null, dayKey: day, dedupeKey: kind === 'DIGEST' ? `digest:${day}` : `level:${productId}:${d.level}:${day}`, status: d.status, attempts: d.attempts ?? (d.status === 'WAITING' || d.status === 'SKIPPED' ? 0 : 1),
    answerStatus: d.answerStatus ?? null, answerMs: d.answerMs ?? null, error: d.error ?? null, skipReason: d.skipReason ?? null,
    sentAt: d.status === 'SENT' ? new Date(d.at.getTime() + 4_000) : null, createdAt: d.at, updatedAt: d.at })
  bump(tally3.deliveries, d.status)
}
const DELIVERIES: Del[] = [
  // GALE-JKT-BLK-M went Out this morning: in-app + e-mail sent, the webhook failed three times.
  { sku: 'GALE-JKT-BLK-M', from: 'CRITICAL', level: 'OUT', channel: 'IN_APP', status: 'SENT', at: rome(14, 6, 12) },
  { sku: 'GALE-JKT-BLK-M', from: 'CRITICAL', level: 'OUT', channel: 'EMAIL', status: 'SENT', at: rome(14, 6, 12) },
  { sku: 'GALE-JKT-BLK-M', from: 'CRITICAL', level: 'OUT', channel: 'WEBHOOK', status: 'FAILED', at: rome(14, 6, 12), attempts: 3, answerStatus: 500, answerMs: 1_204, error: 'HTTP 500 from the webhook (3 tries)' },
  { sku: 'XAVIA-HLM-WHT-M', from: 'LOW', level: 'CRITICAL', channel: 'IN_APP', status: 'SENT', at: rome(14, 9, 3) },
  { sku: 'XAVIA-HLM-WHT-M', from: 'LOW', level: 'CRITICAL', channel: 'EMAIL', status: 'SENT', at: rome(14, 9, 3) },
  { sku: 'XAVIA-HLM-WHT-M', from: 'LOW', level: 'CRITICAL', channel: 'WEBHOOK', status: 'SENT', at: rome(14, 9, 3), answerStatus: 200, answerMs: 184 },
  // AIREON-PNT-GRY-32 went Low at 22:10 last night: in-app at once, e-mail + webhook wait for the end of quiet hours.
  { sku: 'AIREON-PNT-GRY-32', from: 'OK', level: 'LOW', channel: 'IN_APP', status: 'SENT', at: rome(13, 22, 10) },
  { sku: 'AIREON-PNT-GRY-32', from: 'OK', level: 'LOW', channel: 'EMAIL', status: 'WAITING', at: rome(13, 22, 10), skipReason: 'quiet hours' },
  { sku: 'AIREON-PNT-GRY-32', from: 'OK', level: 'LOW', channel: 'WEBHOOK', status: 'WAITING', at: rome(13, 22, 10), skipReason: 'quiet hours' },
  // Snoozed: MOSS-BOOT-BRN-43 Low → skipped for the owner.
  { sku: 'MOSS-BOOT-BRN-43', from: 'OK', level: 'LOW', channel: 'IN_APP', status: 'SKIPPED', at: rome(14, 8, 40), skipReason: 'snoozed' },
  { sku: 'MOSS-BOOT-BRN-43', from: 'OK', level: 'LOW', channel: 'WEBHOOK', status: 'SENT', at: rome(14, 8, 40), answerStatus: 200, answerMs: 201 },
  { sku: 'GALE-JKT-BLK-L', from: 'LOW', level: 'BACK_TO_OK', channel: 'IN_APP', status: 'SENT', at: rome(14, 7, 55) },
  { sku: 'GALE-JKT-BLK-L', from: 'LOW', level: 'BACK_TO_OK', channel: 'WEBHOOK', status: 'SENT', at: rome(14, 7, 55), answerStatus: 204, answerMs: 96 },
  { sku: null, kind: 'DIGEST', channel: 'EMAIL', status: 'SENT', at: rome(14, 7, 30), recipient: OWNER.email },
  { sku: null, kind: 'DIGEST', channel: 'EMAIL', status: 'SENT', at: rome(14, 7, 30), recipient: 'buyer@isr2.example' },
  // Earlier days (the "Sent" list).
  { sku: 'XAVIA-GLV-BLK-M', from: 'LOW', level: 'CRITICAL', channel: 'IN_APP', status: 'SENT', at: rome(12, 11, 20) },
  { sku: 'XAVIA-GLV-BLK-M', from: 'LOW', level: 'CRITICAL', channel: 'EMAIL', status: 'SENT', at: rome(12, 11, 20) },
  { sku: 'AIREON-HLM-BLK-62', from: 'CRITICAL', level: 'OUT', channel: 'IN_APP', status: 'SENT', at: rome(11, 15, 2) },
  { sku: 'AIREON-HLM-BLK-62', from: 'CRITICAL', level: 'OUT', channel: 'EMAIL', status: 'SENT', at: rome(11, 15, 2) },
  { sku: null, kind: 'DIGEST', channel: 'EMAIL', status: 'SENT', at: rome(12, 7, 30), recipient: OWNER.email },
]
for (const d of DELIVERIES) await delivery(d)
for (const [sku, mode, until, level] of [
  ['MOSS-BOOT-BRN-43', 'UNTIL', rome(17, 8, 40), 'LOW'],
  ['XAVIA-GLV-BLK-M', 'LEVEL_CHANGE', null, 'CRITICAL'],
  ['MOSS-KEY-OLV', 'MUTE', null, 'OUT'],
] as const) {
  await insert('SupplyAlertSnooze', { id: id.of('snooze', sku), userId: OWNER.id, productId: pid(sku), mode, until, levelAtSnooze: level, createdAt: rome(14, 8, 30), updatedAt: rome(14, 8, 30) })
  tally3.snoozes++
}

/* ── the bell (FW-4, X14): the in-app rows the sender writes for the sent IN_APP deliveries, same shape ──────────
 * (services/supply/supply-alert-sender.service.ts: type 'supply-level', meta deliveryId/sku/productId/from/to/level/
 * change/nextPage/nextWords/eventId/at) + one 'supply-alert-webhook-failed' (tellWebhookFailed). One read (back to OK),
 * one snoozed SKU (XAVIA-GLV-BLK-M, snooze LEVEL_CHANGE above). */
const WORDS: Record<string, string> = { OUT: 'Out', CRITICAL: 'Critical', LOW: 'Low', OK: 'OK', OVER: 'Over' }
const BELL = [
  { sku: 'GALE-JKT-BLK-M', name: 'GALE jacket black M', from: 'CRITICAL', level: 'OUT', to: 'OUT', page: 'replenishment', next: 'PO-2662 lands 19 Dec · reorder more', detail: 'Own 0 sellable · Amazon 4 d (Critical)', at: rome(14, 6, 12), read: null },
  { sku: 'XAVIA-HLM-WHT-M', name: 'XAVIA helmet white M', from: 'LOW', level: 'CRITICAL', to: 'CRITICAL', page: 'outbound', next: 'Send 12 to Amazon', detail: 'Own 18 sellable · Amazon 3 d (Critical)', at: rome(14, 9, 3), read: null },
  { sku: 'AIREON-PNT-GRY-32', name: 'AIREON pants grey 32', from: 'OK', level: 'LOW', to: 'LOW', page: 'replenishment', next: 'Reorder 24 from the supplier', detail: 'Own 6 sellable · 9 d (Low)', at: rome(13, 22, 10), read: null },
  { sku: 'GALE-JKT-BLK-L', name: 'GALE jacket black L', from: 'LOW', level: 'BACK_TO_OK', to: 'OK', page: 'stock', next: 'Nothing to do', detail: 'Own 31 sellable · 40 d (OK)', at: rome(14, 7, 55), read: rome(14, 8, 2) },
  { sku: 'XAVIA-GLV-BLK-M', name: 'XAVIA gloves black M', from: 'LOW', level: 'CRITICAL', to: 'CRITICAL', page: 'inbound', next: 'Receive the open arrival', detail: 'Own 2 sellable · 2 d (Critical)', at: rome(12, 11, 20), read: null },
] as const
const SEV: Record<string, string> = { OUT: 'danger', CRITICAL: 'danger', LOW: 'warn', BACK_TO_OK: 'success', OVER: 'info' }
const TITLE: Record<string, (n: string) => string> = { OUT: (n) => `${n} is out`, CRITICAL: (n) => `${n} is critical`, LOW: (n) => `${n} is low`, BACK_TO_OK: (n) => `${n} is back to OK` }
const HREF: Record<string, (sku: string, productId: string) => string> = {
  replenishment: (sku) => `/fulfillment/replenishment?sku=${encodeURIComponent(sku)}`, inbound: (sku) => `/fulfillment/inbound?sku=${encodeURIComponent(sku)}`,
  stock: (_s, productId) => `/fulfillment/stock?product=${encodeURIComponent(productId)}`, outbound: (sku) => `/fulfillment/outbound/fba?sku=${encodeURIComponent(sku)}`,
}
let bell = 0
for (const b of BELL) {
  const productId = pid(b.sku)
  const name = ((await q(`SELECT name FROM "Product" WHERE id = $1`, [productId])).rows[0]?.name as string | undefined)?.trim() || b.sku
  const change = `${WORDS[b.from]} → ${b.level === 'BACK_TO_OK' ? WORDS[b.to] : WORDS[b.level]}`
  await insert('Notification', { id: id.of('notif', b.sku), userId: OWNER.id, type: 'supply-level', severity: SEV[b.level], title: TITLE[b.level](name),
    body: `${b.detail}. Next: ${b.next}`, entityType: 'Product', entityId: productId, href: HREF[b.page](b.sku, productId),
    meta: { deliveryId: deliveryIds.get(`${b.sku}:${b.level}`) ?? null, sku: b.sku, productId, from: b.from, to: b.to, level: b.level, change, nextPage: b.page, nextWords: b.next, eventId: null, at: b.at.toISOString() },
    readAt: b.read, createdAt: b.at })
  bell++
}
await insert('Notification', { id: id.of('notif', 'webhook-failed'), userId: OWNER.id, type: 'supply-alert-webhook-failed', severity: 'danger',
  title: 'The low-stock webhook answered 500', body: 'Nexus tried 3 times and stopped. In-app and e-mail still work. Last answer: HTTP 500 from the webhook (3 tries)',
  entityType: 'NotificationWebhook', entityId: hookId, href: '/settings/notifications', meta: { label: 'Ops channel bridge (local, nothing listens)', attempts: 3, answerStatus: 500 },
  readAt: null, createdAt: rome(14, 6, 13) })
bell++

/* ── business B: its own FBA rows (the brand wall) ─────────────────────────────────────────────── */
const bIds: Record<string, string> = {}
await asB(async () => {
  const bp = bProducts[0]
  const bp2 = bProducts[1] ?? bProducts[0]
  const bLoc = 'isr2_fba_b_loc_main'
  await insertB('StockLocation', { id: bLoc, type: 'WAREHOUSE', code: 'B-MAIN', name: 'Business B main warehouse', isActive: true, servesMarketplaces: ['IT'], updatedAt: new Date() })
  await insertB('AutomationSwitch', { id: 'isr2_fba_b_switch', key: 'fba-send', mode: 'PROPOSE', reason: 'Business B tries Propose', setBy: `user:${bOwner?.id ?? 'b'}`, setAt: rome(5, 9, 0) })
  await insertB('FbaMarketSetting', { id: 'isr2_fba_b_market_it', marketplace: 'IT', partneredTermsAcceptedAt: rome(4, 9, 0), partneredTermsAcceptedBy: bOwner?.id ?? null,
    palletPcpConfirmed: false, boxContentMode: 'API', capacity: { [THIS_MONTH]: { m3ByType: { STANDARD: 2.5 }, enteredAt: iso(rome(4, 9, 0)), enteredBy: bOwner?.id ?? null } }, updatedBy: bOwner?.id ?? null })
  await purge('FbaAutomationRule', `"workspaceId" = $1 AND name = 'B · IT smoke products'`, [B])
  const rule: Rule = { key: 'b_it', name: 'B · IT smoke products', market: 'IT', level: 'PROPOSE', scope: 'BUSINESS', froms: [bLoc], id: 'isr2_fba_b_rule_it' }
  await insertB('FbaAutomationRule', { id: rule.id, name: rule.name, level: 'PROPOSE', scope: 'BUSINESS', market: 'IT', fromLocationIds: [bLoc], brands: [], productTypes: [], productIds: [],
    trigger: { reorderPoint: true, unitsAtOrBelow: null, coverAtOrBelowDays: null }, limits: {}, createdBy: bOwner?.email ?? 'b-owner', createdAt: rome(5, 9, 0), updatedAt: rome(5, 9, 0) })
  const at = rome(14, 2, 30)
  await insertB('FbaAutomationRun', { id: 'isr2_fba_b_run_1', ruleId: rule.id, kind: 'SCHEDULED', level: 'PROPOSE', runDay: dayDate(at), dedupeKey: `sched:${rule.id}:${romeDay(at)}`,
    status: 'DONE', settings: SETTINGS, counts: { looked: 2, due: 1, proposed: 1, skipped: 0, capped: 0, inDraft: 0, belowMin: 0, units: 10, proposals: 1 },
    dataAges: { fbaStockAt: iso(new Date(at.getTime() - 2 * 3_600_000)) }, fbaSyncAt: new Date(at.getTime() - 2 * 3_600_000), startedAt: at, finishedAt: new Date(at.getTime() + 20_000) })
  const line: Line = { productId: bp.id, sku: bp.sku, cases: [], looseUnits: 10, units: 10, snapshotId: null, skipped: false, proposedUnits: 10, cap: null }
  const r = await storeCard({ rule, runId: 'isr2_fba_b_run_1', at, from: bLoc, lines: [line], snaps: [], status: 'PENDING', ws: B, month: 0, businessLimits: FBA_AUTO_LIMIT_DEFAULTS,
    f: { estimateCents: 2_400, boxes: 1, facts: { market: { termsAccepted: true, palletConfirmed: false, boxContentMode: 'API', capacity: { month: THIS_MONTH, stale: false, staleDays: 10 } }, noFnsku: [bp.sku] } } })
  bIds.proposal = r.proposalId; bIds.decision = r.decisionId ?? ''; bIds.primary = r.primary ?? ''
  for (const [key, status] of [['draft', 'DRAFT'], ['shipped', 'SHIPPED']] as const) {
    const planId = `isr2_fba_b_plan_${key}`
    bIds[`plan_${key}`] = planId
    await insertB('FbaInboundPlanV2', { id: planId, planId: status === 'DRAFT' ? null : 'wfisr2bshipped', name: `B · IT · ${key}`, status, currentStep: status === 'DRAFT' ? 'CREATE' : 'TRACKING',
      shipmentIds: [], createdBy: bOwner?.email ?? 'b-owner', marketplaceId: MARKET_ID.IT, sourceLocationId: bLoc, mixedBox: MIXED_BOX_DEFAULT, source: 'matrix', steps: [],
      createdAt: rome(status === 'DRAFT' ? 14 : 9, 9, 0), updatedAt: rome(status === 'DRAFT' ? 14 : 10, 9, 0) })
    await insertB('FbaInboundPlanLine', { id: `${planId}_l1`, planRowId: planId, productId: (status === 'DRAFT' ? bp : bp2).id, quantity: 6, caseCounts: [], looseUnits: 6,
      msku: status === 'DRAFT' ? null : (bp2.sku), prepOwner: status === 'DRAFT' ? null : 'SELLER', labelOwner: status === 'DRAFT' ? null : 'SELLER', shippedQuantity: status === 'DRAFT' ? 0 : 6 })
    if (status === 'SHIPPED') {
      await insertB('FBAShipment', { id: 'isr2_fba_b_ship_1', shipmentId: 'FBA15ISR2B01', name: 'B shipped', status: 'IN_TRANSIT', destinationFC: 'MXP5', planRowId: planId,
        amazonShipmentId: 'sh-isr2-b01', sourceLocationId: bLoc, shippedAt: rome(10, 15, 0), shippedBy: bOwner?.email ?? 'b-owner', amazonStatus: 'IN_TRANSIT', amazonStatusAt: rome(11, 9, 0) })
      await insertB('FBAShipmentItem', { id: 'isr2_fba_b_shipitem_1', shipmentId: 'isr2_fba_b_ship_1', productId: bp2.id, quantitySent: 6, quantityReceived: 0, msku: bp2.sku })
    }
  }
  await insertB('SupplyAlertSetting', { id: 'isr2_fba_b_supply_settings', levels: {}, quietHoursOn: false, digestOn: false, seededAt: rome(5, 9, 0), updatedBy: bOwner?.id ?? null })
  await insertB('SupplyAlertDelivery', { id: 'isr2_fba_b_alert_1', kind: 'LEVEL_CHANGE', productId: bp.id, sku: bp.sku, fromLevel: 'OK', level: 'LOW', channel: 'IN_APP',
    recipient: bOwner?.id ?? '', dayKey: romeDay(rome(14, 8, 0)), dedupeKey: `level:${bp.id}:LOW:${romeDay(rome(14, 8, 0))}`, status: 'SENT', attempts: 1, sentAt: rome(14, 8, 0), createdAt: rome(14, 8, 0) })
})
// Business B's rows are not this business's: out of `rows` (prove P5 counts rows in the seed's business by prefix).
for (const [t, n] of bRows) {
  const left = (inserted.get(t) ?? 0) - n
  if (left > 0) inserted.set(t, left); else inserted.delete(t)
}

/* ── the counts ───────────────────────────────────────────────────────────────────────────────── */
const exceptionCards = CARDS.filter((c) => !['CAPPED', 'OBSERVED'].includes(c.code))
// `finish` types the four ISR parts; 'fba' is this seed's part (NEED S: add it to lib.mts' union and prove-rows PREFIX).
await finish('fba', {
  rules: RULES.length, rulesByMarket: Object.fromEntries(['IT', 'DE', 'ES'].map((m) => [m, RULES.filter((r) => r.market === m).length])),
  rulesByLevel: Object.fromEntries(['OFF', 'OBSERVE', 'PROPOSE', 'AUTO'].map((l) => [l, RULES.filter((r) => r.level === l).length])),
  nights: 30, runs: tally.runs, runsByStatus: tally.runsByStatus, snapshots: tally.snapshots, proposals: tally.proposals, decisions: tally.decisions,
  needsYou: exceptionCards.length, exceptionCodes: exceptionCards.map((c) => c.code).sort((a, b) => FBA_EXCEPTION_CODES.indexOf(a as never) - FBA_EXCEPTION_CODES.indexOf(b as never)),
  monthToDateCents: month, plans: PLANS.length, planStatuses: tally2.plans, packedBoxes: tally2.packedBoxes, proofFiles: tally2.proofs, shipments: tally2.shipments,
  marketSettings: Object.keys(MARKETS).length, casePacks: CASE_PACKS.length, supplyDeliveries: tally3.deliveries, snoozes: tally3.snoozes, bell,
  businessB: Object.fromEntries(bRows),
}, {
  ruleIds: Object.fromEntries(RULES.map((r) => [r.key, r.id])), planIds, voidableUntil: voidUntil,
  cards: Object.fromEntries(Object.entries(lastNight).map(([code, r]) => [code, { proposalId: r.proposalId, decisionId: r.decisionId, verdict: r.verdict, primary: r.primary }])),
  cappedStory: { sku: 'GALE-JKT-BLK-M', proposalId: lastNight.CAPPED?.proposalId, refill: REFILL },
  webhookId: hookId, businessB: { workspace: B, ...bIds },
})
