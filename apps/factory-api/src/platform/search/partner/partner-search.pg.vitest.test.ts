import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
// B-TH-097: the office's message entries never reach a portal search.
import { newId } from '@nexus/factory-domain/core/ids'
import { callerFor, command } from '../../../core/command'
import { systemContext } from '../../outbox/system'
import { ensureThread, writeMessage } from '../../threads/threads'
import { indexEvent } from '../indexing'
import { loadIndexers } from '../registry'
import { fileURLToPath } from 'node:url'
import { inTenant, partnerWorld, signIn, type PartnerWorld } from './testing/world'

/**
 * Portal search (B-W2b-168; SAL-084) on the local stack, through the real app: the base seeds in one namespace, the search
 * index built from them by the indexers (as the worker does), real portal sign-ins by e-mail code. A partner finds its own
 * records by their reference (first) and ours, grouped by its portal (orders, documents, jobs, pos), through the partner
 * role's wall: never another party's record, a record of a kind its portal does not show, a record it does not know yet
 * (a quote never sent, a delivery not shipped, a job not issued), an invoice without the price grain, or a match on a word
 * only the office sees. Run with `node scripts/factory/run-pg-tests.mjs platform/search/partner`.
 */

let h: Harness
let world: PartnerWorld
let buyer: Browser
let viewer: Browser
let orders: Browser
let workshop: Browser
const NS = 'ps168'

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const search = async (browser: Browser, query: string): Promise<Json> => {
  const answer = await browser.get(`/portal/search?${query}`)
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  return answer.body
}
const q = (text: string, more = '') => `q=${encodeURIComponent(text)}${more}`
const all = (answer: Json): Json[] => answer.groups.flatMap((group: Json) => group.results)

beforeAll(async () => {
  h = await startHarness('portal_search')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  buyer = await signIn(h, world, world.people.buyer)
  viewer = await signIn(h, world, world.people.viewer)
  orders = await signIn(h, world, world.people.orders)
  workshop = await signIn(h, world, world.people.workshop)
}, 600_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('SAL-084: a customer finds its records by its references and ours', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('their PO number typed whole finds their order first, as theirs', async () => {
    const answer = await search(buyer, q('SEED-PO-77'))
    expect(answer.groups[0].group).toBe('orders')
    // th2-backend step 7 (threads plan §0.5): "ours" is the customer's own order number ("#1"), never the office's SO-… series.
    expect(all(answer)[0]).toMatchObject({ recordType: 'SalesOrder', theirRef: 'SEED-PO-77', ourRef: expect.stringMatching(/^#\d+$/), group: 'orders', match: 'theirs', status: expect.any(String) })
    // Part of it finds it too (every word inside the partner's fields).
    expect(all(await search(buyer, q('po-77'))).find((result) => result.theirRef === 'SEED-PO-77')).toMatchObject({ match: 'words' })
  })

  it('two letters are enough: a short number alone finds their order (no word is long enough to be looked up as a similar one)', async () => {
    expect(all(await search(buyer, q('77'))).find((result) => result.theirRef === 'SEED-PO-77')).toMatchObject({ recordType: 'SalesOrder', match: 'words' })
  })

  it('our office number (printed on the confirmation it holds) still finds it, shown by its own number; Enter opens the one reference typed whole', async () => {
    const answer = await search(buyer, q('seed-so-0001'))
    expect(all(answer)[0]).toMatchObject({ recordType: 'SalesOrder', ourRef: expect.stringMatching(/^#\d+$/), match: 'words' })
    // th2-backend step 7: the order's hit never names the office's series (a delivery note — a legal document — keeps its own).
    expect(JSON.stringify(answer.groups.find((group: { group: string }) => group.group === 'orders'))).not.toMatch(/SEED-SO-/)
    const quote = await search(buyer, q('SEED-RFQ-12'))
    expect(quote.single).toMatchObject({ recordType: 'Quote', ourRef: expect.stringMatching(/^#\d+$/), theirRef: 'SEED-RFQ-12', match: 'theirs' })
  })

  it('finds a delivery once shipped and its documents, grouped as the portal shows them', async () => {
    // owb-po-f1e (the brand wall): the office's number still finds the delivery (matched as a word), shown by its live DDT (144; the
    // cancelled 143 never), never by SEED-SH-0001.
    const delivery = all(await search(buyer, q('SEED-SH-0001'))).find((result) => result.recordType === 'Shipment')
    expect(delivery).toMatchObject({ group: 'orders', match: 'words', status: 'SHIPPED', ourRef: expect.stringMatching(/^144\//) })
    expect(JSON.stringify(delivery)).not.toMatch(/SH-\d/)
    // The draft delivery is the office's.
    expect((await search(buyer, q('SEED-SH-0002'))).found).toBe(0)
    const [ddt] = await admin<{ number: string }>('SELECT number FROM "Ddt" WHERE "tenantId" = $1 AND "partyId" = $2 ORDER BY number LIMIT 1', [world.tenantId, world.p1])
    const documents = await search(buyer, q(ddt!.number, '&group=documents'))
    expect(documents.groups.map((group: Json) => group.group)).toEqual(['documents'])
    expect(all(documents).find((result) => result.recordType === 'Ddt')).toMatchObject({ ourRef: ddt!.number, group: 'documents' })
    // owb-po-f1b (the brand wall): a delivery's DDT says its order by the customer's own number ("#12"), never the office's SH-….
    for (const result of all(documents).filter((entry) => entry.recordType === 'Ddt')) expect(result.subtitle ?? '').not.toMatch(/SH-\d/)
    expect(all(documents).filter((entry) => entry.recordType === 'Ddt').some((entry) => /^#\d+$/.test(entry.subtitle ?? ''))).toBe(true)
  })

  it('an invoice only with the price grain (a buyer yes, a viewer no), never an amount', async () => {
    const [invoice] = await admin<{ number: string }>('SELECT number FROM "Invoice" WHERE "tenantId" = $1 AND "partyId" = $2 AND number IS NOT NULL ORDER BY number LIMIT 1', [world.tenantId, world.p1])
    const found = await search(buyer, q(invoice!.number))
    const result = all(found).find((entry) => entry.recordType === 'Invoice')
    expect(result).toMatchObject({ ourRef: invoice!.number, group: 'documents', match: 'ours' })
    expect(Object.keys(result!).sort()).toEqual(['date', 'group', 'match', 'ourRef', 'recordId', 'recordType', 'status', 'subtitle', 'theirRef'])
    expect(all(await search(viewer, q(invoice!.number))).find((entry) => entry.recordType === 'Invoice')).toBeUndefined()
  })

  it('never another party’s record, a quote never sent, or a word only the office sees', async () => {
    expect((await search(buyer, q('SEED-PO-0001'))).found).toBe(0)
    expect((await search(buyer, q('SEED-OC-2201'))).found).toBe(0)
    expect((await search(buyer, q('SEED-Q-0002'))).found).toBe(0)
    // The index holds the customer's name in its orders' text; the partner fields do not: nothing is found by it.
    const [party] = await admin<{ legalName: string }>('SELECT "legalName" FROM "Party" WHERE id = $1', [world.p1])
    const indexed = await admin(`SELECT 1 FROM "SearchEntry" WHERE "tenantId" = $1 AND "partyId" = $2 AND "recordType" = 'SalesOrder' AND strpos("searchText", lower($3)) > 0`, [world.tenantId, world.p1, party!.legalName.split(' ')[0]])
    expect(indexed.length).toBeGreaterThan(0)
    expect(all(await search(buyer, q(party!.legalName))).filter((result) => result.recordType === 'SalesOrder')).toEqual([])
  })

  it('reads a short query as too short and refuses a person without search', async () => {
    expect(await search(buyer, q('S'))).toMatchObject({ tooShort: true, groups: [], found: 0 })
    const commentOnly = await signIn(h, world, world.people.commentOnly)
    expect((await commentOnly.get(`/portal/search?${q('SEED-PO-77')}`)).status).toBe(403)
    expect((await h.app.inject({ method: 'GET', url: `/portal/search?${q('SEED-PO-77')}` })).statusCode).toBe(401)
  })
})

describe('the search opens no door that a person’s role keeps closed', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  /** Everything a person of P1 finds by the numbers the office index holds for P1. */
  const foundBy = async (browser: Browser, numbers: readonly string[]): Promise<Set<string>> => {
    const found = new Set<string>()
    for (const number of numbers) for (const row of all(await search(browser, q(number)))) found.add(row.recordType)
    return found
  }
  async function personOf(role: string): Promise<Browser> {
    const who = { id: newId(), email: `${role}.${NS}@studio-alpha.example`, name: `Seed ${role}` }
    await inTenant(h, world, async (client) => {
      const { id: roleId } = await client.role.findFirstOrThrow({ where: { audience: 'PARTNER', key: role }, select: { id: true } })
      await client.user.create({ data: { id: who.id, email: who.email, displayName: who.name, status: 'ACTIVE', audience: 'PARTNER', partyId: world.p1, partnerKind: 'CUSTOMER', locale: 'en' }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: who.id, roleId, allCompanies: true, partyIds: [world.p1], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    })
    return signIn(h, world, who)
  }

  it('its own number of one digit ("#1") finds the records that carry it whole, and never the same number of another brand', async () => {
    const own = await admin<{ seq: number; id: string; mine: boolean }>(
      `SELECT "customerSeq" AS seq, id, "partyId" = $2 AS mine FROM "SalesOrder" WHERE "tenantId" = $1 AND "customerSeq" < 10
       UNION ALL SELECT "customerSeq", id, "partyId" = $2 FROM "ReturnAuthorisation" WHERE "tenantId" = $1 AND "customerSeq" < 10`,
      [world.tenantId, world.p1],
    )
    const numbers = [...new Set(own.filter((row) => row.mine).map((row) => row.seq))]
    expect(numbers.length).toBeGreaterThan(0)
    // Not an empty test: another brand counts from one, too.
    expect(own.some((row) => !row.mine && numbers.includes(row.seq))).toBe(true)
    for (const seq of numbers) {
      const answer = await search(buyer, q(`#${seq}`, '&limit=50'))
      const found = all(answer)
      expect(answer.tooShort).toBe(false)
      expect(found.map((result) => (result.theirRef === `#${seq}` ? result.theirRef : result.ourRef)), `#${seq}`).toEqual(found.map(() => `#${seq}`))
      const ids = found.map((result) => result.recordId)
      expect(own.some((row) => row.mine && row.seq === seq && ids.includes(row.id)), `#${seq}: one of mine`).toBe(true)
      expect(own.filter((row) => !row.mine && ids.includes(row.id)), `#${seq}: another brand's`).toEqual([])
    }
    // A digit alone, or no number: as before.
    for (const short of ['1', '#', '#0', '#a']) expect((await search(buyer, q(short))).tooShort, short).toBe(true)
  })

  it('a designer finds no invoice, delivery note, return or complaint; finance no sample; each finds what its own pages show', async () => {
    // what a customer types: its own reference, its own number of a case ("#3"), the number on a paper
    const typed = await admin<{ word: string | null }>(
      `SELECT "customerRef" AS word FROM "SalesOrder" WHERE "tenantId" = $1 AND "partyId" = $2
       UNION SELECT number FROM "SearchEntry" WHERE "tenantId" = $1 AND "partyId" = $2 AND "recordType" IN ('Ddt', 'Invoice', 'SampleRound')
       UNION SELECT "customerRef" FROM "ReturnAuthorisation" WHERE "tenantId" = $1 AND "partyId" = $2
       UNION SELECT '#' || "customerSeq" FROM "ReturnAuthorisation" WHERE "tenantId" = $1 AND "partyId" = $2
       UNION SELECT '#' || "customerSeq" FROM "Complaint" WHERE "tenantId" = $1 AND "partyId" = $2 ORDER BY 1`,
      [world.tenantId, world.p1],
    )
    const numbers = typed.flatMap(({ word }) => (word && word.length > 1 ? [word] : []))
    const [designer, finance] = [await personOf('customer-designer'), await personOf('customer-finance')]
    const buyers = await foundBy(buyer, numbers)
    // not an empty test: the buyer finds papers and a case of the same party
    expect(buyers.has('SalesOrder')).toBe(true)
    expect(buyers.has('Ddt') || buyers.has('Invoice')).toBe(true)
    expect(buyers.has('ReturnAuthorisation') || buyers.has('Complaint')).toBe(true)

    const designers = await foundBy(designer, numbers)
    for (const type of ['Ddt', 'Invoice', 'ReturnAuthorisation', 'Complaint', 'RepairOrder']) expect(designers.has(type), `designer: ${type}`).toBe(false)
    expect(designers.has('SalesOrder')).toBe(true)

    const finances = await foundBy(finance, numbers)
    for (const type of ['SampleRound', 'Style']) expect(finances.has(type), `finance: ${type}`).toBe(false)
    expect(finances.has('Ddt') || finances.has('Invoice')).toBe(true)
  })
})

describe('SAL-084: a supplier and a workshop find what their portal shows', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a supplier finds its PO by its confirmation number, by its article code and by our number', async () => {
    const confirmation = await search(orders, q('SEED-OC-2201'))
    expect(confirmation.groups[0].group).toBe('pos')
    expect(confirmation.single).toMatchObject({ recordType: 'PurchaseOrder', ourRef: 'SEED-PO-0001', theirRef: 'SEED-OC-2201', match: 'theirs' })
    // Their article code is not in the office index: the PO's own lines find it.
    expect(all(await search(orders, q('SEED-ART-300')))[0]).toMatchObject({ recordType: 'PurchaseOrder', ourRef: 'SEED-PO-0001', match: 'words' })
    expect(all(await search(orders, q('SEED-PO-0001')))[0]).toMatchObject({ recordType: 'PurchaseOrder', match: 'ours' })
    // A customer's order is not on a supplier's portal.
    expect((await search(orders, q('SEED-SO-0001'))).found).toBe(0)
  })

  it('a workshop does not find a job not issued to it yet, nor the supplier side of its party', async () => {
    expect((await search(workshop, q('SEED-SC-0001'))).found).toBe(0)
    expect((await search(workshop, q('SEED-PO-0001'))).found).toBe(0)
  })
})

describe('our claim is found by whoever sent us the goods, and by nobody else', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('two workshops, one claim: its own finds it by our number, the order’s and its delivery note’s, once we sent it; the other finds nothing', async () => {
    const other = newId()
    const who = { id: newId(), email: `jobs2.${NS}@workshop-gamma.example`, name: 'Gina Jobs' }
    await inTenant(h, world, async (client) => {
      await client.party.create({ data: { id: other, code: `P${other.slice(-6)}`, kind: 'ORGANISATION', legalName: 'Workshop Gamma S.r.l.', roles: ['SUBCONTRACTOR'] }, select: { id: true } })
      await client.portalSettings.create({ data: { id: other, partyId: other, portalOn: true }, select: { id: true } })
      const { id: roleId } = await client.role.findFirstOrThrow({ where: { audience: 'PARTNER', key: 'subcontractor-jobs' }, select: { id: true } })
      await client.user.create({ data: { id: who.id, email: who.email, displayName: who.name, status: 'ACTIVE', audience: 'PARTNER', partyId: other, partnerKind: 'SUBCONTRACTOR', locale: 'en' }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: who.id, roleId, allCompanies: true, partyIds: [other], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    })
    const second = await signIn(h, world, who)
    const [claim] = await admin<{ id: string; number: string; po: string; ddt: string }>(
      `SELECT c.id, c.number, p.number AS po, r."supplierDdtNumber" AS ddt FROM "SupplierClaim" c JOIN "PurchaseOrder" p ON p.id = c."purchaseOrderId" JOIN "GoodsReceipt" r ON r.id = c."goodsReceiptId" WHERE c."tenantId" = $1 AND c."partyId" = $2 AND c.status = 'DRAFT' LIMIT 1`,
      [world.tenantId, world.p2],
    )
    expect(claim, 'the seeds hold a claim we did not send yet').toBeDefined()
    const words = [claim!.number, claim!.po, claim!.ddt]
    const claimsOf = async (browser: Browser, word: string) => all(await search(browser, q(word))).filter((result) => result.recordType === 'SupplierClaim')
    for (const browser of [workshop, orders]) expect(await claimsOf(browser, claim!.number)).toEqual([])
    const status = async (to: string) => {
      await admin('SET session_replication_role = replica')
      try {
        await admin(`UPDATE "SupplierClaim" SET status = $2::"SupplierClaimStatus", "sentAt" = CASE WHEN $2 = 'SENT' THEN now() END WHERE id = $1`, [claim!.id, to])
      } finally {
        await admin('SET session_replication_role = DEFAULT')
      }
    }
    await status('SENT')
    try {
      for (const browser of [workshop, orders]) for (const word of words) expect(await claimsOf(browser, word), word).toEqual([expect.objectContaining({ recordId: claim!.id, group: 'returns', ourRef: claim!.number, theirRef: claim!.ddt, subtitle: claim!.po })])
      // The order itself still comes first for who reads our orders; a workshop finds the claim and no order.
      expect(all(await search(orders, q(claim!.po)))[0]).toMatchObject({ recordType: 'PurchaseOrder' })
      for (const word of words) expect((await search(second, q(word))).found, word).toBe(0)
      expect((await second.get(`/portal/claims/${claim!.id}`)).status).toBe(404)
    } finally {
      await status('DRAFT')
    }
  })
})

// ---- B-TH-097 (threads plan TH-9, G11; wall test T28): message text is in the office's search index; a portal session never
// searches messages — not another customer's, not its own, never an office note.
describe('B-TH-097: the portal search never reaches a message', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a word only in messages finds nothing in any portal, though the office index holds it', async () => {
    const [order] = await admin<{ id: string }>('SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = $2', [world.tenantId, 'SEED-SO-0001'])
    const system = () => callerFor(h.database, systemContext(world.tenantId, `ps097-${newId()}`))
    await command(system(), { name: 'test.messages', input: { order: order!.id } }, async (tools) => {
      const { thread } = await ensureThread(tools, { type: 'SalesOrder', id: order!.id }, world.officeId)
      await writeMessage(tools, thread, { direction: 'OUTBOUND', channel: 'EMAIL', author: { kind: 'USER', id: world.officeId, name: 'Seed Owner' }, bodyText: 'Made-up: the qwyxblorf lining arrives on Friday.' })
      await writeMessage(tools, thread, { direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'USER', id: world.officeId, name: 'Seed Owner' }, bodyText: 'Made-up office note: qwyxblorf is late at the supplier.' })
      return null
    })
    const indexers = await loadIndexers(fileURLToPath(new URL('../../..', import.meta.url)))
    for (const row of await admin(`SELECT * FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'thread.message_posted' AND subject = $2`, [world.tenantId, order!.id])) {
      await indexEvent(system(), indexers, { eventId: row.id, type: row.type, version: row.version, context: row.context, tenantId: row.tenantId, companyId: row.companyId, siteId: row.siteId, subject: row.subject, correlationId: row.correlationId, causationId: row.causationId, source: row.source, occurredAt: new Date(row.occurredAt).toISOString(), payload: row.payload })
    }
    const entries = await admin<{ partyId: string | null }>(`SELECT "partyId" FROM "SearchEntry" WHERE "tenantId" = $1 AND "recordType" = 'Message' AND "searchText" LIKE '%qwyxblorf%'`, [world.tenantId])
    expect(entries.length).toBe(2)
    for (const browser of [buyer, viewer, orders, workshop]) {
      const answer = await search(browser, q('qwyxblorf'))
      expect(answer.found).toBe(0)
      expect(JSON.stringify(answer.groups)).not.toMatch(/Message|qwyxblorf/)
    }
  })
})
// ---- end B-TH-097

// ---- B-OP-044 (order page N6, lines-derived): a delivery is found by the PO of any order it carries (the customer's own).
describe('B-OP-044: a shared delivery is found by every order it carries', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it("SEED-SH-0001 with one garment of SEED-SO-0003 (put in past the guards) is found by SEED-SO-0003's PO too", async () => {
    const lineId = newId()
    await admin('SET session_replication_role = replica')
    try {
      await admin(
        `INSERT INTO "ShipmentLine" (id, "tenantId", "siteId", "partyId", "shipmentId", "workOrderId", "workOrderSizeId", "salesOrderLineId", size, quantity)
       SELECT $1, c."tenantId", c."siteId", s."partyId", s.id, c."workOrderId", c.id, c."salesOrderLineId", c.size, 1
         FROM "WorkOrderSize" c JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" JOIN "SalesOrder" o ON o.id = l."orderId", "Shipment" s
        WHERE o."tenantId" = $2 AND o.number = 'SEED-SO-0003' AND s."tenantId" = $2 AND s.number = 'SEED-SH-0001' LIMIT 1`,
        [lineId, world.tenantId],
      )
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
    try {
      const [other] = await admin<{ customerRef: string | null }>(`SELECT "customerRef" FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0003'`, [world.tenantId])
      expect(other?.customerRef).toBeTruthy()
      const found = all(await search(buyer, q(other!.customerRef!)))
      expect(found.find((result) => result.recordType === 'Shipment')).toMatchObject({ ourRef: expect.stringMatching(/^144\//) /* owb-po-f1e: its DDT */, status: 'SHIPPED' })
    } finally {
      await admin('SET session_replication_role = replica')
      try {
        await admin('DELETE FROM "ShipmentLine" WHERE id = $1', [lineId])
      } finally {
        await admin('SET session_replication_role = DEFAULT')
      }
    }
  })
})
// ---- end B-OP-044

// ---- B-OS-023 (order shipments 1/1, X2-B4): a number typed by hand the customer was given — the shipment's or a parcel's (an air
// waybill) — finds its delivery in the customer's portal. Written past the guards on SEED-SH-0001 (a third parcel): the search is
// what is tested.
describe('B-OS-023: a tracking number typed by hand finds the delivery', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the shipment’s and a parcel’s, for its own customer; a workshop never', async () => {
    const parcelId = newId()
    const [sh1] = await admin<{ id: string }>(`SELECT id FROM "Shipment" WHERE "tenantId" = $1 AND number = 'SEED-SH-0001'`, [world.tenantId])
    await admin('SET session_replication_role = replica')
    try {
      await admin(`UPDATE "Shipment" SET "manualTrackingNumber" = 'BRT-OS023-P001' WHERE id = $1`, [sh1!.id])
      await admin(`INSERT INTO "Parcel" (id, "tenantId", "siteId", "partyId", "shipmentId", seq, "manualTrackingNumber") SELECT $1, "tenantId", "siteId", "partyId", id, 3, 'AWB-OS023-P003' FROM "Shipment" WHERE id = $2`, [parcelId, sh1!.id])
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
    try {
      for (const typed of ['AWB-OS023-P003', 'BRT-OS023-P001']) {
        expect(all(await search(buyer, q(typed))).find((result) => result.recordType === 'Shipment'), typed).toMatchObject({ ourRef: expect.stringMatching(/^144\//) /* owb-po-f1e: its DDT */, status: 'SHIPPED' })
      }
      expect((await search(workshop, q('AWB-OS023-P003'))).found).toBe(0)
    } finally {
      await admin('SET session_replication_role = replica')
      try {
        await admin('DELETE FROM "Parcel" WHERE id = $1', [parcelId])
        await admin(`UPDATE "Shipment" SET "manualTrackingNumber" = NULL WHERE id = $1`, [sh1!.id])
      } finally {
        await admin('SET session_replication_role = DEFAULT')
      }
    }
  })
})
// ---- end B-OS-023
