import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedCore, type CoreSeed } from '../seed/_core'
import { seed as seedReturns, type ReturnsSeed } from '../seed/returns'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'
import { seedReturnsGrid, type ReturnsGridFixture } from './testing/returns-grid'

/**
 * Session 4 of the Owner round 2026-12-17, schema wave "returns grid 1/1" (N28 · N29 · N30; plan-server S11, review #5): the
 * …_returns_grid_guards and …_files_photo_order rules and the wave's grants, on a database built from the migrations and seeded
 * twice (tenants A and B), through the real login and the scoped client, and as the owner (the triggers hold for every login):
 *   - a FREE row (the customer's own words) names nothing sold and is credited only once the office links it to a delivered
 *     line (FREE → SOLD once, with the sums, until it is decided; never back); a SOLD row still names what was sold;
 *   - a row is taken out and put back before the goods arrive, never deleted; while out it counts in no sum and takes no
 *     receipt, decision or amount; after the goods arrived only the receipt, inspection, decision and the link change;
 *   - ReturnPriceProposal: one in force per side, withdrawn once with its words, never deleted or truncated, in the row's
 *     currency, none on a row taken out or decided or of a final RMA; an accept names the other side's row in force with the
 *     same amount;
 *   - the grants: the floor reads a row's kind, wish and whether it is out, never who took it out or why; neither the floor
 *     nor the partner reads an amount or a photo's place;
 *   - StoredFile.seq is null or 0 and more, and the office places a live file;
 *   - a FREE row splits after a partial receipt (review #5).
 */

const NS = 'grid-a'
const DENIED = /permission denied/

let db: MigratedDatabase
let factory: FactoryDatabase
let a: CoreSeed
let returnsA: ReturnsSeed
let gridA: ReturnsGridFixture
let gridB: ReturnsGridFixture
/** The currency of the planted invoice lines (FT-2026-00001's), the customer's, and one that is neither. */
let CURRENCY: string
let PARTY_CURRENCY: string
let OTHER: string
/** An invoice line of a hundred test jackets on FT-2026-00001 (planted, see beforeAll), so the tests' RMAs never run out. */
const TEST_INVOICE_LINE = randomUUID()
/** An invoice line of ten test jackets (planted), for the sums of taken-out rows. */
const TEN_INVOICE_LINE = randomUUID()

const key = (name: string): string => seedUuid(NS, name)
const A = { companyA: key('company:A'), siteA: key('site:A1'), P1: key('party:P1') }

const office = (): FactoryScope => ({ audience: 'office', tenantId: a.tenantId, actorId: a.actorId })
const floor = (): FactoryScope => ({ audience: 'floor', tenantId: a.tenantId, actorId: randomUUID(), siteId: A.siteA })
const partner = (): FactoryScope => ({ audience: 'partner', tenantId: a.tenantId, actorId: randomUUID(), partyId: A.P1 })
const as = <T>(scope: FactoryScope, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(scope, work)
const sql = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$queryRawUnsafe<Record<string, unknown>[]>(text, ...values))
const run = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$executeRawUnsafe(text, ...values))
const admin = async (text: string, values: unknown[] = []) => (await db.admin.query(text, values)).rows as Record<string, unknown>[]
/** Statements of one transaction in the office scope (the deferred checks run at its commit). */
const together = (...steps: [string, ...unknown[]][]) =>
  as(office(), (client) => client.$transaction(async (tx) => { for (const [text, ...values] of steps) await tx.$executeRawUnsafe(text, ...values) }))
/** INSERT a copy of row `id` of `table` with `changes` (a jsonb object of columns). */
const copyText = (table: string) => `INSERT INTO "${table}" SELECT * FROM jsonb_populate_record(NULL::"${table}", (SELECT to_jsonb(r) || $1::jsonb FROM "${table}" r WHERE r.id = $2::uuid))`
const update = (scope: FactoryScope, table: string, id: string, set: string, ...values: unknown[]) => run(scope, `UPDATE "${table}" SET ${set} WHERE id = $1::uuid`, id, ...values)

beforeAll(async () => {
  db = await migratedDatabase('returns_grid')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  a = await seedCore({ db: factory, namespace: NS })
  await seedCore({ db: factory, namespace: 'grid-b' })
  returnsA = await seedReturns({ db: factory, namespace: NS })
  gridA = await seedReturnsGrid({ db: factory, namespace: NS })
  gridB = await seedReturnsGrid({ db: factory, namespace: 'grid-b' })
  // Run twice: the fixture is idempotent.
  await seedReturnsGrid({ db: factory, namespace: NS })
  // Planted with the triggers off (an issued invoice's lines never change): what the tests' RMAs take back.
  await db.admin.query('BEGIN')
  try {
    await db.admin.query("SET LOCAL session_replication_role = 'replica'")
    for (const [id, seq, quantity] of [[TEST_INVOICE_LINE, 97, 100], [TEN_INVOICE_LINE, 98, 10]] as const) {
      await db.admin.query(
        `INSERT INTO "InvoiceLine" (id, "tenantId", "invoiceId", "buyerPartyId", "partyId", seq, kind, description, quantity, "unitPrice", "netAmount", "vatRatePct", "updatedAt")
         VALUES ($1, $2, $3, $4, $4, $5, 'GOODS', 'Test jackets', $6, 10, $7, 22, now())`,
        [id, a.tenantId, returnsA.money.sampleInvoiceId, A.P1, seq, quantity, quantity * 1000],
      )
    }
    await db.admin.query('COMMIT')
  } catch (error) {
    await db.admin.query('ROLLBACK')
    throw error
  }
  CURRENCY = String((await admin(`SELECT currency FROM "Invoice" WHERE id = $1`, [returnsA.money.sampleInvoiceId]))[0]!.currency)
  PARTY_CURRENCY = String((await admin(`SELECT currency FROM "Party" WHERE id = $1`, [A.P1]))[0]!.currency)
  OTHER = [CURRENCY, PARTY_CURRENCY].includes('USD') ? ([CURRENCY, PARTY_CURRENCY].includes('CHF') ? 'GBP' : 'CHF') : 'USD'
}, 300_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

/** A new RMA of tenant A's company A at site A1 for P1, as the owner (AUTHORISED by default). */
async function newReturn(status: 'REQUESTED' | 'AUTHORISED' = 'AUTHORISED'): Promise<string> {
  const id = randomUUID()
  const authorised = status === 'REQUESTED' ? [null, null] : [new Date().toISOString(), a.actorId]
  await admin(
    `INSERT INTO "ReturnAuthorisation" (id, "tenantId", "companyId", "siteId", "partyId", number, status, "requestedAt", "authorisedAt", "authorisedById", "updatedAt")
     VALUES ($1, $2, $3, $4, $5, $6, $7::"ReturnStatus", now(), $8, $9, now())`,
    [id, a.tenantId, A.companyA, A.siteA, A.P1, `T-GRID-${id.slice(0, 8)}`, status, authorised[0], authorised[1]],
  )
  return id
}

interface LineFields {
  readonly kind?: 'SOLD' | 'FREE'
  readonly invoiceLineId?: string | null
  readonly salesOrderLineId?: string | null
  readonly size?: string | null
  readonly unitPrice?: string | null
  readonly quantity?: number
  readonly description?: string
  readonly outcomeWanted?: string | null
}

/** A line of an RMA as the owner: by default a SOLD line of one piece of the planted test invoice line; a FREE row names nothing sold. */
async function newLine(returnId: string, fields: LineFields = {}): Promise<string> {
  const id = randomUUID()
  const free = fields.kind === 'FREE'
  await admin(
    `INSERT INTO "ReturnLine" (id, "tenantId", "siteId", "partyId", "returnId", seq, kind, "invoiceLineId", "salesOrderLineId", size, "unitPrice", description, quantity, "reasonCode", "outcomeWanted", "updatedAt")
     VALUES ($1, $2, $3, $4, $5, (SELECT coalesce(max(seq), 0) + 10 FROM "ReturnLine" WHERE "returnId" = $5), $6::"ReturnLineKind", $7, $8, $9, $10, $11, $12, 'DEFECT', $13::"ReturnOutcomeWanted", now())`,
    [
      id,
      a.tenantId,
      A.siteA,
      A.P1,
      returnId,
      fields.kind ?? 'SOLD',
      fields.invoiceLineId === undefined ? (free ? null : TEST_INVOICE_LINE) : fields.invoiceLineId,
      fields.salesOrderLineId ?? null,
      fields.size ?? null,
      fields.unitPrice ?? null,
      fields.description ?? (free ? 'A free row: the zip pulls off' : 'A test garment'),
      fields.quantity ?? 1,
      fields.outcomeWanted ?? null,
    ],
  )
  return id
}

/** The goods of an RMA arrive at A1's dock (the office records the receipt): each line its received pieces. */
async function receive(returnId: string, lines: readonly (readonly [string, number])[]): Promise<string> {
  const receipt = randomUUID()
  await together(
    [`INSERT INTO "ReturnReceipt" (id, "siteId", "returnId", "receivedAt", parcels, "parcelCondition", "requestId") VALUES ($1::uuid, $2::uuid, $3::uuid, now(), 1, 'INTACT', 'test-s4')`, receipt, A.siteA, returnId],
    ...lines.map(([line, pieces]): [string, ...unknown[]] => [`UPDATE "ReturnLine" SET "receivedQuantity" = $2::int, "receivedAt" = now(), "receiptId" = $3::uuid, version = version + 1 WHERE id = $1::uuid`, line, pieces, receipt]),
    [`UPDATE "ReturnAuthorisation" SET status = 'RECEIVED', "receivedAt" = now(), version = version + 1 WHERE id = $1::uuid`, returnId],
  )
  return receipt
}

/** Grade and decide a received line (SCRAP, no credit), as the office. */
const decide = (line: string) =>
  update(office(), 'ReturnLine', line, `grade = 'DAMAGED', "inspectedAt" = now(), "inspectedById" = $2::uuid, disposition = 'SCRAP', "goodsOutcome" = 'SCRAP', "decidedAt" = now(), "decidedById" = $2::uuid, version = version + 1`, a.actorId)

/** The office takes a row out (with its words) or puts it back. */
const takeOut = (line: string, reason: string | null = 'The customer keeps it') =>
  update(office(), 'ReturnLine', line, `"removedAt" = now(), "removedById" = $2::uuid, "removeReason" = $3, version = version + 1`, a.actorId, reason)
const putBack = (line: string) => update(office(), 'ReturnLine', line, `"removedAt" = NULL, "removedById" = NULL, "removeReason" = NULL, version = version + 1`)

interface AmountFields {
  readonly side?: 'BRAND' | 'FACTORY'
  readonly amount?: number
  readonly currency?: string
  readonly note?: string | null
  readonly acceptsId?: string | null
}

/** An amount of a row, as the office (a portal person's runs in office scope too). */
async function propose(returnId: string, lineId: string, fields: AmountFields = {}): Promise<string> {
  const id = randomUUID()
  await run(
    office(),
    `INSERT INTO "ReturnPriceProposal" (id, "companyId", "partyId", "returnId", "returnLineId", side, amount, currency, note, "acceptsId", "enteredById")
     VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::"ReturnPriceSide", $7::int, $8, $9, $10::uuid, $11::uuid)`,
    id,
    A.companyA,
    A.P1,
    returnId,
    lineId,
    fields.side ?? 'BRAND',
    fields.amount ?? 10_000,
    fields.currency ?? CURRENCY,
    fields.note === undefined ? null : fields.note,
    fields.acceptsId ?? null,
    a.actorId,
  )
  return id
}
const withdraw = (id: string, reason: string | null = 'Replaced by a new amount') =>
  update(office(), 'ReturnPriceProposal', id, `"withdrawnAt" = now(), "withdrawnById" = $2::uuid, "withdrawReason" = $3`, a.actorId, reason)

describe('free rows (N29)', () => {
  it('a FREE row passes without a sold link but needs a description; a SOLD row still names what was sold', async () => {
    const rma = await newReturn('REQUESTED')
    // A free row in the customer's words: nothing sold named, no piece taken from what was sold (no sum).
    const free = await newLine(rma, { kind: 'FREE', quantity: 500, outcomeWanted: 'NOTICE_ONLY' })
    expect((await admin(`SELECT kind::text AS kind, "outcomeWanted"::text AS wish, "invoiceLineId" FROM "ReturnLine" WHERE id = $1`, [free]))[0]).toEqual({ kind: 'FREE', wish: 'NOTICE_ONLY', invoiceLineId: null })
    await expect(newLine(rma, { kind: 'FREE', description: '   ' })).rejects.toThrow(/has a reason and a description/)
    await expect(newLine(rma, { kind: 'FREE', description: 'x'.repeat(301) })).rejects.toThrow(/free row .* names nothing sold .* 1 to 300 characters/)
    expect(await newLine(rma, { kind: 'FREE', description: 'x'.repeat(300) })).toBeTruthy()
    // A free row names nothing sold: no invoice or order line, size, price.
    await expect(newLine(rma, { kind: 'FREE', invoiceLineId: TEST_INVOICE_LINE })).rejects.toThrow(/names nothing sold/)
    await expect(newLine(rma, { kind: 'FREE', unitPrice: '10.000000' })).rejects.toThrow(/names nothing sold/)
    await expect(update(office(), 'ReturnLine', free, `size = '52'`)).rejects.toThrow(/names nothing sold/)
    // A SOLD row (the default, every row before) still names what was sold.
    await expect(newLine(rma, { invoiceLineId: null })).rejects.toThrow(/names what was sold/)
    expect(await newLine(rma)).toBeTruthy()
    // The customer's wish of a row changes before the goods arrive.
    expect(await update(office(), 'ReturnLine', free, `"outcomeWanted" = 'REPAIR', version = version + 1`)).toBe(1)
  })

  it('a FREE row is never credited until linked; FREE→SOLD once, with the sums, until decided; never back', async () => {
    const rma = await newReturn()
    const free = await newLine(rma, { kind: 'FREE' })
    const big = await newLine(rma, { kind: 'FREE', quantity: 200 })
    // No credit and no fee on a free row (the decision's other rules aside).
    await expect(update(office(), 'ReturnLine', free, `"creditAmount" = 100`)).rejects.toThrow(/credited only once it is linked/)
    // The link runs the sums: 200 pieces of a line that billed 100 are refused.
    await expect(update(office(), 'ReturnLine', big, `kind = 'SOLD', "invoiceLineId" = $2::uuid, "unitPrice" = 10`, TEST_INVOICE_LINE)).rejects.toThrow(/takes back 200 pieces of invoice line/)
    // A link that names nothing sold is no link.
    await expect(update(office(), 'ReturnLine', free, `kind = 'SOLD'`)).rejects.toThrow(/names what was sold/)
    expect(await update(office(), 'ReturnLine', free, `kind = 'SOLD', "invoiceLineId" = $2::uuid, "unitPrice" = 10, version = version + 1`, TEST_INVOICE_LINE)).toBe(1)
    // Never back.
    await expect(update(office(), 'ReturnLine', free, `kind = 'FREE', "invoiceLineId" = NULL, "unitPrice" = NULL`)).rejects.toThrow(/never becomes a free row/)
    // A decided free row is linked no more.
    const late = await newLine(rma, { kind: 'FREE' })
    await receive(rma, [[late, 1]])
    expect(await decide(late)).toBe(1)
    await expect(update(office(), 'ReturnLine', late, `kind = 'SOLD', "invoiceLineId" = $2::uuid`, TEST_INVOICE_LINE)).rejects.toThrow(/linked to what was sold only before it is decided/)
  })

  it('a free row linked to what was sold keeps its amounts only in the currency it was sold in', async () => {
    const rma = await newReturn('REQUESTED')
    const free = await newLine(rma, { kind: 'FREE' })
    const asked = await propose(rma, free, { amount: 3_000, currency: PARTY_CURRENCY })
    if (PARTY_CURRENCY !== CURRENCY) {
      await expect(update(office(), 'ReturnLine', free, `kind = 'SOLD', "invoiceLineId" = $2::uuid`, TEST_INVOICE_LINE)).rejects.toThrow(/amount in force in another currency/)
      expect(await withdraw(asked)).toBe(1)
    }
    expect(await update(office(), 'ReturnLine', free, `kind = 'SOLD', "invoiceLineId" = $2::uuid, version = version + 1`, TEST_INVOICE_LINE)).toBe(1)
  })
})

describe('rows taken out (N28: nothing deleted)', () => {
  it('a row is taken out and put back before the goods arrive, never deleted, out of the sums while out; a removed row takes no receipt, decision or amount', async () => {
    // Ten jackets billed: 6 on one return, 4 on another.
    const first = await newReturn()
    const six = await newLine(first, { invoiceLineId: TEN_INVOICE_LINE, quantity: 6 })
    const four = await newLine(await newReturn(), { invoiceLineId: TEN_INVOICE_LINE, quantity: 4 })
    const third = await newReturn()
    await expect(newLine(third, { invoiceLineId: TEN_INVOICE_LINE })).rejects.toThrow(/already on other returns/)
    // Taken out with when, by whom (both) and why (1 to 500, only while out).
    await expect(update(office(), 'ReturnLine', six, `"removedAt" = now()`)).rejects.toThrow(/taken out with when and by whom/)
    await expect(update(office(), 'ReturnLine', six, `"removeReason" = 'Why'`)).rejects.toThrow(/taken out with when and by whom/)
    await expect(takeOut(six, '   ')).rejects.toThrow(/taken out with when and by whom/)
    await expect(takeOut(six, 'x'.repeat(501))).rejects.toThrow(/taken out with when and by whom/)
    expect(await takeOut(six, null)).toBe(1)
    expect(await putBack(six)).toBe(1)
    expect(await takeOut(six)).toBe(1)
    // Out of the sums while out: six more fit now.
    const other = await newLine(third, { invoiceLineId: TEN_INVOICE_LINE, quantity: 6 })
    // Put back, it is counted again: 6 + 4 + 6 > 10.
    await expect(putBack(six)).rejects.toThrow(/takes back 6 pieces of invoice line .* already on other returns/)
    await expect(update(office(), 'ReturnLine', six, `"removedAt" = NULL, version = version + 1`)).rejects.toThrow(/taken out with when and by whom/)
    expect(await takeOut(other)).toBe(1)
    expect(await putBack(six)).toBe(1)
    // Never deleted: the office has no DELETE grant, and the guard refuses even the owner.
    await expect(run(office(), `DELETE FROM "ReturnLine" WHERE id = $1::uuid`, six)).rejects.toThrow(DENIED)
    await expect(admin(`DELETE FROM "ReturnLine" WHERE id = $1`, [six])).rejects.toThrow(/never deleted; it is taken out and can be put back/)
    await expect(admin(`DELETE FROM "ReturnLine" WHERE id = $1`, [four])).rejects.toThrow(/never deleted/)
    // A taken-out row takes no receipt, no decision, no credit without the goods, no amount.
    await expect(update(office(), 'ReturnLine', other, `"receivedQuantity" = 1, "receivedAt" = now()`)).rejects.toThrow(/is taken out: nothing of it is received/)
    await expect(update(office(), 'ReturnLine', other, `"creditWithoutReturn" = true`)).rejects.toThrow(/is taken out: nothing of it/)
    await expect(propose(third, other)).rejects.toThrow(/taken out or decided/)
    // Taken out only with no amount in force: withdrawn first.
    const asked = await propose(first, six, { amount: 6_000 })
    await expect(takeOut(six)).rejects.toThrow(/has an amount in force/)
    expect(await withdraw(asked, 'The row was taken out')).toBe(1)
    expect(await takeOut(six)).toBe(1)
  })

  it('after the goods arrive only the receipt, inspection, decision and the free-row link change (the old freeze)', async () => {
    const rma = await newReturn()
    const sold = await newLine(rma)
    const free = await newLine(rma, { kind: 'FREE', outcomeWanted: 'REPLACE' })
    const out = await newLine(rma)
    expect(await takeOut(out)).toBe(1)
    await receive(rma, [[sold, 1], [free, 1]])
    // What comes back is fixed: the wish, a take-out, a put back, a new row.
    await expect(update(office(), 'ReturnLine', sold, `"outcomeWanted" = 'CREDIT'`)).rejects.toThrow(/what comes back is fixed/)
    await expect(takeOut(sold)).rejects.toThrow(/what comes back is fixed/)
    await expect(putBack(out)).rejects.toThrow(/what comes back is fixed/)
    await expect(newLine(rma, { kind: 'FREE' })).rejects.toThrow(/what comes back is fixed/)
    // The link of a free row passes, exactly its columns; with anything else, it is refused.
    await expect(update(office(), 'ReturnLine', free, `kind = 'SOLD', "invoiceLineId" = $2::uuid, description = 'Another text'`, TEST_INVOICE_LINE)).rejects.toThrow(/what comes back is fixed/)
    expect(await update(office(), 'ReturnLine', free, `kind = 'SOLD', "invoiceLineId" = $2::uuid, "unitPrice" = 10, version = version + 1`, TEST_INVOICE_LINE)).toBe(1)
    // The inspection and the decision still change.
    expect(await decide(sold)).toBe(1)
    expect(await decide(free)).toBe(1)
  })
})

describe('ReturnPriceProposal (N28: the two amounts)', () => {
  it('ReturnPriceProposal: one in force per side, withdraw once, never deleted or truncated, amount ≥ 0, in the row\'s currency, none on a removed, decided or final line; an accept names an in-force row of the other side with the same amount', async () => {
    const rma = await newReturn()
    const line = await newLine(rma)
    const brand = await propose(rma, line, { amount: 48_000, note: 'What we paid' })
    // One in force per side.
    await expect(propose(rma, line, { amount: 47_000 })).rejects.toThrow(/ReturnPriceProposal_one_in_force|duplicate key/)
    const factorySide = await propose(rma, line, { side: 'FACTORY', amount: 44_000 })
    // Its shape: 0 or more, an ISO currency, words of 1 to 1000 or none; the row's currency.
    const other = await newLine(rma)
    await expect(propose(rma, other, { amount: -1 })).rejects.toThrow(/0 or more in an ISO currency/)
    await expect(propose(rma, other, { currency: CURRENCY.toLowerCase() })).rejects.toThrow(/0 or more in an ISO currency/)
    await expect(propose(rma, other, { note: '  ' })).rejects.toThrow(/words of 1 to 1000/)
    await expect(propose(rma, other, { note: 'x'.repeat(1001) })).rejects.toThrow(/words of 1 to 1000/)
    await expect(propose(rma, other, { currency: OTHER })).rejects.toThrow(/in the currency the row was sold in/)
    expect(await propose(rma, other, { amount: 0 })).toBeTruthy()
    // Never changed but by its withdrawal: when, by whom and why, all three, once.
    await expect(update(office(), 'ReturnPriceProposal', brand, `amount = 1`)).rejects.toThrow(/never changes; it is withdrawn once/)
    await expect(update(office(), 'ReturnPriceProposal', brand, `"withdrawnAt" = now()`)).rejects.toThrow(/withdrawn with when, by whom and why/)
    await expect(withdraw(brand, '  ')).rejects.toThrow(/withdrawn with when, by whom and why/)
    await expect(withdraw(brand, 'x'.repeat(501))).rejects.toThrow(/withdrawn with when, by whom and why/)
    // An accept while the side's own amount stands: one in force per side.
    await expect(propose(rma, line, { amount: 44_000, acceptsId: factorySide })).rejects.toThrow(/ReturnPriceProposal_one_in_force|duplicate key/)
    expect(await withdraw(brand, 'Replaced by the accept')).toBe(1)
    await expect(withdraw(brand)).rejects.toThrow(/withdrawn already/)
    // An accept takes the other side's amount in force, as it is.
    await expect(propose(rma, line, { amount: 43_000, acceptsId: factorySide })).rejects.toThrow(/accepts the other side's amount in force/)
    await expect(propose(rma, line, { side: 'FACTORY', amount: 44_000, acceptsId: factorySide })).rejects.toThrow(/ReturnPriceProposal_one_in_force|duplicate key|accepts the other side/)
    const accept = await propose(rma, line, { amount: 44_000, acceptsId: factorySide, note: 'Fine for us' })
    // Never deleted, never truncated.
    await expect(run(office(), `DELETE FROM "ReturnPriceProposal" WHERE id = $1::uuid`, accept)).rejects.toThrow(DENIED)
    await expect(admin(`DELETE FROM "ReturnPriceProposal" WHERE id = $1`, [accept])).rejects.toThrow(/never deleted; it is withdrawn/)
    await expect(admin(`TRUNCATE "ReturnPriceProposal"`)).rejects.toThrow(/TRUNCATE on "ReturnPriceProposal" is refused/)
    // A new factory amount: the old one withdrawn first; the accept now names a withdrawn row (Agreed reopens on read), and
    // an accept of a withdrawn row is refused.
    expect(await withdraw(factorySide, 'Replaced by a new amount')).toBe(1)
    const newer = await propose(rma, line, { side: 'FACTORY', amount: 42_000 })
    expect(await withdraw(accept, 'Replaced by a new amount')).toBe(1)
    await expect(propose(rma, line, { amount: 44_000, acceptsId: factorySide })).rejects.toThrow(/accepts the other side's amount in force/)
    expect(await propose(rma, line, { amount: 42_000, acceptsId: newer })).toBeTruthy()
    // An accept names a row of the same line (the foreign key).
    await expect(propose(rma, other, { side: 'FACTORY', amount: 42_000, acceptsId: newer })).rejects.toThrow(/foreign key|accepts the other side's amount in force/)
    // A free row: the case's currency (its live SOLD rows'), else the customer's.
    const free = await newLine(rma, { kind: 'FREE' })
    await expect(propose(rma, free, { currency: OTHER })).rejects.toThrow(/in the return's currency/)
    expect(await propose(rma, free, { currency: CURRENCY })).toBeTruthy()
    const onlyFree = await newReturn('REQUESTED')
    const lonely = await newLine(onlyFree, { kind: 'FREE' })
    await expect(propose(onlyFree, lonely, { currency: OTHER })).rejects.toThrow(/in the return's currency/)
    expect(await propose(onlyFree, lonely, { currency: PARTY_CURRENCY })).toBeTruthy()
    // None on a decided row.
    const decided = await newLine(rma)
    await receive(rma, [[decided, 1], [line, 1], [other, 1], [free, 1]])
    expect(await decide(decided)).toBe(1)
    await expect(propose(rma, decided)).rejects.toThrow(/taken out or decided/)
    // None once the RMA is final; nothing withdrawn then either.
    await admin(`UPDATE "ReturnAuthorisation" SET status = 'CANCELLED', "closedAt" = now(), "statusReason" = 'Test done' WHERE id = $1`, [onlyFree])
    await expect(propose(onlyFree, lonely, { side: 'FACTORY', currency: PARTY_CURRENCY })).rejects.toThrow(/is CANCELLED; the amounts of its rows stay as they were/)
  })
})

describe('which garment a free row is, and why goods with a fault go back into stock', () => {
  it('said of a row without a product, also once the goods arrived, until it is decided; never by the dock', async () => {
    const rma = await newReturn()
    const free = await newLine(rma, { kind: 'FREE' })
    const sold = await newLine(rma)
    // An invoice line that bills no order line names no product either.
    expect(await update(office(), 'ReturnLine', sold, 'protective = false, version = version + 1')).toBe(1)
    await receive(rma, [[free, 1], [sold, 1]])
    expect(await update(office(), 'ReturnLine', free, 'protective = true, version = version + 1')).toBe(1)
    expect(await update(office(), 'ReturnLine', free, 'protective = NULL, version = version + 1')).toBe(1)
    expect(await update(office(), 'ReturnLine', free, 'protective = false, version = version + 1')).toBe(1)
    await expect(run(floor(), `UPDATE "ReturnLine" SET protective = true WHERE id = $1::uuid`, free)).rejects.toThrow(DENIED)
    // What was said stays on the row once it is linked; the product counts from then on.
    const linked = await newLine(rma, { kind: 'FREE' }).catch(() => null)
    expect(linked).toBeNull() // what comes back is fixed once goods arrived
    expect(await decide(free)).toBe(1)
    await expect(update(office(), 'ReturnLine', free, 'protective = true')).rejects.toThrow(/whether it is a protective garment was said before/)
  })

  it('the reason stands only beside "back into stock", in 1 to 500 characters', async () => {
    const rma = await newReturn()
    const line = await newLine(rma)
    await receive(rma, [[line, 1]])
    await expect(update(office(), 'ReturnLine', line, `"outcomeReason" = 'Looked at twice'`)).rejects.toThrow(/ReturnLine_outcomeReason_check/)
    await run(office(), `UPDATE "ReturnLine" SET grade = 'NEW', "inspectedAt" = now(), "inspectedById" = $2::uuid, version = version + 1 WHERE id = $1::uuid`, line, a.actorId)
    const back = (why: string) => update(office(), 'ReturnLine', line, `disposition = 'REPLACE', "goodsOutcome" = 'RESTOCK', "decidedAt" = now(), "decidedById" = $2::uuid, "outcomeReason" = $3, version = version + 1`, a.actorId, why)
    await expect(back('  ')).rejects.toThrow(/ReturnLine_outcomeReason_check/)
    await expect(back('x'.repeat(501))).rejects.toThrow(/ReturnLine_outcomeReason_check/)
    expect(await back('Looked at twice: a loose thread.')).toBe(1)
  })
})

describe('the grants', () => {
  it('grants: the floor reads kind, wish, removedAt, never removedById/removeReason, no proposal, no StoredFile.seq; the partner reads no proposal, no removedById, no seq', async () => {
    const row = gridA.freeLineIds.noticeOnly
    // The floor of A1 reads the row's kind, the wish and whether it is out (its reads leave taken-out rows out).
    expect(await sql(floor(), `SELECT kind::text AS kind, "outcomeWanted"::text AS wish, "removedAt" FROM "ReturnLine" WHERE id = $1::uuid`, row)).toEqual([{ kind: 'FREE', wish: 'NOTICE_ONLY', removedAt: null }])
    for (const column of ['removedById', 'removeReason', 'protective', 'outcomeReason']) await expect(sql(floor(), `SELECT "${column}" FROM "ReturnLine" LIMIT 1`)).rejects.toThrow(DENIED)
    // … and never takes a row out (it may write what it sees: the guard keeps it to what arrived).
    await expect(run(floor(), `UPDATE "ReturnLine" SET "removedAt" = now() WHERE id = $1::uuid`, row)).rejects.toThrow(/the dock writes only what arrived/)
    await expect(sql(floor(), `SELECT id FROM "ReturnPriceProposal" LIMIT 1`)).rejects.toThrow(DENIED)
    await expect(sql(floor(), `SELECT seq FROM "StoredFile" LIMIT 1`)).rejects.toThrow(DENIED)
    // The partner (P1's own rows) reads the same, never who took a row out or why, no amount, no photo's place.
    expect(await sql(partner(), `SELECT kind::text AS kind, "outcomeWanted"::text AS wish FROM "ReturnLine" WHERE id = $1::uuid`, row)).toEqual([{ kind: 'FREE', wish: 'NOTICE_ONLY' }])
    for (const column of ['removedById', 'removeReason', 'protective', 'outcomeReason']) await expect(sql(partner(), `SELECT "${column}" FROM "ReturnLine" LIMIT 1`)).rejects.toThrow(DENIED)
    await expect(sql(partner(), `SELECT id FROM "ReturnPriceProposal" LIMIT 1`)).rejects.toThrow(DENIED)
    await expect(sql(partner(), `SELECT seq FROM "StoredFile" LIMIT 1`)).rejects.toThrow(DENIED)
    // The office reads its tenant's amounts only, and deletes none.
    const seen = (await sql(office(), `SELECT id::text AS id FROM "ReturnPriceProposal"`)).map((entry) => entry.id)
    expect(seen).toEqual(expect.arrayContaining(Object.values(gridA.proposalIds)))
    for (const id of Object.values(gridB.proposalIds)) expect(seen).not.toContain(id)
    await expect(run(office(), `DELETE FROM "ReturnPriceProposal" WHERE false`)).rejects.toThrow(DENIED)
    await expect(run(office(), `DELETE FROM "ReturnLine" WHERE false`)).rejects.toThrow(DENIED)
    // The seeded accept stands: "Agreed" (the factory's row in force, the accept naming it with its amount).
    const [accept] = await sql(office(), `SELECT amount, "acceptsId"::text AS accepts FROM "ReturnPriceProposal" WHERE id = $1::uuid`, gridA.proposalIds.accept)
    expect(accept).toEqual({ amount: 4_000, accepts: gridA.proposalIds.factory })
  })

  it('the floor receives a line, also one with an amount in force, whatever plan PostgreSQL picks (force_generic_plan)', async () => {
    // The line guard names ReturnPriceProposal, on which the floor has no right: a generic plan checks the rights of every table
    // an IF names, so the amount is read in an IF of its own, reached only when a row is taken out.
    const rma = await newReturn()
    const line = await newLine(rma)
    await propose(rma, line, { side: 'BRAND', currency: CURRENCY })
    const receipt = randomUUID()
    // The scoped client runs no SET (db-kit sql-guard): the generic plan comes with the connection, as a start-up option.
    const generic = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 1, options: '-c plan_cache_mode=force_generic_plan' } })
    try {
      const [mode] = await generic.withScope(floor(), (client) => client.$queryRawUnsafe<{ mode: string }[]>(`SELECT current_setting('plan_cache_mode') AS mode`))
      expect(mode).toEqual({ mode: 'force_generic_plan' })
      await generic.withScope(floor(), (client) =>
      client.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          `INSERT INTO "ReturnReceipt" (id, "siteId", "returnId", "receivedAt", "parcelCondition", "requestId") VALUES ($1::uuid, $2::uuid, $3::uuid, now(), 'INTACT', 'test-s4-generic')`,
          receipt,
          A.siteA,
          rma,
        )
        await tx.$executeRawUnsafe(`UPDATE "ReturnLine" SET "receivedQuantity" = 1, "receivedAt" = now(), "receiptId" = $2::uuid, version = version + 1 WHERE id = $1::uuid`, line, receipt)
        await tx.$executeRawUnsafe(`UPDATE "ReturnAuthorisation" SET status = 'RECEIVED', "receivedAt" = now(), version = version + 1 WHERE id = $1::uuid`, rma)
      }),
    )
    } finally {
      await generic.close()
    }
    expect(await admin(`SELECT "receivedQuantity", "receiptId"::text AS receipt FROM "ReturnLine" WHERE id = $1`, [line])).toEqual([{ receivedQuantity: 1, receipt }])
  })
})

describe('photo order (N30)', () => {
  it('StoredFile.seq is null or ≥ 0 and changes on a live file', async () => {
    const file = key('files:office')
    await expect(update(office(), 'StoredFile', file, `seq = -1`)).rejects.toThrow(/StoredFile_seq_placed/)
    expect(await update(office(), 'StoredFile', file, `seq = 0, version = version + 1`)).toBe(1)
    expect(await update(office(), 'StoredFile', file, `seq = 4, version = version + 1`)).toBe(1)
    expect(await update(office(), 'StoredFile', file, `seq = NULL, version = version + 1`)).toBe(1)
    expect((await admin(`SELECT seq FROM "StoredFile" WHERE id = $1`, [file]))[0]).toEqual({ seq: null })
    // The floor never places a photo, not even one it sees (no column grant).
    await expect(run(floor(), `UPDATE "StoredFile" SET seq = 1 WHERE id = $1::uuid`, key('files:floor:A1'))).rejects.toThrow(DENIED)
  })
})

describe('the split (review #5)', () => {
  it('a FREE row splits after a partial receipt', async () => {
    const rma = await newReturn()
    const free = await newLine(rma, { kind: 'FREE', quantity: 3, outcomeWanted: 'REPAIR' })
    const sold = await newLine(rma, { quantity: 2 })
    await receive(rma, [[free, 1], [sold, 1]])
    const child = (parent: string, seq: number, pieces: number, changes: Record<string, unknown> = {}): [string, ...unknown[]] => [
      copyText('ReturnLine'),
      JSON.stringify({ id: randomUUID(), seq, quantity: pieces, receivedQuantity: 0, receivedAt: null, receiptId: null, parentLineId: parent, ...changes }),
      parent,
    ]
    // The rest of the free row: a FREE row split from it, with its words and wish.
    await together([`UPDATE "ReturnLine" SET quantity = 1, version = version + 1 WHERE id = $1::uuid`, free], child(free, 30, 2))
    expect(await admin(`SELECT kind::text AS kind, quantity, "outcomeWanted"::text AS wish FROM "ReturnLine" WHERE "parentLineId" = $1`, [free])).toEqual([{ kind: 'FREE', quantity: 2, wish: 'REPAIR' }])
    // A split keeps its parent's kind: a free row split from a SOLD line is refused.
    await expect(
      together(
        [`UPDATE "ReturnLine" SET quantity = 1, version = version + 1 WHERE id = $1::uuid`, sold],
        child(sold, 40, 1, { kind: 'FREE', invoiceLineId: null, unitPrice: null, description: 'The rest, in other words' }),
      ),
    ).rejects.toThrow(/is split from line .* with its kind/)
    await together([`UPDATE "ReturnLine" SET quantity = 1, version = version + 1 WHERE id = $1::uuid`, sold], child(sold, 40, 1))
  })
})
