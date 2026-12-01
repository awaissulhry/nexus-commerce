import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { keysIn, MONEY_KEY, officeWorld, type Json, type OfficeWorld } from './testing/office-world'

/**
 * owr-s2-40 (plan.md § 3 D3 a "a line shows its front + back pair in its colour"; prototype ui.js:17-19 pagePic / orderPage, sheet.js:127
 * the order's page, :128 each piece's page): GET /sales/orders/sheet gives each line's FRONT and BACK pictures and each row's pair
 * (./sheet-pairs.ts) — ADDITIVE. On the office world (SEED-SO-0001 of customer P1: a BLK and a RED line of SEED-JKT-01, P1's own label);
 * the pictures are planted with the database's rules off, with no small preview yet (so no store call: every side's `small` is null —
 * the choice itself is ./sheet-pairs.vitest.test.ts's). Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs owr-s2-40-pair`.
 *
 *   PR-1  the line's pair in its colour: BLK its own front + back; RED (its own front priced, its own back a PDF) the colourless front
 *         alone — never BLK's back; the row's pair = its first line's; a line of another product with nothing marked: null
 *   PR-2  a picture of the order's own chosen: the row draws it (its pair null), its lines keep theirs
 *   PR-3  WALL brand: SEED-JKT-01 made customer P4's own label — P1's row draws no pair of it, for every reader; the P4 role reads no
 *         P1 row at all
 *   PR-4  WALL money + files: the pair says only `front` / `back` / `small` — never a file id, a name, a price key
 */

vi.setConfig({ testTimeout: 180_000 })

let w: OfficeWorld
const S = { style: '', blk: '', red: '', brand: '' as string | null }
const FILE = { blkFront: newId(), blkBack: newId(), anyFront: newId(), redFrontPriced: newId(), redBackPdf: newId(), blkDetail: newId(), chosen: newId() }

const sheet = async (who: Parameters<OfficeWorld['get']>[0], query = '?limit=100') => {
  const answer = await w.get(who, `/sales/orders/sheet${query}`)
  expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
  return { body: answer.body, rows: (answer.json() as { rows: Json[] }).rows }
}
const BOTH = { front: { small: null }, back: { small: null } }
const FRONT_ALONE = { front: { small: null }, back: null }

beforeAll(async () => {
  w = await officeWorld('owr_s240') // the database label owb_of1_owr_s240: 16 characters (at most 20)
  const lines = await w.admin<{ id: string; styleId: string; colourwayId: string; code: string }>(
    `SELECT l.id, l."styleId", l."colourwayId", c.code FROM "SalesOrderLine" l JOIN "Colourway" c ON c.id = l."colourwayId" WHERE l."orderId" = $1 AND l.kind <> 'FEE' ORDER BY l.seq`,
    [w.ids.so1],
  )
  expect(lines.map((line) => line.code).sort()).toEqual(['BLK', 'RED'])
  expect(new Set(lines.map((line) => line.styleId)).size).toBe(1)
  S.style = lines[0]!.styleId
  S.blk = lines.find((line) => line.code === 'BLK')!.colourwayId
  S.red = lines.find((line) => line.code === 'RED')!.colourwayId
  S.brand = (await w.admin<{ brandPartyId: string | null }>('SELECT "brandPartyId" FROM "Style" WHERE id = $1', [S.style]))[0]!.brandPartyId
  expect(S.brand).toBe(w.ids.p1) // SEED-JKT-01 is P1's own label
  const store = newId()
  const picture = (id: string, name: string, contentType = 'image/jpeg', priced = false) => ({
    sql: `INSERT INTO "StoredFile" (id, "tenantId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, priced)
          VALUES ($1, $2, 'Style', $3, 'PHOTO', $4, $5, 2400, repeat('0', 64), $6, $7, 'AVAILABLE', '{OFFICE}'::"FileAudience"[], $8)`,
    values: [id, w.tenant, S.style, name, contentType, store, `test/${id}`, priced],
  })
  const marked = (fileId: string, colourwayId: string | null, view: 'FRONT' | 'BACK' | 'DETAIL', seq: number) => ({
    sql: `INSERT INTO "StyleImage" (id, "tenantId", "styleId", "colourwayId", "fileId", kind, seq, "isMain", view) VALUES ($1, $2, $3, $4, $5, 'PHOTO', $6, false, $7::"StyleImageView")`,
    values: [newId(), w.tenant, S.style, colourwayId, fileId, seq, view],
  })
  await w.planted([
    picture(FILE.blkFront, 'Made-up jacket black front.jpg'),
    picture(FILE.blkBack, 'Made-up jacket black back.jpg'),
    picture(FILE.anyFront, 'Made-up jacket front.jpg'),
    picture(FILE.redFrontPriced, 'Made-up jacket red front with prices.jpg', 'image/jpeg', true),
    picture(FILE.redBackPdf, 'Made-up jacket red back.pdf', 'application/pdf'),
    picture(FILE.blkDetail, 'Made-up jacket black collar.jpg'),
    marked(FILE.blkFront, S.blk, 'FRONT', 101),
    marked(FILE.blkBack, S.blk, 'BACK', 102),
    marked(FILE.anyFront, null, 'FRONT', 103),
    marked(FILE.redFrontPriced, S.red, 'FRONT', 104),
    marked(FILE.redBackPdf, S.red, 'BACK', 105),
    marked(FILE.blkDetail, S.blk, 'DETAIL', 106),
    // A file on the order, to be chosen as its picture (PR-2).
    {
      sql: `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility)
            VALUES ($1, $2, $3, 'SalesOrder', $4, 'PHOTO', 'Made-up order picture.jpg', 'image/jpeg', 2400, repeat('0', 64), $5, $6, 'AVAILABLE', '{OFFICE}'::"FileAudience"[])`,
      values: [FILE.chosen, w.tenant, w.ids.company, w.ids.so1, store, `test/${FILE.chosen}`],
    },
  ])
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

describe('PR-1 the line\'s pair in its colour, the row\'s pair', () => {
  it('BLK its own front + back; RED the colourless front alone (never BLK\'s back); the row = its first line\'s; others: null', async () => {
    const page = await sheet('sales')
    const order = page.rows.find((row) => row.id === w.ids.so1)!
    expect(order.kind).toBe('ORDER')
    const lineIds = await w.admin<{ id: string; colourwayId: string }>(`SELECT id, "colourwayId" FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind <> 'FEE'`, [w.ids.so1])
    const ofColour = (colourwayId: string): Json => order.lines.find((line: Json) => line.id === lineIds.find((row) => row.colourwayId === colourwayId)!.id)
    expect(ofColour(S.blk).pictures).toEqual(BOTH)
    expect(ofColour(S.red).pictures).toEqual(FRONT_ALONE)
    // The row's pair: its first line's (in line order), drawn while no picture of its own is chosen.
    expect(order.pictures).toEqual(order.lines[0].pictures)
    // A line of another product (nothing marked on it): no pair; a row whose first product line has none: no pair.
    for (const row of page.rows) {
      for (const line of row.lines) if (line.product?.styleId !== S.style) expect(line.pictures, `${row.id} ${line.id}`).toBeNull()
      const head = row.lines.find((line: Json) => line.product !== null)
      if (!head || head.product.styleId !== S.style) expect(row.pictures, row.id).toBeNull()
    }
  })
})

describe('PR-2 a picture of the order\'s own chosen', () => {
  it('the row draws it (its pair null); its lines keep theirs', async () => {
    await w.planted([{ sql: `UPDATE "SalesOrder" SET "pictureFileId" = $1 WHERE id = $2`, values: [FILE.chosen, w.ids.so1] }])
    try {
      const order = (await sheet('sales')).rows.find((row) => row.id === w.ids.so1)!
      expect(order.pictures).toBeNull()
      expect(order.picture).toMatchObject({ fileId: FILE.chosen })
      expect(order.lines.filter((line: Json) => line.pictures !== null)).toHaveLength(2)
    } finally {
      await w.planted([{ sql: `UPDATE "SalesOrder" SET "pictureFileId" = NULL WHERE id = $1`, values: [w.ids.so1] }])
    }
  })
})

describe('PR-4 WALL money + files', () => {
  it('only front / back / small — never a file id, a name or a price key; no planted file\'s id in the answer', async () => {
    const page = await sheet('sales')
    const order = page.rows.find((row) => row.id === w.ids.so1)!
    const keys = keysIn([order.pictures, ...order.lines.map((line: Json) => line.pictures)])
    expect([...keys].sort()).toEqual(['back', 'front', 'small'])
    for (const key of keys) expect(key).not.toMatch(MONEY_KEY)
    for (const fileId of Object.values(FILE).filter((id) => id !== FILE.chosen)) expect(page.body, fileId).not.toContain(fileId)
    expect(page.body).not.toContain('Made-up jacket')
  })
})

describe('PR-3 WALL brand', () => {
  it('SEED-JKT-01 made P4\'s own label: P1\'s row draws no pair of it, for every reader; the P4 role reads no P1 row', async () => {
    await w.planted([{ sql: `UPDATE "Style" SET "brandPartyId" = $1 WHERE id = $2`, values: [w.ids.p4, S.style] }])
    try {
      for (const who of ['sales', 'priced'] as const) {
        const order = (await sheet(who)).rows.find((row) => row.id === w.ids.so1)!
        expect(order.pictures, who).toBeNull()
        for (const line of order.lines) expect(line.pictures, `${who} ${line.id}`).toBeNull()
      }
      const p4 = await sheet('onlyP4')
      expect(p4.rows.map((row) => row.id)).not.toContain(w.ids.so1)
      for (const row of p4.rows) expect(row.party, row.id).toMatchObject({ id: w.ids.p4 })
    } finally {
      await w.planted([{ sql: `UPDATE "Style" SET "brandPartyId" = $1 WHERE id = $2`, values: [S.brand, S.style] }])
    }
    // Back to P1's own label: P1's row draws its pair again.
    expect((await sheet('sales')).rows.find((row) => row.id === w.ids.so1)!.pictures).not.toBeNull()
  })
})
