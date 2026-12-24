import { createHash } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { keysIn, MONEY_KEY, officeWorld, type Json, type OfficeWorld } from '../orders/testing/office-world'

/**
 * owb-of2 step 4 (order workflow, plan.md § 5f "Design desk", R20): GET /design-desk on the office world (../orders/testing/office-world.ts:
 * SEED-SO-0001/-0002/-0003 are customer P1's, SEED-RQ-0001 a Sent request of P1). The designer is ASKED on SEED-SO-0001 (a mention)
 * and GIVEN SEED-RQ-0001 by Sales; an open design proof waits on a line of SEED-SO-0001, an open artwork on SEED-SO-0002 (planted,
 * the database's rules off). Written, not run (Owner rule). Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/sales/design-desk`.
 *
 *   DD-1  the designer sees only its own orders in every list: asked (HELP_ASKED, GIVEN), approvals, floor, codes (F1 owb-of-f1a: S3's
 *         placedOf is on main, so `codes` is a list now — only orders it is on, each "placed of pages" with pages ≥ 1)
 *   DD-2  Sales (orders.view) sees every order's approvals; asked lists the follow rows of each customer's Factory designer
 *   DD-3  the customer's Factory designer slot: its confirmed open orders come as CONFIRMED; a mention stays HELP_ASKED
 *   DD-4  no price key anywhere; neither right 403; another customer's role sees none of P1's rows
 *   DD-5  gh-s1-desk (E4): the NEWEST design request of a record decides its card — a refused one is "A change is asked"; a newer ask
 *         replaces it (OPEN waits again); an older answer under a newer ask is no card
 *   DD-6  session 6 (N22): a file that shows prices is never a picture on the desk for a person without the price right: the next picture is
 *         taken, or none (the order's chosen picture, then its first line's style picture)
 *   owr-s2-5: DD-1 also — each floor ask carries its order's id (only an order the reader sees) and its basket's number, no worker
 */

vi.setConfig({ testTimeout: 180_000 })

let w: OfficeWorld
const proof = newId()
const artwork = newId()

beforeAll(async () => {
  w = await officeWorld('desk')
  const line = (await w.admin<{ id: string }>('SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1', [w.ids.so1]))[0]!
  const approval = (id: string, recordType: string, recordId: string, kind: string) => ({
    sql: `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, version, "createdAt", "updatedAt")
          VALUES ($1, $2, $3, $4, $5, $6, $7::"ApprovalKind", 'Made-up: is the logo right?', now() + interval '5 days', 'OPEN', 1, now(), now())`,
    values: [id, w.tenant, w.ids.company, recordType, recordId, w.ids.p1, kind],
  })
  await w.planted([
    { sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'SalesOrder', $3, $4, 'MENTIONED')`, values: [newId(), w.tenant, w.ids.so1, w.people.designer] },
    { sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, "createdById") VALUES ($1, $2, 'PortalOrderRequest', $3, $4, 'ADDED', $5)`, values: [newId(), w.tenant, w.ids.rq1, w.people.designer, w.people.sales] },
    approval(proof, 'SalesOrderLine', line.id, 'PROOF'),
    approval(artwork, 'SalesOrder', w.ids.so2, 'ARTWORK'),
  ])
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const desk = async (who: Parameters<OfficeWorld['get']>[0]) => {
  const answer = await w.get(who, '/design-desk')
  expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
  return answer.json() as { asked: Json[]; approvals: Json[]; codes: Json[] | null; floor: Json[] }
}

describe('DD-1 the designer sees only its own orders', () => {
  // owr-s1-f12a (OFFICE-ORDERS 45; P office.js:81 "customer · N pieces · state"): each card's pieces and state, office only, no money.
  it('owr-s1-f12a: the asked and approval cards carry their pieces (the lines, no charge) and their state (the nine words); an approval its customer', async () => {
    const answer = await desk('designer')
    const so1 = (await w.admin<{ pieces: number; status: string }>(`SELECT coalesce(sum(l.quantity), 0)::int AS pieces, (SELECT status::text FROM "SalesOrder" WHERE id = $1) AS status FROM "SalesOrderLine" l WHERE l."orderId" = $1 AND l.kind::text <> 'FEE'`, [w.ids.so1]))[0]!
    const asked = answer.asked.find((row) => row.id === w.ids.so1)!
    expect(asked.pieces).toBe(so1.pieces)
    expect(asked.pieces).toBeGreaterThan(0)
    expect(typeof asked.life).toBe('string')
    expect(answer.asked.find((row) => row.id === w.ids.rq1)).toMatchObject({ kind: 'REQUEST', life: 'SENT', pieces: expect.any(Number) })
    expect(answer.approvals[0]).toMatchObject({ orderId: w.ids.so1, party: { code: asked.party.code, name: asked.party.name }, pieces: so1.pieces, life: asked.life })
  })

  // owr-s1-f12b (OFFICE-ORDERS 45; P core.js:749): what an order's card sends at once — its own picture and language; a request: none.
  it('owr-s1-f12b: an order\'s card carries its send (the order\'s picture and language, null with no picture); a request\'s card none', async () => {
    const answer = await desk('designer')
    const row = (await w.admin<{ pictureFileId: string | null; language: string }>('SELECT "pictureFileId", language FROM "SalesOrder" WHERE id = $1', [w.ids.so1]))[0]!
    const expected = row.pictureFileId ? { pictureFileId: row.pictureFileId, language: row.language === 'en' ? 'en' : 'it' } : null
    expect(answer.asked.find((one) => one.id === w.ids.so1)!.send).toEqual(expected)
    expect(answer.approvals[0]!.send).toEqual(expected)
    expect(answer.asked.find((one) => one.id === w.ids.rq1)!.send).toBeNull()
  })

  it('asked: SO-0001 (asked in the thread) and RQ-0001 (given); approvals: only SO-0001\'s; codes only of SO-0001', async () => {
    const answer = await desk('designer')
    expect(answer.asked.map((row) => [row.id, row.kind, row.why]).sort()).toEqual([[w.ids.rq1, 'REQUEST', 'GIVEN'], [w.ids.so1, 'ORDER', 'HELP_ASKED']].sort())
    expect(answer.asked.find((row) => row.id === w.ids.so1)).toMatchObject({ number: 'SEED-SO-0001', party: { code: expect.any(String) } })
    expect(answer.approvals.map((row) => row.approvalId)).toEqual([proof])
    expect(answer.approvals[0]).toMatchObject({ orderId: w.ids.so1, kind: 'PROOF', state: 'OPEN' })
    expect(Array.isArray(answer.codes)).toBe(true)
    for (const row of answer.codes!) {
      expect(row.orderId).toBe(w.ids.so1)
      expect(Number(row.pages)).toBeGreaterThanOrEqual(1)
      expect(Number(row.placed)).toBeLessThanOrEqual(Number(row.pages))
    }
    expect(answer.floor.every((row) => row.orderNumber === null || row.orderNumber === 'SEED-SO-0001')).toBe(true)
    // owr-s2-5 (O4, O6): a floor ask's order id is only ever an order this reader sees; its basket a number or null; no worker
    for (const row of answer.floor) {
      expect(row.orderId === null || row.orderId === w.ids.so1, JSON.stringify(row)).toBe(true)
      expect(row.basketCode === null || typeof row.basketCode === 'string').toBe(true)
      // owr-s5-f1 (look18 N4): the basket's NAME ("B-…"), never its card code "BN-…"
      expect(row.basketCode === null || !row.basketCode.startsWith('BN-')).toBe(true)
      // owr-s5-f1 (pin moved: + department, may — FLOOR finish audit rows 1-2): still never the worker who asked.
      expect(Object.keys(row).sort()).toEqual(['basketCode', 'callId', 'department', 'may', 'orderId', 'orderNumber', 'since', 'state', 'what'])
      expect(['ASKED', 'TAKEN', 'WITH_CUSTOMER']).toContain(row.state)
      const may = row.may as { askCustomer: boolean; giveAnswer: boolean }
      expect(may.askCustomer && may.giveAnswer).toBe(false)
      expect(may.giveAnswer).toBe(may.giveAnswer && row.state === 'WITH_CUSTOMER')
      expect(row.department === null || typeof (row.department as { shortName?: unknown }).shortName === 'string').toBe(true)
    }
    expect(JSON.stringify(answer)).not.toContain('SEED-SO-0002')
  })
})

describe('DD-2 Sales sees all', () => {
  it('every order\'s open approvals; asked only of a customer\'s own Factory designer', async () => {
    const answer = await desk('sales')
    expect(answer.approvals.map((row) => row.approvalId).sort()).toEqual([proof, artwork].sort())
    // The designer is not P1's Factory designer yet: its follow rows are not a designer's work for Sales' desk.
    expect(answer.asked).toEqual([])
  })
})

describe('DD-3 the Factory designer slot opens nothing (the designer\'s wall)', () => {
  it('P1\'s Factory designer: the same desk as before — only the orders it is on; Sales now sees them asked', async () => {
    const before = await desk('designer')

    await w.planted([
      {
        sql: `INSERT INTO "PortalSettings" (id, "tenantId", "partyId", "portalOn", "factoryDesignerId", "factoryDesignerSetAt", "createdAt", "updatedAt")
              VALUES ($1, $2, $1, false, $3, now(), now(), now())
              ON CONFLICT (id) DO UPDATE SET "factoryDesignerId" = $3, "factoryDesignerSetAt" = now()`,
        values: [w.ids.p1, w.tenant, w.people.designer],
      },
    ])
    const answer = await desk('designer')
    expect(answer.asked.map((row) => [row.id, row.why])).toEqual(before.asked.map((row) => [row.id, row.why]))
    expect(answer.approvals.map((row) => row.approvalId)).toEqual([proof]) // not the artwork of the customer's other order
    expect(JSON.stringify(answer)).not.toContain('SEED-SO-0002')
    // Its design goes to the office first; Sales' goes to the customer.
    for (const row of [...answer.asked, ...answer.approvals]) expect(row.toOffice, JSON.stringify(row)).toBe(true)
    const sales = await desk('sales')
    expect(sales.asked.map((row) => row.id)).toEqual(expect.arrayContaining([w.ids.so1, w.ids.rq1]))
    for (const row of [...sales.asked, ...sales.approvals]) expect(row.toOffice).toBe(false)
  })
})

describe('DD-3b the customer\'s "change it" goes to the office, not to the designer', () => {
  it('the proof of the order the designer is on is refused: a change card for Sales, nothing on the designer\'s desk', async () => {
    await w.planted([{ sql: `UPDATE "ApprovalRequest" SET status = 'REFUSED', "answeredAt" = now(), answer = 'Made-up: move the logo up.' WHERE id = $1`, values: [proof] }])
    try {
      expect((await desk('sales')).approvals.find((row) => row.approvalId === proof)).toMatchObject({ state: 'REFUSED' })
      const answer = await desk('designer')
      expect(answer.approvals).toEqual([])
      expect(JSON.stringify(answer)).not.toContain('move the logo up')
    } finally {
      await w.planted([{ sql: `UPDATE "ApprovalRequest" SET status = 'OPEN', "answeredAt" = NULL, answer = NULL WHERE id = $1`, values: [proof] }])
    }
  })
})

describe('DD-4 the walls', () => {
  it('no price key; neither right 403; another customer\'s role sees none of P1\'s rows', async () => {
    for (const who of ['designer', 'sales'] as const) expect([...keysIn(await desk(who))].filter((key) => MONEY_KEY.test(key)), who).toEqual([])
    expect((await w.get('nobody', '/design-desk')).statusCode).toBe(403)
    const other = await desk('onlyP4')
    expect(JSON.stringify(other)).not.toContain('SEED-SO-000')
    expect(other.approvals).toEqual([])
  })
})

describe('DD-5 gh-s1-desk (E4): a change asked stays on the desk until a newer ask', () => {
  it('the customer refuses SO-0002\'s artwork: its newest request is REFUSED (a change card); sent again: the new OPEN one only', async () => {
    const refused = newId()
    const again = newId()
    const design = (id: string, status: 'REFUSED' | 'OPEN', at: string) => ({
      sql: status === 'REFUSED'
        ? `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, "answeredAt", answer, "createdAt", "updatedAt")
           VALUES ($1, $2, $3, 'SalesOrder', $4, $5, 'ARTWORK', 'Made-up: is the logo right?', now() + interval '5 days', 'REFUSED', now(), 'Made-up: the logo is too small.', now() + interval '${at}', now())`
        : `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, version, "createdAt", "updatedAt")
           VALUES ($1, $2, $3, 'SalesOrder', $4, $5, 'ARTWORK', 'Made-up: is the logo right now?', now() + interval '5 days', 'OPEN', 1, now() + interval '${at}', now())`,
      values: [id, w.tenant, w.ids.company, w.ids.so2, w.ids.p1],
    })
    await w.planted([design(refused, 'REFUSED', '1 second')])
    let answer = await desk('sales')
    const so2 = answer.approvals.filter((row) => row.orderId === w.ids.so2)
    expect(so2.map((row) => row.approvalId)).toEqual([refused]) // the older OPEN artwork is history under the newer answer
    expect(so2[0]).toMatchObject({ kind: 'ARTWORK', state: 'REFUSED' })
    expect(answer.approvals.map((row) => row.approvalId)).toContain(proof) // another record's newest stays its own card
    // The office takes that no back: a change that nobody asks for is no card.
    const back = (set: string) => w.planted([{ sql: `UPDATE "ApprovalRequest" SET ${set} WHERE id = $1`, values: [refused] }])
    await back(`"reversedAt" = now(), "reversedById" = '${newId()}', "reverseReason" = 'Made-up: it was about another picture'`)
    expect((await desk('sales')).approvals.filter((row) => row.orderId === w.ids.so2)).toEqual([])
    await back('"reversedAt" = NULL, "reversedById" = NULL, "reverseReason" = NULL')
    await w.planted([design(again, 'OPEN', '2 seconds')])
    answer = await desk('sales')
    expect(answer.approvals.filter((row) => row.orderId === w.ids.so2).map((row) => ({ id: row.approvalId, state: row.state }))).toEqual([{ id: again, state: 'OPEN' }])
  })
})

// ── session 6 (Owner round 2026-12-17, N22): THE rule of a file that shows prices (factory-domain files/priced) on the desk's pictures ──
describe('DD-6 a priced file never shows on the design desk for a person without the price right', () => {
  const chosen = newId()
  const stylePicture = newId()
  /** The picture of SEED-SO-0001's card (the designer is asked on it: a card on everyone's desk once the designer is P1's). */
  const pictureOf = async (who: 'designer' | 'sales' | 'priced'): Promise<Json | null> => {
    const card = (await desk(who)).asked.find((row) => row.id === w.ids.so1)
    expect(card, who).toBeDefined()
    return card!.picture as Json | null
  }
  const priced = (ids: readonly string[], value: boolean) => w.planted([{ sql: 'UPDATE "StoredFile" SET priced = $2 WHERE id = ANY($1::uuid[])', values: [ids, value] }])

  beforeAll(async () => {
    const line = (await w.admin<{ styleId: string }>(`SELECT "styleId" FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind <> 'FEE' AND NOT "takenOut" ORDER BY seq LIMIT 1`, [w.ids.so1]))[0]!
    const photo = (id: string, recordType: string, recordId: string, name: string) => ({
      sql: `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "availableAt", "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, $5, 'PHOTO', $6, 'image/jpeg', 100, $7, $8, $9, 'AVAILABLE', ARRAY['OFFICE']::"FileAudience"[], now(), now(), now())`,
      values: [id, w.tenant, w.ids.company, recordType, recordId, name, createHash('sha256').update(id).digest('hex'), newId(), `t/${w.tenant}/made-up/${id}`],
    })
    await w.planted([
      {
        sql: `INSERT INTO "PortalSettings" (id, "tenantId", "partyId", "portalOn", "factoryDesignerId", "factoryDesignerSetAt", "createdAt", "updatedAt")
              VALUES ($1, $2, $1, false, $3, now(), now(), now())
              ON CONFLICT (id) DO UPDATE SET "factoryDesignerId" = $3, "factoryDesignerSetAt" = now()`,
        values: [w.ids.p1, w.tenant, w.people.designer],
      },
      photo(chosen, 'SalesOrder', w.ids.so1, 'Made-up order picture.jpg'),
      photo(stylePicture, 'Style', line.styleId, 'Made-up style picture.jpg'),
      { sql: 'UPDATE "SalesOrder" SET "pictureFileId" = $2 WHERE id = $1', values: [w.ids.so1, chosen] },
      { sql: 'UPDATE "StyleImage" SET "isMain" = false WHERE "styleId" = $1', values: [line.styleId] },
      { sql: `INSERT INTO "StyleImage" (id, "tenantId", "styleId", "fileId", kind, "isMain") VALUES ($1, $2, $3, $4, 'PHOTO', true)`, values: [newId(), w.tenant, line.styleId, stylePicture] },
    ])
  })

  it('neither file shows prices: everyone sees the order’s chosen picture', async () => {
    for (const who of ['designer', 'sales', 'priced'] as const) expect(await pictureOf(who), who).toMatchObject({ fileId: chosen })
  })

  it('the chosen picture shows prices: without the price right the style’s picture is taken; a person who sees prices keeps the chosen one', async () => {
    await priced([chosen], true)
    for (const who of ['designer', 'sales'] as const) expect(await pictureOf(who), who).toMatchObject({ fileId: stylePicture })
    expect(await pictureOf('priced')).toMatchObject({ fileId: chosen })
  })

  it('both show prices: no picture without the price right; a person who sees prices sees the chosen one', async () => {
    await priced([chosen, stylePicture], true)
    for (const who of ['designer', 'sales'] as const) expect(await pictureOf(who), who).toBeNull()
    expect(await pictureOf('priced')).toMatchObject({ fileId: chosen })
  })
})
