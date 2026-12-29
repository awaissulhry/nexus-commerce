import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCompliance } from '../../../../../../packages/factory-db/seed/compliance'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * owr-ov-fmig — the receipt's stops passed with a reason (design/finish-audit-2026-12-03 BLOCKS F16, F20, F39; the Owner
 * 2026-12-04: "in manufacturing, everything should be able to be overridden") on the local stack: a throwaway PostgreSQL 17
 * from the migrations (row-level security and the owr_ov_f_overrides_guards triggers are real), the factory-db seeds up to
 * production and compliance, the app's real routes with test sessions. Each act: refused without the code (409
 * `override/<CODE>`; without the right as today), done with a reason (the audit's `after.overridden` and reason), and a hard
 * neighbour still refused. Purchase orders to the seeded supplier P2 are made up here, SENT, without a contact. Every name,
 * number and price is made up. Run with `node scripts/factory/run-pg-tests.mjs receipts/receive-overrides`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'receive-overrides'
const idOf = (key: string) => seedUuid(NS, key)
const A = {
  tenant: idOf('tenant'),
  actor: idOf('actor'),
  companyA: idOf('company:A'),
  siteA1: idOf('site:A1'),
  supplier: idOf('party:P2'),
  leather: idOf('product:item:leather'),
  lining: idOf('product:item:lining'),
  protector: idOf('product:item:protector'),
  leatherBLK: idOf('product:item-colour:leather:BLK'),
  leatherRED: idOf('product:item-colour:leather:RED'),
  liningGRY: idOf('product:item-colour:lining:GRY'),
  quarantine: idOf('inventory:location:A1-QUA'),
  certificate: idOf('compliance:certificate:PRO-300'),
}
/** A made-up lining of another article, in metres as the seeded one (F20). */
const otherLining = newId()

const RECEIVE: Permission[] = ['inventory.receive', 'inventory.stock.view', 'money.cost']
const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const office = (permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant(permissions)] })
const SESSIONS: Record<string, SessionContext> = {
  /** Receives goods (F14 and F39 are passed by whoever receives). */
  receiver: office(RECEIVE),
  /** Receives, and holds inventory.receive.override (F16, F20). */
  overrider: office([...RECEIVE, 'inventory.receive.override']),
  buyer: office(['purchasing.view', 'purchasing.manage', 'purchasing.send']),
}
const REASON = 'Agreed by phone with the supplier: we keep the goods'

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await admin<T>(sql, values))[0]!
const run = randomBytes(4).toString('hex')
let counter = 0
const freshKey = () => `rov-${run}-${++counter}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'POST' ? { 'idempotency-key': freshKey() } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function refused(session: string, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, 'POST', url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}
const receive = (session: string, body: Json, status = 201) => ok(session, 'POST', '/inventory/receipts', body, status)
const refuseReceipt = (session: string, body: Json, status = 409) => refused(session, '/inventory/receipts', body, status)
const override = (...codes: string[]) => ({ reason: REASON, codes })
const orderOf = (id: string) => one<{ status: string; version: number }>('SELECT status::text AS status, version FROM "PurchaseOrder" WHERE id = $1', [id])
/** The newest audit row of an action on a record. */
const auditOf = (recordId: string, action: string) => one<{ after: Json; reason: string | null }>(`SELECT after, reason FROM "AuditLog" WHERE "recordId" = $1 AND action = $2 ORDER BY at DESC, id DESC LIMIT 1`, [recordId, action])

// ---- made-up purchase orders ---------------------------------------------------------------------------------------------------

interface LineSpec {
  readonly itemId: string
  readonly colourId: string | null
  readonly quantity: string
  readonly uom: string
  readonly certificateId?: string
  /** Leather: the line says it needs the chromium VI evidence (the database's rule). */
  readonly requiresCrViTest?: boolean
}
let orders = 0
/** A purchase order of company A for site A1 to the supplier P2, SENT, without a contact. */
async function makeOrder(lines: readonly LineSpec[]): Promise<{ id: string; number: string; lines: string[] }> {
  const id = newId()
  const number = `OV-PO-${run}-${++orders}`
  await admin(`INSERT INTO "PurchaseOrder" (id, "tenantId", "companyId", "siteId", number, "partyId", "orderDate", "createdById") VALUES ($1, $2, $3, $4, $5, $6, current_date, $7)`, [id, A.tenant, A.companyA, A.siteA1, number, A.supplier, A.actor])
  const lineIds: string[] = []
  let total = 0
  for (const [index, line] of lines.entries()) {
    const lineId = newId()
    lineIds.push(lineId)
    const amount = Number(line.quantity) * 200
    total += amount
    await admin(
      `INSERT INTO "PurchaseOrderLine" (id, "tenantId", "purchaseOrderId", "partyId", "siteId", seq, "itemId", "itemColourId", quantity, uom, "baseQuantity", "unitPrice", "netAmount", "needDate", "certificateId", "requiresCrViTest")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::"Uom", $9, 2, $11, current_date + 20, $12, $13)`,
      [lineId, A.tenant, id, A.supplier, A.siteA1, (index + 1) * 10, line.itemId, line.colourId, line.quantity, line.uom, amount, line.certificateId ?? null, line.requiresCrViTest ?? false],
    )
  }
  await admin(`UPDATE "PurchaseOrder" SET status = 'SENT', "sentAt" = now(), "sentById" = $2, "netAmount" = $3, version = 2 WHERE id = $1`, [id, A.actor, total])
  return { id, number, lines: lineIds }
}
const liningLine = (quantity: string): LineSpec => ({ itemId: A.lining, colourId: A.liningGRY, quantity, uom: 'M' })
const lots = (...quantities: string[]) => quantities.map((quantity) => ({ quantity }))

beforeAll(async () => {
  db = await migratedDatabase('receive_overrides')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 10 } })
  await seedCore({ db: database, namespace: NS })
  await seedProduction({ db: database, namespace: NS })
  await seedNumbering({ db: database, namespace: NS })
  await seedCompliance({ db: database, namespace: NS })
  const columns = (await admin<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'Item' AND column_name NOT IN ('id', 'code', 'name')`)).map((row) => `"${row.column_name}"`)
  await admin(`INSERT INTO "Item" (id, code, name, ${columns.join(', ')}) SELECT $1, 'TEST-LIN-300', 'Test lining, another article', ${columns.join(', ')} FROM "Item" WHERE id = $2`, [otherLining, A.lining])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
})

describe('F16 — goods against an order received in full, closed or declined, or a line ended', () => {
  it('RECEIVED: without the right refused as today; with it, 409 override/RECEIVE_ORDER_RECEIVED, then received with a reason (the order stays RECEIVED)', async () => {
    const order = await makeOrder([liningLine('100')])
    expect((await receive('receiver', { purchaseOrderId: order.id, lines: [{ purchaseOrderLineId: order.lines[0], lots: lots('100') }] })).receipt.purchaseOrder.status).toBe('RECEIVED')
    const extra = { purchaseOrderId: order.id, lines: [{ purchaseOrderLineId: order.lines[0], differenceReason: 'Ten metres more for the samples', lots: lots('10') }] }
    const today = await refuseReceipt('receiver', extra)
    expect(today).toMatchObject({ code: 'invalid_state', message: 'The order is received in full: record extra goods against a new order (or reverse a wrong receipt first).' })
    const asked = await refuseReceipt('overrider', extra)
    expect(asked).toMatchObject({ code: 'conflict', message: today.message, issues: [{ path: 'override/RECEIVE_ORDER_RECEIVED', message: today.message }] })
    // A reason under three characters passes nothing.
    expect((await refuseReceipt('overrider', { ...extra, override: { reason: 'ok', codes: ['RECEIVE_ORDER_RECEIVED'] } }, 400)).code).toBe('validation_failed')
    const done = await receive('overrider', { ...extra, override: override('RECEIVE_ORDER_RECEIVED') })
    expect(done.receipt).toMatchObject({ status: 'POSTED', purchaseOrder: { status: 'RECEIVED' } })
    const audit = await auditOf(done.receipt.id, 'inventory.receive')
    expect(audit.after.overridden).toEqual({ codes: ['RECEIVE_ORDER_RECEIVED'], reason: REASON })
    expect(audit.reason).toBe('Ten metres more for the samples')
    expect((await orderOf(order.id)).status).toBe('RECEIVED')
  })

  it('DECLINED and CLOSED take goods with a reason and keep their state; a CANCELLED order never, even with a code', async () => {
    const declined = await makeOrder([liningLine('50')])
    await admin(`UPDATE "PurchaseOrder" SET status = 'DECLINED', "declinedAt" = now(), "declineReason" = 'No stock this season' WHERE id = $1`, [declined.id])
    const body = { purchaseOrderId: declined.id, lines: [{ purchaseOrderLineId: declined.lines[0], lots: lots('20') }] }
    expect((await refuseReceipt('overrider', body)).issues).toEqual([{ path: 'override/RECEIVE_ORDER_DECLINED', message: 'The supplier declined the order: change it and send it again, or cancel it.', words: { en: 'The supplier declined the order: change it and send it again, or cancel it.', it: 'Il fornitore ha rifiutato l’ordine: cambialo e mandalo di nuovo, oppure annullalo.' } }])
    const taken = await receive('overrider', { ...body, override: override('RECEIVE_ORDER_DECLINED') })
    expect(taken.receipt.purchaseOrder.status).toBe('DECLINED')
    // An order goods came against is never cancelled (the server, and the database's new rule).
    expect((await refused('buyer', `/purchasing/orders/${declined.id}/cancel`, { version: (await orderOf(declined.id)).version, reason: 'Not needed any more' }, 409)).message).toMatch(/Goods were received against this order/)
    await expect(admin(`UPDATE "PurchaseOrder" SET status = 'CANCELLED', "cancelledAt" = now(), "cancelReason" = 'x' WHERE id = $1`, [declined.id])).rejects.toThrow(/it is never cancelled: close the rest short/)

    const closed = await makeOrder([liningLine('30')])
    await receive('receiver', { purchaseOrderId: closed.id, lines: [{ purchaseOrderLineId: closed.lines[0], lots: lots('30') }] })
    await admin(`UPDATE "PurchaseOrder" SET status = 'CLOSED', "closedAt" = now() WHERE id = $1`, [closed.id])
    const late = { purchaseOrderId: closed.id, lines: [{ purchaseOrderLineId: closed.lines[0], differenceReason: 'Came late', lots: lots('3') }] }
    expect((await refuseReceipt('overrider', late)).issues[0].path).toBe('override/RECEIVE_ORDER_CLOSED')
    expect((await receive('overrider', { ...late, override: override('RECEIVE_ORDER_CLOSED') })).receipt.purchaseOrder.status).toBe('CLOSED')

    const cancelled = await makeOrder([liningLine('40')])
    expect((await ok('buyer', 'POST', `/purchasing/orders/${cancelled.id}/cancel`, { version: (await orderOf(cancelled.id)).version, reason: 'Not needed any more' })).order.status).toBe('CANCELLED')
    const never = await refuseReceipt('overrider', { purchaseOrderId: cancelled.id, lines: [{ purchaseOrderLineId: cancelled.lines[0], lots: lots('40') }], override: override('RECEIVE_ORDER_CANCELLED') })
    expect(never).toMatchObject({ code: 'invalid_state', message: 'The order is cancelled: no goods are received against it.' })
  })

  it('a line closed short takes goods with RECEIVE_LINE_ENDED and stays closed short; without the right refused as today; another order’s line never', async () => {
    const order = await makeOrder([liningLine('100'), { itemId: A.protector, colourId: null, quantity: '10', uom: 'PCS' }])
    await receive('receiver', { purchaseOrderId: order.id, lines: [{ purchaseOrderLineId: order.lines[0], lots: lots('40') }] })
    await ok('buyer', 'POST', `/purchasing/orders/${order.id}/lines/close-short`, { version: (await orderOf(order.id)).version, lineIds: [order.lines[0]], reason: 'The rest will not come' })
    const more = { purchaseOrderId: order.id, lines: [{ purchaseOrderLineId: order.lines[0], lots: lots('20') }] }
    const words = 'Order line 10 was closed short: it receives nothing more. Record extra goods against a new order.'
    expect(await refuseReceipt('receiver', more, 400)).toMatchObject({ code: 'validation_failed', message: words, issues: [{ path: 'body/lines/0/purchaseOrderLineId', message: words }] })
    expect((await refuseReceipt('overrider', more)).issues).toEqual([{ path: 'override/RECEIVE_LINE_ENDED', message: words, words: { en: 'Order line 10 was closed short: it receives nothing more. Record extra goods against a new order.', it: 'La riga 10 dell’ordine è chiusa prima della fine: non riceve altro. Registra la merce in più su un ordine nuovo.' } }])
    const taken = await receive('overrider', { ...more, override: override('RECEIVE_LINE_ENDED') })
    expect((await auditOf(taken.receipt.id, 'inventory.receive')).after.overridden).toEqual({ codes: ['RECEIVE_LINE_ENDED'], reason: REASON })
    expect(await one('SELECT "closedShortAt" IS NOT NULL AS ended FROM "PurchaseOrderLine" WHERE id = $1', [order.lines[0]])).toEqual({ ended: true })
    const other = await makeOrder([liningLine('10')])
    const elsewhere = await refuseReceipt('overrider', { purchaseOrderId: other.id, lines: [{ purchaseOrderLineId: order.lines[0], lots: lots('5') }], override: override('RECEIVE_LINE_ENDED') }, 400)
    expect(elsewhere.issues).toMatchObject([{ path: 'body/lines/0/purchaseOrderLineId', message: 'Not a line of this purchase order.' }])
  })
})

describe('F20 — another colour or another article against an order line, as its substitute', () => {
  it('another colour: 409 override/RECEIVE_OTHER_COLOUR; with a reason the receipt line and the lot are of the colour that came; the buyer reads it on the order', async () => {
    const order = await makeOrder([{ itemId: A.leather, colourId: A.leatherBLK, quantity: '100', uom: 'FT2', requiresCrViTest: true }])
    const body = { purchaseOrderId: order.id, lines: [{ purchaseOrderLineId: order.lines[0], itemColourId: A.leatherRED, lots: [{ dyeBatch: 'OV-RED-1', hides: [{ supplierCode: 'OV-1', area: '50' }, { supplierCode: 'OV-2', area: '48' }] }] }] }
    const words = 'Line 10 (SEED-LEA-100 BLK): the goods came in colour RED, not the order line\'s BLK: received against the line only as a substitute, with a reason.'
    expect(await refuseReceipt('receiver', body, 400)).toMatchObject({ issues: [{ path: 'body/lines/0/itemId', message: words }] })
    expect((await refuseReceipt('overrider', body)).issues).toEqual([{ path: 'override/RECEIVE_OTHER_COLOUR', message: words, words: { en: "Line 10 (SEED-LEA-100 BLK): the goods came in colour RED, not the order line's BLK: received against the line only as a substitute, with a reason.", it: 'Riga 10 (SEED-LEA-100 BLK): la merce è arrivata nel colore RED, non BLK come nella riga dell’ordine: si riceve sulla riga solo come sostituto, con un motivo.' } }])
    const taken = await receive('overrider', { ...body, override: override('RECEIVE_OTHER_COLOUR') })
    const receiptLine = await one('SELECT id, "itemId", "itemColourId" FROM "GoodsReceiptLine" WHERE "receiptId" = $1', [taken.receipt.id])
    expect(receiptLine).toMatchObject({ itemId: A.leather, itemColourId: A.leatherRED })
    expect(await one('SELECT "itemColourId" FROM "Lot" WHERE "receiptLineId" = $1', [receiptLine.id])).toEqual({ itemColourId: A.leatherRED })
    const told = await auditOf(order.id, 'purchasing.receivedSubstitute')
    expect(told.after).toMatchObject({ receiptId: taken.receipt.id, lines: [{ seq: 10, ordered: { itemId: A.leather, itemColourId: A.leatherBLK }, came: { itemId: A.leather, itemColourId: A.leatherRED } }] })
    expect(told.reason).toBe(REASON)
  })

  it('another article of the line’s base unit: RECEIVE_OTHER_ARTICLE, without the line’s variant; another base unit never', async () => {
    const order = await makeOrder([liningLine('100')])
    const body = { purchaseOrderId: order.id, lines: [{ purchaseOrderLineId: order.lines[0], itemId: otherLining, lots: lots('60') }] }
    expect((await refuseReceipt('overrider', body)).issues[0].path).toBe('override/RECEIVE_OTHER_ARTICLE')
    const taken = await receive('overrider', { ...body, override: override('RECEIVE_OTHER_ARTICLE') })
    const receiptLine = await one('SELECT id, "itemId", "itemColourId", "baseQuantity"::text AS base FROM "GoodsReceiptLine" WHERE "receiptId" = $1', [taken.receipt.id])
    expect(receiptLine).toMatchObject({ itemId: otherLining, itemColourId: null, base: '60.0000' })
    expect(await one('SELECT "itemId", "variantCode" FROM "Lot" WHERE "receiptLineId" = $1', [receiptLine.id])).toEqual({ itemId: otherLining, variantCode: null })
    // Counted against the line: 60 of 100 m came, the order is partly received.
    expect((await orderOf(order.id)).status).toBe('PARTLY_RECEIVED')
    const unit = await refuseReceipt('overrider', { purchaseOrderId: order.id, lines: [{ purchaseOrderLineId: order.lines[0], itemId: A.protector, lots: lots('5') }], override: override('RECEIVE_OTHER_ARTICLE') }, 400)
    expect(unit.issues).toMatchObject([{ path: 'body/lines/0/itemId', message: "SEED-PRO-300 is counted in pcs and the order line's SEED-LIN-200 in m: receive it apart, as goods without a purchase order." }])
  })
})

describe('F39 — a PPE line whose certificate no longer holds, of a material not received by lot', () => {
  it('409 override/PPE_CERTIFICATE_NOT_BY_LOT; with a reason the goods go to the quarantine place, which is blocked after the move; a second goes into the still-blocked place with LOCATION_BLOCKED (owr-ov-fweb), never while a count blocks it', async () => {
    // The protector bought untracked (made up for the test), its certificate suspended by the notified body after the send.
    await admin(`UPDATE "Item" SET tracking = 'NONE' WHERE id = $1`, [A.protector])
    const order = await makeOrder([{ itemId: A.protector, colourId: null, quantity: '48', uom: 'PCS', certificateId: A.certificate }])
    await admin(`UPDATE "Certificate" SET status = 'SUSPENDED', "statusReason" = 'Made-up suspension for the test', "statusChangedAt" = now() WHERE id = $1`, [A.certificate])
    const body = { purchaseOrderId: order.id, lines: [{ purchaseOrderLineId: order.lines[0], quantity: '24' }] }
    const asked = await refuseReceipt('receiver', body)
    expect(asked.issues).toEqual([{ path: 'override/PPE_CERTIFICATE_NOT_BY_LOT', message: expect.stringMatching(/is suspended by the notified body\..* not received by lot, so it cannot wait in quarantine as a lot: receive it into the quarantine place, which is blocked until quality has checked it/), words: { en: 'Certificate SEED-CERT-0002 (EN 1621-1:2012) is suspended by the notified body. The order named it for these protectors: check them against a certificate that holds before they are released. The material is not received by lot, so it cannot wait in quarantine as a lot: receive it into the quarantine place, which is blocked until quality has checked it (with a reason), or ask quality before receiving it.', it: 'Il certificato SEED-CERT-0002 (EN 1621-1:2012) è sospeso dall’organismo notificato. L’ordine lo indicava per queste protezioni: controllale con un certificato valido prima di rilasciarle. Il materiale non si riceve per lotto, quindi non può aspettare in quarantena come lotto: ricevilo nel posto di quarantena, che resta bloccato finché la Qualità non l’ha controllato (con un motivo), oppure chiedi prima alla Qualità.' } }])
    const taken = await receive('receiver', { ...body, override: override('PPE_CERTIFICATE_NOT_BY_LOT') })
    expect(await one('SELECT "toLocationId", "baseQuantity"::text AS base FROM "StockMove" WHERE "receiptLineId" = $1', [taken.receipt.lines[0].id])).toEqual({ toLocationId: A.quarantine, base: '24.0000' })
    const place = await one('SELECT "blockReason"::text AS reason, "blockNote" AS note, "blockedAt" IS NOT NULL AS blocked FROM "Location" WHERE id = $1', [A.quarantine])
    expect(place).toMatchObject({ reason: 'OTHER', blocked: true, note: expect.stringMatching(/is suspended by the notified body/) })
    expect((await auditOf(taken.receipt.id, 'inventory.receive')).after.overridden).toEqual({ codes: ['PPE_CERTIFICATE_NOT_BY_LOT'], reason: REASON })
    expect((await auditOf(A.quarantine, 'inventory.locations.block')).after).toMatchObject({ blockReason: 'OTHER', overridden: { codes: ['PPE_CERTIFICATE_NOT_BY_LOT'], reason: REASON } })
    // owr-ov-fweb (the lead): a second such receipt is asked for the still-blocked place too, by a receiver without the counts right.
    const second = await refuseReceipt('receiver', { ...body, override: override('PPE_CERTIFICATE_NOT_BY_LOT') })
    expect(second.issues).toEqual(expect.arrayContaining([{ path: 'override/LOCATION_BLOCKED', message: expect.stringMatching(/^Quarantine place A1-QUA is blocked already \(.*is suspended by the notified body.*\): these goods go into it too, and it stays blocked until quality has checked them\./), words: { en: 'Quarantine place A1-QUA is blocked already (Certificate SEED-CERT-0002 (EN 1621-1:2012) is suspended by the notified body. The order named it for these protectors: check them against a certificate that holds before they are released.): these goods go into it too, and it stays blocked until quality has checked them.', it: 'Il posto di quarantena A1-QUA è già bloccato (Certificate SEED-CERT-0002 (EN 1621-1:2012) is suspended by the notified body. The order named it for these protectors: check them against a certificate that holds before they are released.): anche questa merce va lì, e il posto resta bloccato finché la Qualità non l’ha controllata.' } }]))
    // A count's block is never passed, even with both codes (made up with the triggers off, as the count tests do).
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Location" SET "blockReason" = 'COUNT' WHERE id = '${A.quarantine}'; COMMIT;`)
    const counted = await refuseReceipt('receiver', { ...body, override: override('PPE_CERTIFICATE_NOT_BY_LOT', 'LOCATION_BLOCKED') })
    expect(counted).toMatchObject({ code: 'conflict', message: expect.stringMatching(/^Quarantine place A1-QUA is blocked by a count/) })
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Location" SET "blockReason" = 'OTHER' WHERE id = '${A.quarantine}'; COMMIT;`)
    const before = await one('SELECT "blockNote" AS note, "blockedAt" AS at FROM "Location" WHERE id = $1', [A.quarantine])
    const again = await receive('receiver', { ...body, override: override('PPE_CERTIFICATE_NOT_BY_LOT', 'LOCATION_BLOCKED') })
    expect(await one('SELECT "toLocationId", "baseQuantity"::text AS base FROM "StockMove" WHERE "receiptLineId" = $1', [again.receipt.lines[0].id])).toEqual({ toLocationId: A.quarantine, base: '24.0000' })
    // The place stays blocked as it was (not blocked again); the receipt keeps both codes and the reason.
    expect(await one('SELECT "blockNote" AS note, "blockedAt" AS at FROM "Location" WHERE id = $1', [A.quarantine])).toEqual(before)
    const passed = (await auditOf(again.receipt.id, 'inventory.receive')).after.overridden
    expect({ codes: [...passed.codes].sort(), reason: passed.reason }).toEqual({ codes: ['LOCATION_BLOCKED', 'PPE_CERTIFICATE_NOT_BY_LOT'], reason: REASON })
  })
})
