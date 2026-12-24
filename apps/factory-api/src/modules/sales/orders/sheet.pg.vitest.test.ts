import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { linePlaceOf } from '@nexus/factory-domain/sales/orders-sheet/rules' // owr-s5-f1011 (SH-10)
import { basketFacts } from '../../production/baskets/board-store' // owr-s5-f1011 (SH-10): the expected place, from the board's facts
import { materialsOf } from '../portal-ordering/materials' // owr-s5-f1011 (SH-10): the leathers a "New: <kind>" line may pick
import { keysIn, MONEY_KEY, officeWorld, type Json, type OfficeWorld } from './testing/office-world'

/**
 * owb-of1 step 1 + 3 (order workflow, plan.md § 5b, § 5c; the Shape FIXED in owb-of1.md): GET /sales/orders/sheet on the office world
 * (./testing/office-world.ts). Written, not run (Owner rule: checks at the end). Run with
 * `node scripts/factory/run-pg-tests.mjs modules/sales/orders/sheet`.
 *
 *   SH-1  both kinds in ONE page: a Sent request (REQUEST) beside the confirmed orders (ORDER), newest change first
 *   SH-2  a party-limited role sees only its parties' rows — the REQUEST rows too
 *   SH-3  no price / amount / cost / margin / total key anywhere in the answer (for a price holder neither)
 *   SH-4  withdrawn rows hidden by default; `life=withdrawn` shows them; a draft under `life=drafts` and under all
 *   SH-5  an office number never on a REQUEST row; a Sent request carries its own RQ number
 *   SH-6  the designer (orders.view.own) lists only the rows it is on; not on → absent
 *   SH-7  the cursor walks without a repeat; a cursor that is not ours is 400
 *   SH-8  owb-of-wf2 (W1, W2): every filter's count is its rows' count under the same walls (also 0); `withdrawn=true` adds the
 *         withdrawn rows under All only
 *   SH-9  owb-of-wf2 (W5, W3): an ORDER row's departments (numbers and states only) behind the order's production wall — the designer
 *         on the order (orders.view.own alone) reads none; a REQUEST row (owr-s2-26, pin moved) its lines' route, every department
 *         TO_COME (owr-s2-26-departments.pg tests it in full); every row's last change names no floor worker
 *   SH-10 owr-s5-f1011 (plan-S2 F10 rows 38-39 + F11 row 40): an ORDER line's `place` (the department of its basket furthest behind,
 *         its problem flag only with workorders.view over the order), a REQUEST line none; a line's `sizeFile` (name, version) only with
 *         sales.measurements.view over the customer; a typed Draft / Sent line's `leather` (its Material choice, else its product's
 *         leathers, else a "New" line's order leathers; a text line none) only with orders.manage; a custom line's leather by its bare
 *         name (Q1b); a reader limited to another customer reads NONE of P1's lines — no place, no problem, no size file
 *   SH-11 N33: the filter bar (`f`) only narrows — its rows are rows of the same list without it, the counts follow it, a customer the
 *         reader does not reach finds nothing (no refusal that would name it), and a field the list does not know is 400
 */

vi.setConfig({ testTimeout: 180_000 })

let w: OfficeWorld
const draft = newId()

beforeAll(async () => {
  w = await officeWorld('sheet')
  // A Draft of P1 (planted from SEED-RQ-0001: never sent, so no number — and no customer number: owr-s2-26, the copied one broke the
  // unique (tenant, company, party, customerSeq) on main).
  await w.planted([
    {
      sql: `INSERT INTO "PortalOrderRequest" SELECT * FROM jsonb_populate_record(NULL::"PortalOrderRequest", (SELECT to_jsonb(r) || $2::jsonb FROM "PortalOrderRequest" r WHERE r.id = $1))`,
      values: [w.ids.rq1, JSON.stringify({ id: draft, number: null, customerSeq: null, status: 'DRAFT', sentAt: null, sentById: null, subject: 'Made-up team jackets', version: 1, updatedAt: new Date().toISOString() })],
    },
  ])
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const sheet = async (who: Parameters<OfficeWorld['get']>[0], query = '') => {
  const answer = await w.get(who, `/sales/orders/sheet${query}`)
  expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
  return answer.json() as { rows: Json[]; tiles: Json; counts: Record<'all' | 'drafts' | 'incoming' | 'confirmed' | 'production' | 'ready' | 'shipped' | 'delivered' | 'withdrawn', number>; nextCursor: string | null }
}

describe('SH-1 one list over both records', () => {
  it('a Sent request and the confirmed orders in one page, newest change first, in the ONE row shape', async () => {
    const page = await sheet('sales', '?limit=100')
    const kinds = new Set(page.rows.map((row) => row.kind))
    expect(kinds).toEqual(new Set(['ORDER', 'REQUEST']))
    expect(page.rows.map((row) => row.id)).toEqual(expect.arrayContaining([w.ids.so1, w.ids.rq1]))
    const request = page.rows.find((row) => row.id === w.ids.rq1)!
    expect(request).toMatchObject({ kind: 'REQUEST', life: 'SENT', where: null, promised: null, party: { id: w.ids.p1 } })
    // owb-of-wf5 (the Owner's "Follow the design": canEditOrder, the office types a SENT order's cells as a draft's): orders.manage → DRAFT.
    expect(request.may).toEqual({ confirm: true, deleteDraft: false, editLines: 'DRAFT' })
    // owb-of-wf2: + departments (W5) and lastChange (W3), additive. owr-s2-40 (moved pin, D3 a): + pictures (the row's front + back pair).
    // N16 (#3250): + byHand, factStatus; N32/N15/N14 (#3260): + unread, snippet, waitCounts — additive.
    // `late`: late by the one rule of Sales; null: it is not.
    // `beingPacked`: Packing still reports a basket of it, so the sheet says "Checked, being packed", not "Ready to ship" (a request: never).
    // `waitsFor`: whose yes a waiting order waits for (who manages it); `measuresToReview`: the reader looks at the rider's measures.
    expect(Object.keys(request).sort()).toEqual(['beingPacked', 'byHand', 'customerOnHold', 'daysLate', 'departments', 'factStatus', 'id', 'kind', 'lastChange', 'late', 'life', 'lines', 'may', 'measuresToReview', 'news', 'number', 'ours', 'partly', 'party', 'picture', 'pictures', 'pieces', 'promised', 'refused', 'restricted', 'snippet', 'subject', 'unread', 'version', 'waitCounts', 'waitsFor', 'wantedFor', 'where'])
    const order = page.rows.find((row) => row.id === w.ids.so1)!
    expect(order).toMatchObject({ kind: 'ORDER', number: 'SEED-SO-0001' })
    expect(order.where).toEqual(expect.objectContaining({ held: expect.any(Boolean) }))
    expect(Object.keys(page.tiles).sort()).toEqual(['inProduction', 'incoming', 'late', 'problems', 'readyToShip', 'waitingForPrint'])
    expect(page.tiles.incoming).toBeGreaterThanOrEqual(1)
    expect(Object.keys(page.counts).sort()).toEqual(['all', 'confirmed', 'delivered', 'drafts', 'incoming', 'production', 'ready', 'shipped', 'withdrawn'])
  })
})

describe('SH-2 the brand wall', () => {
  it('a role limited to another customer reads none of P1\'s rows, orders or requests', async () => {
    for (const life of ['all', 'drafts', 'incoming', 'withdrawn']) {
      const page = await sheet('onlyP4', `?life=${life}&limit=100`)
      for (const row of page.rows) expect(row.party.id, `${life} ${row.kind} ${row.id}`).toBe(w.ids.p4)
      expect(JSON.stringify(page.rows)).not.toContain('SEED-RQ-0001')
    }
  })
})

describe('SH-3 no money', () => {
  it('no price, amount, cost, margin or total key anywhere — for Sales and for a price holder alike', async () => {
    for (const who of ['sales', 'priced'] as const) {
      for (const life of ['all', 'drafts', 'withdrawn']) {
        const page = await sheet(who, `?life=${life}&limit=100`)
        expect([...keysIn(page)].filter((key) => MONEY_KEY.test(key)), `${who} ${life}`).toEqual([])
      }
    }
  })
})

describe('SH-4 withdrawn and drafts', () => {
  it('withdrawn rows only on ask; a draft under drafts and under all, counted in both', async () => {
    const all = (await sheet('sales', '?limit=100')).rows.map((row) => row.id)
    expect(all).not.toContain(w.ids.rq3)
    expect(all).toContain(draft)
    const { counts } = await sheet('sales', '?limit=1')
    expect(counts.all).toBe(counts.drafts + counts.incoming + counts.confirmed + counts.production + counts.ready + counts.shipped + counts.delivered)
    const withdrawn = await sheet('sales', '?life=withdrawn&limit=100')
    expect(withdrawn.rows.find((row) => row.id === w.ids.rq3)).toMatchObject({ kind: 'REQUEST', life: 'WITHDRAWN' })
    for (const row of withdrawn.rows) expect(row.life).toBe('WITHDRAWN')
    // Whose word it was: the ones we said no to, by name; one the customer withdrew, and a cancelled order, are not.
    const said = await w.admin<{ id: string; status: string }>('SELECT id, status::text AS status FROM "PortalOrderRequest" WHERE id = ANY($1::uuid[])', [withdrawn.rows.map((row) => row.id)])
    const refused = new Set(said.filter((row) => row.status === 'REFUSED').map((row) => row.id))
    for (const row of withdrawn.rows) expect(row.refused, row.id).toBe(refused.has(row.id))
    await w.planted([{ sql: `UPDATE "PortalOrderRequest" SET status = 'WITHDRAWN' WHERE id = $1`, values: [w.ids.rq3] }])
    expect((await sheet('sales', '?life=withdrawn&limit=100')).rows.find((row) => row.id === w.ids.rq3)).toMatchObject({ life: 'WITHDRAWN', refused: false })
    await w.planted([{ sql: `UPDATE "PortalOrderRequest" SET status = 'REFUSED' WHERE id = $1`, values: [w.ids.rq3] }])
    expect((await sheet('sales', '?life=withdrawn&limit=100')).rows.find((row) => row.id === w.ids.rq3)).toMatchObject({ life: 'WITHDRAWN', refused: true })
    const drafts = await sheet('sales', '?life=drafts&limit=100')
    expect(drafts.rows.find((row) => row.id === draft)).toMatchObject({ kind: 'REQUEST', life: 'DRAFT', number: null, subject: 'Made-up team jackets', may: { confirm: true, deleteDraft: true, editLines: 'DRAFT' } })
    for (const row of drafts.rows) expect(row.kind).toBe('REQUEST')
  })
})

describe('SH-5 the two numbers', () => {
  it('a REQUEST row carries its own number (or none), never an office order number', async () => {
    const orderNumbers = new Set((await w.admin<{ number: string }>(`SELECT number FROM "SalesOrder" WHERE "tenantId" = $1`, [w.tenant])).map((row) => row.number))
    for (const life of ['all', 'drafts', 'incoming', 'withdrawn']) {
      for (const row of (await sheet('sales', `?life=${life}&limit=100`)).rows.filter((entry) => entry.kind === 'REQUEST')) {
        expect(orderNumbers.has(row.number), `${row.id} ${row.number}`).toBe(false)
      }
    }
    expect((await sheet('sales', '?life=incoming&limit=100')).rows.find((row) => row.id === w.ids.rq1)?.number).toBe('SEED-RQ-0001')
    // The ACCEPTED request is listed as its order, never as a request row.
    expect((await sheet('sales', '?limit=100')).rows.map((row) => row.id)).not.toContain(w.ids.rq2)
  })
})

describe('SH-6 the designer sees only its rows', () => {
  it('orders.view.own lists only what the designer is on (a follow of the order, or of the request)', async () => {
    expect((await sheet('designer', '?limit=100')).rows).toEqual([])
    await w.planted([
      { sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'SalesOrder', $3, $4, 'CHOSE')`, values: [newId(), w.tenant, w.ids.so1, w.people.designer] },
      { sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'PortalOrderRequest', $3, $4, 'CHOSE')`, values: [newId(), w.tenant, w.ids.rq1, w.people.designer] },
    ])
    const page = await sheet('designer', '?limit=100')
    expect(page.rows.map((row) => row.id).sort()).toEqual([w.ids.so1, w.ids.rq1].sort())
    for (const row of page.rows) expect(row.may).toEqual({ confirm: false, deleteDraft: false, editLines: null })
    expect([...keysIn(page)].filter((key) => MONEY_KEY.test(key))).toEqual([])
    // Someone with neither orders.view nor orders.view.own is refused as before.
    expect((await w.get('nobody', '/sales/orders/sheet')).statusCode).toBe(403)
  })
})

describe('SH-7 the cursor', () => {
  it('pages walk the whole list once; a cursor that is not ours is refused in words', async () => {
    const whole = (await sheet('sales', '?limit=100')).rows.map((row) => row.id)
    const walked: string[] = []
    let cursor: string | null = null
    do {
      const page = await sheet('sales', `?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
      walked.push(...page.rows.map((row) => row.id))
      cursor = page.nextCursor
    } while (cursor)
    expect(walked).toEqual(whole)
    expect(new Set(walked).size).toBe(walked.length)
    expect((await w.get('sales', '/sales/orders/sheet?cursor=not-ours')).statusCode).toBe(400)
  })
})

// ---- owb-of-wf2 (walk fix: Sales › Orders as the design) -------------------------------------------------------------------------
const LIVES = ['all', 'drafts', 'incoming', 'confirmed', 'production', 'ready', 'shipped', 'delivered', 'withdrawn'] as const

describe('SH-8 every tab says its count, under the rows\' own walls', () => {
  it('each filter\'s count is the number of its rows — for Sales, for a role limited to another customer, for the designer (0 counts too)', async () => {
    for (const who of ['sales', 'onlyP4', 'designer'] as const) {
      const counts = (await sheet(who, '?limit=1')).counts
      for (const life of LIVES) {
        const rows = (await sheet(who, `?life=${life}&limit=100`)).rows
        expect(counts[life], `${who} ${life}`).toBe(rows.length)
      }
    }
    // A count of 0 is a count: the limited role has no draft of P1, and its counts never hold P1's rows.
    const limited = (await sheet('onlyP4', '?limit=1')).counts
    const sales = (await sheet('sales', '?limit=1')).counts
    expect(limited.drafts).toBe(0)
    expect(sales.drafts).toBeGreaterThanOrEqual(1)
    expect(limited.all).toBeLessThan(sales.all)
  })

  it('the counts follow the customer and the search as the rows do', async () => {
    const one = await sheet('sales', `?partyId=${w.ids.p4}&limit=100`)
    expect(one.counts.all).toBe(one.rows.length)
    for (const row of one.rows) expect(row.party.id).toBe(w.ids.p4)
    const found = await sheet('sales', '?q=SEED-RQ-0001&limit=100')
    expect(found.counts.incoming).toBe((await sheet('sales', '?life=incoming&q=SEED-RQ-0001&limit=100')).rows.length)
  })

  it('withdrawn=true adds the withdrawn rows under All (the toolbar\'s chip) and nothing under another filter', async () => {
    const all = await sheet('sales', '?limit=100')
    const withGone = await sheet('sales', '?withdrawn=true&limit=100')
    const gone = (await sheet('sales', '?life=withdrawn&limit=100')).rows.map((row) => row.id)
    expect(gone).toContain(w.ids.rq3)
    expect(withGone.rows.map((row) => row.id).sort()).toEqual([...all.rows.map((row) => row.id), ...gone].sort())
    expect(withGone.rows.length).toBe(all.counts.all + all.counts.withdrawn)
    expect((await sheet('sales', '?life=drafts&withdrawn=true&limit=100')).rows.map((row) => row.id)).toEqual((await sheet('sales', '?life=drafts&limit=100')).rows.map((row) => row.id))
    // The brand wall holds with the chip too.
    for (const row of (await sheet('onlyP4', '?withdrawn=true&limit=100')).rows) expect(row.party.id).toBe(w.ids.p4)
  })
})

describe('SH-9 the department dots and the last change', () => {
  it('an ORDER row says its route\'s departments, numbers and states only; a REQUEST row its lines\' route, every one TO_COME', async () => {
    const page = await sheet('sales', '?withdrawn=true&limit=100')
    for (const row of page.rows) {
      // owr-s2-26 (pin moved; prototype ui.js deptBar `before`): a Draft or Sent order draws its bar, nothing done yet (null: no route).
      if (row.kind === 'REQUEST') for (const step of (row.departments ?? []) as Json[]) expect(step.state, row.id).toBe('TO_COME')
      for (const step of (row.departments ?? []) as Json[]) {
        expect(Object.keys(step).sort()).toEqual(['no', 'state'])
        expect(Number.isInteger(step.no)).toBe(true)
        expect(['DONE', 'NOW', 'TO_COME']).toContain(step.state)
      }
    }
    expect(page.rows.some((row) => row.kind === 'ORDER' && Array.isArray(row.departments) && row.departments.length > 0)).toBe(true)
    expect(JSON.stringify(page.rows.map((row) => row.departments))).not.toMatch(/WO-|worker|team|basket/i)
  })

  it('the production wall: the designer on an order (orders.view.own alone) reads its row but no department; Sales reads them', async () => {
    const sales = await sheet('sales', '?limit=100')
    const barred = sales.rows.find((row) => row.kind === 'ORDER' && Array.isArray(row.departments) && row.departments.length > 0)!
    await w.planted([{ sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'SalesOrder', $3, $4, 'CHOSE') ON CONFLICT DO NOTHING`, values: [newId(), w.tenant, barred.id, w.people.designer] }])
    const mine = await sheet('designer', '?limit=100')
    const row = mine.rows.find((entry) => entry.id === barred.id)!
    expect(row).toMatchObject({ kind: 'ORDER', departments: null })
    for (const entry of mine.rows) expect(entry.departments, entry.id).toBeNull()
    // The limited role: its own rows only, and so its own departments only.
    for (const entry of (await sheet('onlyP4', '?limit=100')).rows) expect(entry.party.id).toBe(w.ids.p4)
  })

  it('the last change: when, and who as the order page names them — never a floor worker\'s name', async () => {
    const page = await sheet('sales', '?withdrawn=true&limit=100')
    for (const row of page.rows) {
      if (row.lastChange === null) continue
      expect(Object.keys(row.lastChange).sort()).toEqual(['at', 'by'])
      expect(Number.isNaN(Date.parse(row.lastChange.at))).toBe(false)
      expect(['OFFICE', 'CUSTOMER', 'FLOOR', 'SYSTEM']).toContain(row.lastChange.by.kind)
      if (row.lastChange.by.kind === 'FLOOR' || row.lastChange.by.kind === 'SYSTEM') expect(row.lastChange.by.name).toBeNull()
      if (row.lastChange.by.kind === 'CUSTOMER') expect(row.lastChange.by.name).toBe(row.party.name)
    }
    expect([...keysIn(page)].filter((key) => MONEY_KEY.test(key))).toEqual([])
  })
})

// ---- owr-s5-f1011 (plan-S2 F10 rows 38-39 + F11 row 40; plan-S5-s2f10f11.md PR S) ---------------------------------------------------
describe('SH-10 owr-s5-f1011: a line\'s place, size file and leather, each behind its wall', () => {
  // SEED-SO-0002 (P1): SEED-WO-0001's live baskets are of its BLK line (the production seed); its RED line has none.
  // SEED-RQ-0001 (P1, SENT): line A (its catalogue line) gets a Material choice and a size sheet; lines B (the same product, no choice),
  // NEW (a "New: <kind>" line), TEXT (words only) and CUSTOM (a described line with its colour words and a Material pick) are planted.
  const F = { call: newId(), file: newId(), group: newId(), cow: newId(), roo: newId(), offer: newId(), b: newId(), fresh: newId(), text: newId(), custom: newId(), lineA: '', blk: '', red: '' }
  const COW = 'Made-up Cowhide'
  const ROO = 'Made-up Kangaroo'
  const SHEET_NAME = 'made-up-team-sizes.xlsx'
  const rowOf = (page: { rows: Json[] }, id: string) => page.rows.find((row) => row.id === id)
  const lineOf = (row: Json | undefined, id: string) => (row?.lines as Json[] | undefined)?.find((line) => line.id === id)

  beforeAll(async () => {
    const baskets = await w.admin<{ id: string; siteId: string; companyId: string; workOrderId: string; lineId: string }>(
      `SELECT b.id, b."siteId", w."companyId", b."workOrderId", s."salesOrderLineId" AS "lineId" FROM "Bundle" b JOIN "WorkOrder" w ON w.id = b."workOrderId" JOIN "WorkOrderSize" s ON s.id = b."workOrderSizeId"
        JOIN "SalesOrderLine" l ON l.id = s."salesOrderLineId" WHERE w."tenantId" = $1 AND b.status = 'ACTIVE' AND w.status IN ('RELEASED', 'IN_PROGRESS', 'ON_HOLD') AND l."orderId" = $2 ORDER BY b.code`,
      [w.tenant, w.ids.so2],
    )
    expect(baskets.length, 'SEED-WO-0001 has live baskets of SEED-SO-0002').toBeGreaterThan(0)
    F.blk = baskets[0]!.lineId
    const lines = await w.admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind <> 'FEE' AND id <> ALL($2::uuid[]) ORDER BY seq`, [w.ids.so2, [...new Set(baskets.map((basket) => basket.lineId))]])
    F.red = lines[0]?.id ?? ''
    const basket = baskets[0]!
    const type = (await w.admin<{ id: string }>(`SELECT id FROM "HelpCallType" WHERE "tenantId" = $1 AND "siteId" = $2 AND code = 'DAMAGED'`, [w.tenant, basket.siteId]))[0]?.id ?? newId()
    const station = (await w.admin<{ id: string }>(`SELECT id FROM "Station" WHERE "tenantId" = $1 AND "siteId" = $2 ORDER BY id LIMIT 1`, [w.tenant, basket.siteId]))[0]?.id ?? newId()
    const lineA = (await w.admin<{ id: string; styleId: string }>(`SELECT id, "styleId" FROM "PortalOrderRequestLine" WHERE "requestId" = $1 AND "removedAt" IS NULL ORDER BY seq LIMIT 1`, [w.ids.rq1]))[0]!
    F.lineA = lineA.id
    const copyLine = (id: string, seq: number, over: Json) => ({
      sql: `INSERT INTO "PortalOrderRequestLine" SELECT * FROM jsonb_populate_record(NULL::"PortalOrderRequestLine", (SELECT to_jsonb(l) || $2::jsonb FROM "PortalOrderRequestLine" l WHERE l.id = $1))`,
      values: [lineA.id, JSON.stringify({ id, seq, version: 1, choices: null, materialValueId: null, sourceOrderLineId: null, unitPriceShown: null, brandUnitPrice: null, handUnitPrice: null, ...over })],
    })
    const described = { kind: 'DESCRIBED', styleId: null, colourwayId: null, colourText: null, sizing: 'STANDARD', byPerson: false, quantity: 2 }
    await w.planted([
      // An open floor problem on the BLK line's first basket (an open call of a floor problem code).
      { sql: `INSERT INTO "HelpCallType" (id, "tenantId", "companyId", "siteId", code, kind) VALUES ($1, $2, $3, $4, 'DAMAGED', 'QUALITY') ON CONFLICT DO NOTHING`, values: [type, w.tenant, basket.companyId, basket.siteId] },
      {
        sql: `INSERT INTO "HelpCall" (id, "tenantId", "siteId", "typeId", "stationId", "workOrderId", "bundleId", status, "sentAt", version, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, 'SENT', now() - interval '10 minutes', 1, now(), now())`,
        values: [F.call, w.tenant, basket.siteId, type, station, basket.workOrderId, basket.id],
      },
      // A leather group (takes MATERIAL) offered by line A's product: two made-up leathers.
      { sql: `INSERT INTO "OptionGroup" (id, "tenantId", code, name, kind, takes, status) VALUES ($1, $2, 'OWR-S5-LEATHER', 'Made-up leather', 'SINGLE', 'MATERIAL', 'ACTIVE')`, values: [F.group, w.tenant] },
      { sql: `INSERT INTO "OptionValue" (id, "tenantId", "groupId", code, name, seq, status) VALUES ($1, $2, $3, 'COW', $4, 1, 'ACTIVE'), ($5, $2, $3, 'ROO', $6, 2, 'ACTIVE')`, values: [F.cow, w.tenant, F.group, COW, F.roo, ROO] },
      { sql: `INSERT INTO "StyleOptionGroup" (id, "tenantId", "styleId", "groupId", seq, status) VALUES ($1, $2, $3, $4, 90, 'ACTIVE')`, values: [F.offer, w.tenant, lineA.styleId, F.group] },
      // Line A: its own Material choice (picked) and a size sheet (body data).
      { sql: `UPDATE "PortalOrderRequestLine" SET choices = $2::jsonb WHERE id = $1`, values: [lineA.id, JSON.stringify([{ topic: 'Material', options: [ROO, COW], picked: COW }])] },
      {
        sql: `INSERT INTO "StoredFile" SELECT * FROM jsonb_populate_record(NULL::"StoredFile", (SELECT to_jsonb(f) || $2::jsonb FROM "StoredFile" f WHERE f."tenantId" = $1 ORDER BY f.id LIMIT 1))`,
        values: [w.tenant, JSON.stringify({ id: F.file, storageKey: `owr-s5-f1011/${F.file}`, thumbnailKey: null, seriesId: null, companyId: w.ids.company, recordType: 'PortalOrderRequestLine', recordId: lineA.id, category: 'MEASUREMENTS', partyId: w.ids.p1, visibility: ['OFFICE', 'PARTNER'], status: 'AVAILABLE', originalName: SHEET_NAME, version: 1, deletedAt: null })],
      },
      copyLine(F.b, 11, {}),
      copyLine(F.fresh, 12, { ...described, garmentType: 'Made-up gilet', description: null }),
      copyLine(F.text, 13, { ...described, garmentType: null, description: 'Made-up words only' }),
      copyLine(F.custom, 14, { ...described, garmentType: 'Made-up suit', description: null, colourText: 'Red', choices: [{ topic: 'Material', options: [ROO, COW], picked: ROO }] }),
    ])
  }, 120_000)

  it('row 40: an ORDER line says the department of its basket furthest behind and its open floor problem; a line with no basket and a REQUEST line none', async () => {
    const facts = await w.database.withScope({ audience: 'office', tenantId: w.tenant, actorId: w.people.sales }, async (client) => (await basketFacts(client, { workOrderSize: { salesOrderLine: { orderId: w.ids.so2 } } }, new Date())).facts)
    const expected = linePlaceOf(facts.filter((fact) => fact.salesOrderLineId === F.blk).map((fact) => ({ departmentNo: fact.department?.number ?? null, done: fact.progress.done, problem: fact.problem !== null })))
    expect(expected, 'the BLK line has a place').not.toBeNull()
    expect(Number.isInteger(expected!.departmentNo), 'a basket of the BLK line stands at a department').toBe(true)
    const page = await sheet('sales', '?limit=100')
    const order = rowOf(page, w.ids.so2)
    expect(order, 'SEED-SO-0002 is listed').toBeDefined()
    // Only some of its pieces left: the row says how many of how many, so nobody reads it as done.
    const [stored] = await w.admin<{ status: string; total: number }>(`SELECT o.status::text AS status, (SELECT sum(l.quantity - coalesce(l."closedShortQuantity", 0))::int FROM "SalesOrderLine" l WHERE l."orderId" = o.id AND l.kind <> 'FEE') AS total FROM "SalesOrder" o WHERE o.id = $1`, [w.ids.so2])
    expect(stored!.status).toBe('PARTLY_SHIPPED')
    expect(order!.partly).toEqual({ shipped: expect.any(Number), of: stored!.total })
    expect(order!.partly.shipped).toBeGreaterThan(0)
    expect(order!.partly.shipped).toBeLessThan(stored!.total)
    expect(page.rows.filter((row) => row.kind === 'REQUEST').every((row) => row.partly === null)).toBe(true)
    // A draft says who started it: ours waits for our lines, the customer's for the customer.
    const starters = new Map((await w.admin<{ id: string; ours: boolean }>(`SELECT r.id, coalesce(u.audience::text = 'OFFICE', false) AS ours FROM "PortalOrderRequest" r LEFT JOIN "User" u ON u.id = r."createdById" WHERE r."tenantId" = $1`, [w.tenant])).map((row) => [row.id, row.ours]))
    for (const row of page.rows) expect(row.ours, row.id).toBe(row.kind === 'REQUEST' && starters.get(row.id) === true)
    expect(lineOf(order, F.blk)!.place).toEqual({ departmentNo: expected!.departmentNo, problem: true })
    expect((order!.departments as Json[]).map((step) => step.no)).toContain(expected!.departmentNo)
    if (F.red) expect(lineOf(order, F.red)!.place).toBeNull()
    for (const row of page.rows.filter((entry) => entry.kind === 'REQUEST')) for (const line of row.lines as Json[]) expect(line.place, `${row.id} ${line.id}`).toBeNull()
    expect(JSON.stringify(page.rows.flatMap((row) => (row.lines as Json[]).map((line) => line.place)))).not.toMatch(/worker|team|basket|WO-/i)
  })

  it('the order says that a payment is open and that a price is missing only to who hears of it; never a sum without the price right', async () => {
    const deposit = newId()
    await w.planted([
      { sql: `INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, "depositPct", currency, amount, "dueDate", "fiscalDocument", "fiscalRule") SELECT $1, "tenantId", "companyId", "partyId", id, 'ACCONTO', 30, 'EUR', 12300, '2099-01-01', 'TD02', 'Made-up rule' FROM "SalesOrder" WHERE id = $2`, values: [deposit, w.ids.so2] },
      { sql: `UPDATE "SalesOrderLine" SET "priceToFollow" = true WHERE id = $1`, values: [F.blk] },
      { sql: `UPDATE "SalesOrder" SET "depositRequired" = true WHERE id = $1`, values: [w.ids.so2] },
    ])
    const read = async (who: Parameters<OfficeWorld['get']>[0]) => {
      const answer = await w.get(who, `/sales/orders/${w.ids.so2}`)
      expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
      const { order } = answer.json() as { order: Json }
      return { open: (order.chain.depositRequests as Json[]).filter((row) => row.id === deposit), missing: (order.lines as Json[]).some((line) => line.priceToFollow === true) }
    }
    try {
      const [priced, sales, onlyReads] = [await read('priced'), await read('sales'), await read('measures')]
      expect([priced.open.length, priced.missing, priced.open[0]!.amount]).toEqual([1, true, 12300])
      expect([sales.open.length, sales.missing]).toEqual([1, true])
      expect(sales.open[0]).not.toHaveProperty('amount')
      expect(onlyReads).toEqual({ open: [], missing: false })
      // The lists say no more than the page: the row, its filter, the count and Today's own filter of this sheet.
      const listed = async (who: Parameters<OfficeWorld['get']>[0]) => {
        const get = async (url: string) => { const answer = await w.get(who, url); expect(answer.statusCode, `${who} ${url} ${answer.body.slice(0, 300)}`).toBe(200); return answer.json() as Json }
        const row = ((await get(`/sales/orders?ids=${w.ids.so2}`)).orders as Json[])[0]!
        const waiting = ((await get('/sales/orders?deposit=OPEN&limit=100')).orders as Json[]).map((entry) => entry.id)
        const tile = ((await get('/sales/orders/board')).tiles as Json[]).find((entry) => entry.key === 'waitingForDeposit')
        const sheetRows = ((await get(`/sales/orders/sheet?f=${encodeURIComponent('deposit:open')}&limit=100`)).rows as Json[]).map((entry) => entry.id)
        return { deposit: row.deposit, waits: waiting.includes(w.ids.so2), tile: tile?.count ?? null, sheet: sheetRows.includes(w.ids.so2) }
      }
      const told = { deposit: { state: 'OPEN', dueDate: '2099-01-01', extraOpenDue: null }, waits: true, tile: expect.any(Number), sheet: true }
      expect([await listed('priced'), await listed('sales')]).toEqual([told, told])
      expect(await listed('measures')).toEqual({ deposit: null, waits: false, tile: null, sheet: false })
    } finally {
      await w.planted([{ sql: `DELETE FROM "DepositRequest" WHERE id = $1`, values: [deposit] }, { sql: `UPDATE "SalesOrderLine" SET "priceToFollow" = false WHERE id = $1`, values: [F.blk] }])
    }
  })

  it('"Problems": the number of the tile is the orders its filter keeps, also those with a basket the floor called about; nobody without workorders.view counts one', async () => {
    const page = await sheet('measures', '?limit=100&f=problem%3Ayes')
    const kept = page.rows.map((row) => row.id)
    expect(kept).toContain(w.ids.so2)
    expect(page.tiles.problems).toBe(kept.length)
    // The call is answered: the order goes, but for an open question of the work itself.
    const [asked] = await w.admin<{ n: number }>(`SELECT count(*)::int AS n FROM "ProductionIssue" WHERE status = 'OPEN' AND "salesOrderId" = $1`, [w.ids.so2])
    await w.planted([{ sql: `UPDATE "HelpCall" SET status = 'CANCELLED' WHERE id = $1`, values: [F.call] }])
    const after = await sheet('measures', '?limit=100&f=problem%3Ayes')
    expect(after.rows.map((row) => row.id).includes(w.ids.so2)).toBe(asked!.n > 0)
    expect(after.tiles.problems).toBe(after.rows.length)
    await w.planted([{ sql: `UPDATE "HelpCall" SET status = 'SENT' WHERE id = $1`, values: [F.call] }])
    expect((await sheet('priced', '?limit=100')).tiles.problems).toBe(0)
  })

  it('row 40 WALL: the problem flag only with workorders.view over the order — the place itself behind the production wall as the bar', async () => {
    for (const who of ['priced', 'p4Walls'] as const) {
      const order = rowOf(await sheet(who, '?limit=100'), w.ids.so2)
      expect(order, who).toBeDefined()
      expect(lineOf(order, F.blk)!.place, who).toEqual({ departmentNo: expect.any(Number), problem: false })
    }
    expect(lineOf(rowOf(await sheet('measures', '?limit=100'), w.ids.so2), F.blk)!.place.problem).toBe(true)
    // The designer on the order (orders.view.own alone, no "Allow production"): no bar, so no place.
    await w.planted([{ sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'SalesOrder', $3, $4, 'CHOSE') ON CONFLICT DO NOTHING`, values: [newId(), w.tenant, w.ids.so2, w.people.designer] }])
    const mine = rowOf(await sheet('designer', '?limit=100'), w.ids.so2)
    if (mine) for (const line of mine.lines as Json[]) expect(line.place, line.id).toBeNull()
  })

  it('row 39: the size sheet\'s name and version only with sales.measurements.view over the customer (beside sizeFileId, the same wall)', async () => {
    const seen = lineOf(rowOf(await sheet('measures', '?limit=100'), w.ids.rq1), F.lineA)!
    expect(seen).toMatchObject({ sizeFileId: F.file, sizeFile: { id: F.file, name: SHEET_NAME, version: 1 } })
    for (const who of ['sales', 'p4Walls'] as const) {
      const page = await sheet(who, '?limit=100')
      expect(lineOf(rowOf(page, w.ids.rq1), F.lineA), who).toMatchObject({ sizeFileId: null, sizeFile: null })
      expect(JSON.stringify(page), who).not.toContain(SHEET_NAME)
      expect(JSON.stringify(page), who).not.toContain(F.file)
    }
    // Whose it is: the person of the row who has it, for the same readers.
    expect(seen.sizeFiles).toEqual([{ id: F.file, name: SHEET_NAME, version: 1, of: null }])
    const person = newId()
    await w.planted([
      { sql: `INSERT INTO "PortalOrderRequestPerson" (id, "tenantId", "partyId", "requestId", "lineId", seq, name, "measureBy", "measurementFileId") SELECT $1, "tenantId", "partyId", "requestId", id, 90, 'Made-up Ada', 'SHEET', $3 FROM "PortalOrderRequestLine" WHERE id = $2`, values: [person, F.lineA, F.file] },
    ])
    try {
      expect(lineOf(rowOf(await sheet('measures', '?limit=100'), w.ids.rq1), F.lineA)!.sizeFiles).toEqual([{ id: F.file, name: SHEET_NAME, version: 1, of: 'Made-up Ada' }])
      expect(JSON.stringify(await sheet('sales', '?limit=100'))).not.toMatch(/Made-up Ada|sizeFiles/)
    } finally {
      await w.planted([{ sql: `DELETE FROM "PortalOrderRequestPerson" WHERE id = $1`, values: [person] }])
    }
    // An ORDER line has none (no command files one on an order line).
    for (const line of rowOf(await sheet('measures', '?limit=100'), w.ids.so2)!.lines as Json[]) expect(line.sizeFile).toBeNull()
  })

  it('row 38: a typed Draft / Sent line\'s leather select — its Material choice, else its product\'s leathers, else a "New" line\'s order leathers; a text line none', async () => {
    const row = rowOf(await sheet('sales', '?limit=100'), w.ids.rq1)!
    expect(row.may.editLines).toBe('DRAFT')
    expect(lineOf(row, F.lineA)!.leather).toEqual({ options: [ROO, COW], picked: COW })
    expect(lineOf(row, F.b)!.leather).toEqual({ options: [COW, ROO], picked: null })
    const orderLeathers = (await w.database.withScope({ audience: 'office', tenantId: w.tenant, actorId: w.people.sales }, (client) => materialsOf(client, w.ids.p1, 'en'))).map((material) => material.name)
    expect(orderLeathers).toEqual(expect.arrayContaining([COW, ROO]))
    expect(lineOf(row, F.fresh)!.leather).toEqual({ options: orderLeathers, picked: null })
    expect(lineOf(row, F.text)!.leather).toBeNull()
    // Q1b: a custom line says its leather by the bare name ("Red · Made-up Kangaroo", never "Material: …"), and its select picks it.
    expect(lineOf(row, F.custom)).toMatchObject({ material: `Red · ${ROO}`, leather: { options: [ROO, COW], picked: ROO } })
    // A confirmed order's line is not typed in the sheet (Q1): none.
    for (const line of rowOf(await sheet('sales', '?limit=100'), w.ids.so2)!.lines as Json[]) expect(line.leather).toBeNull()
    expect([...keysIn(row)].filter((key) => MONEY_KEY.test(key))).toEqual([])
  })

  it('row 38 WALL: a reader who does not type the line (no orders.manage) gets no leather select', async () => {
    const row = rowOf(await sheet('measures', '?limit=100'), w.ids.rq1)!
    expect(row.may.editLines).toBeNull()
    for (const line of row.lines as Json[]) expect(line.leather, line.id).toBeNull()
  })

  it('BRAND WALL: a reader limited to another customer (every right of these walls over P4) reads NONE of P1\'s lines — no place, no problem, no size file, no leather', async () => {
    for (const life of ['all', 'drafts', 'incoming']) {
      const page = await sheet('onlyP4All', `?life=${life}&limit=100`)
      for (const row of page.rows) expect(row.party.id, `${life} ${row.id}`).toBe(w.ids.p4)
      const text = JSON.stringify(page)
      for (const id of [w.ids.so2, w.ids.rq1, F.blk, F.lineA, F.b, F.fresh, F.custom, F.file]) expect(text, `${life} ${id}`).not.toContain(id)
      expect(text).not.toContain(SHEET_NAME)
      expect(text).not.toContain('"problem":true')
    }
  })
})

describe('SH-11 the filter bar (N33)', () => {
  const asked = (f: string, more = '') => `?limit=100${more}&f=${encodeURIComponent(f)}`
  const idsOf = (page: { rows: Json[] }) => page.rows.map((row) => row.id as string)

  it('one customer\'s orders and requests are the rows of that customer; the counts are their rows', async () => {
    const all = await sheet('sales', '?limit=100')
    const found = await sheet('sales', asked(`customer:${w.ids.p1}`))
    expect(idsOf(found)).toEqual(idsOf({ rows: all.rows.filter((row) => row.party.id === w.ids.p1) }))
    expect(found.rows.length).toBeGreaterThan(0)
    expect(found.counts.all).toBe(found.rows.length)
  })

  it('several states at once are the rows of their tabs together, and never move the tabs\' counts', async () => {
    const [plain, drafts, confirmed] = [await sheet('sales', '?limit=100'), await sheet('sales', '?limit=100&life=drafts'), await sheet('sales', '?limit=100&life=confirmed')]
    const found = await sheet('sales', asked('status:drafts,confirmed'))
    expect(idsOf(found).sort()).toEqual([...idsOf(drafts), ...idsOf(confirmed)].sort())
    expect(found.counts).toEqual(plain.counts)
  })

  it('"waits for you" and "something new" keep exactly the rows that say it', async () => {
    const all = await sheet('sales', '?limit=100')
    expect(idsOf(await sheet('sales', asked('waits:you')))).toEqual(idsOf({ rows: all.rows.filter((row) => row.waitCounts.forYou > 0) }))
    expect(idsOf(await sheet('sales', asked('unread:yes')))).toEqual(idsOf({ rows: all.rows.filter((row) => row.unread) }))
  })

  // Next round 2026-12-18 (A3): the row's "n I paid" is the ONE rule of the order's waits — only for a reader with the price right, an OPEN
  // notice and a RECORDED one while its step is still open, nothing once the step is paid; a reader without the price right reads 0.
  it('A3: "n I paid" only with the price right, OPEN and RECORDED-with-an-open-step notices — the waits\' own count', async () => {
    const noticesOf = async (who: 'sales' | 'priced') => (await sheet(who, '?limit=100')).rows.find((row) => row.id === w.ids.so3)!.news.paymentNotices as number
    const before = { sales: await noticesOf('sales'), priced: await noticesOf('priced') }
    const [deposit, open, recorded] = [newId(), newId(), newId()]
    await w.planted([{ sql: `INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, currency, amount, "dueDate", "fiscalDocument", "fiscalRule") SELECT $1, "tenantId", "companyId", "partyId", id, 'ACCONTO', 'EUR', 30000, CURRENT_DATE, 'NONE', 'test.deposit.EU_B2B_VIES' FROM "SalesOrder" WHERE id = $2`, values: [deposit, w.ids.so3] }])
    const notice = (id: string, state: string) => ({ sql: `INSERT INTO "PaymentNotice" (id, "tenantId", "companyId", "partyId", "salesOrderId", "depositRequestId", amount, currency, "paidOn", state, version, "createdAt", "updatedAt") SELECT $1, "tenantId", "companyId", "partyId", id, $3, 30000, 'EUR', CURRENT_DATE, $4::"PaymentNoticeState", 1, now(), now() FROM "SalesOrder" WHERE id = $2`, values: [id, w.ids.so3, deposit, state] })
    await w.planted([notice(open, 'OPEN'), notice(recorded, 'RECORDED')])
    // The price holder: both (the open one, and the recorded one while the deposit waits); Sales without the price right: none.
    expect(await noticesOf('priced')).toBe(before.priced + 2)
    expect(await noticesOf('sales')).toBe(0)
    expect(before.sales).toBe(0)
    // The same count as the order page's PAYMENT_NOTICE waits (GET /sales/orders/:orderId answers `{ order }`; the window is `order.waits`).
    const answer = await w.get('priced', `/sales/orders/${w.ids.so3}`)
    expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
    const { waits } = (answer.json() as { order: { waits: { forYou: Json[]; onOther: Json[] } } }).order
    expect(await noticesOf('priced')).toBe([...waits.forYou, ...waits.onOther].filter((row) => row.kind === 'PAYMENT_NOTICE').length)
    // The deposit paid: the recorded notice waits no more; dismissed, the open one neither.
    await w.planted([{ sql: `UPDATE "DepositRequest" SET status = 'PAID', "paidAt" = now() WHERE id = $1`, values: [deposit] }])
    await w.planted([{ sql: `UPDATE "PaymentNotice" SET state = 'DISMISSED', "answeredAt" = now(), "answeredById" = $2 WHERE id = $1`, values: [open, w.people.priced] }])
    expect(await noticesOf('priced')).toBe(before.priced)
  })

  it('BRAND WALL: a role limited to another customer that asks for P1 finds no row and no count', async () => {
    const found = await sheet('onlyP4', asked(`customer:${w.ids.p1}`))
    expect(found.rows).toEqual([])
    expect(Object.values(found.counts).every((count) => count === 0)).toBe(true)
  })

  it('a field this list does not know is refused in words', async () => {
    expect((await w.get('sales', `/sales/orders/sheet${asked('price:1')}`)).statusCode).toBe(400)
  })
})

describe('one shipment for two orders', () => {
  it('counts for each order it carries: the second is delivered with it, also in the list', async () => {
    const line = newId()
    const T = w.tenant
    const [was] = await w.admin<{ order: string; shipment: string; delivered: Date | null }>(`SELECT o.status::text AS "order", s.status::text AS shipment, s."deliveredAt" AS delivered FROM "SalesOrder" o, "Shipment" s WHERE o."tenantId" = $1 AND o.number = 'SEED-SO-0003' AND s."tenantId" = $1 AND s.number = 'SEED-SH-0001'`, [T])
    const states = (order: string, shipment: string, delivered: Date | null) => w.planted([
      { sql: `UPDATE "SalesOrder" SET status = $2::text::"SalesOrderStatus" WHERE "tenantId" = $1 AND number = 'SEED-SO-0003'`, values: [T, order] },
      { sql: `UPDATE "Shipment" SET status = $2::text::"ShipmentStatus", "deliveredAt" = $3 WHERE "tenantId" = $1 AND number = 'SEED-SH-0001'`, values: [T, shipment, delivered] },
    ])
    const lifeOf = async () => (await sheet('sales', '?limit=100')).rows.find((row) => row.number === 'SEED-SO-0003')?.life
    await states('SHIPPED', 'DELIVERED', new Date())
    try {
      expect(await lifeOf()).toBe('SHIPPED')
      await w.planted([{ sql: `INSERT INTO "ShipmentLine" (id, "tenantId", "siteId", "partyId", "shipmentId", "workOrderId", "workOrderSizeId", "salesOrderLineId", size, quantity)
        SELECT $1, c."tenantId", c."siteId", s."partyId", s.id, c."workOrderId", c.id, c."salesOrderLineId", c.size, 1
          FROM "WorkOrderSize" c JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" JOIN "SalesOrder" o ON o.id = l."orderId", "Shipment" s
         WHERE o."tenantId" = $2 AND o.number = 'SEED-SO-0003' AND s."tenantId" = $2 AND s.number = 'SEED-SH-0001' LIMIT 1`, values: [line, T] }])
      expect(await lifeOf()).toBe('DELIVERED')
    } finally {
      await w.planted([{ sql: 'DELETE FROM "ShipmentLine" WHERE id = $1', values: [line] }])
      await states(was!.order, was!.shipment, was!.delivered)
    }
  })
})
