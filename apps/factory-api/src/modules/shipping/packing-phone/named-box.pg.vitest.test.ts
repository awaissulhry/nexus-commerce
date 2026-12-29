import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { packingWorld, sha256, type Json, type Method, type Order, type Session, type World } from './testing/world'
import { madeUpJpeg } from '../../../testing/pictures'

/**
 * The box of an order that is only for named people, asked at EVERY door of the bench that a floor device may use (quality/final/named-answer.ts). The doors are read
 * from the app's own list: one that somebody adds is red here until this file knows how to ask it. Nobody named reads what the garment is or whose; they
 * still pack. Named for the order today, and the leader of the order's team, read it all. World: ./testing/world.ts. Run with
 * `node scripts/factory/run-pg-tests.mjs shipping/packing-phone/named-box`.
 */

/** Every door of the whole app that a floor device may ask with the right to pack. */
const doorsOf = (world: World): string[] =>
  world.app.factoryRouteManifest
    .routes()
    .filter(([, entry]) => 'audiences' in entry && (entry.audiences as readonly string[]).includes('floor') && entry.permission === 'shipping.pack')
    .map(([door]) => door)
    .sort()

const SLOW = 900_000
let w: World
let order: Order
let box: Json
/** What nobody may read who is not named: each with what it is. */
let secrets: readonly (readonly [what: string, text: string])[]

const restrict = async (made: Order, on = true) => w.force('UPDATE "SalesOrder" SET "floorRestricted" = $2 WHERE id = $1', [made.orderId, on])
/** A team of its own with this person as its leader; `has`: the orders it has. */
const leads = async (workerId: string, code: string, has: readonly Order[]) => {
  const [employee, team] = [newId(), newId()]
  await w.force(`INSERT INTO "Employee" (id, "tenantId", "companyId", "siteId", "firstName", "lastName", "displayName", "startDate") VALUES ($1, $2, $3, $4, $5, 'Made-up', $5, '2020-01-01')`, [employee, w.ids.tenant, w.ids.companyA, w.ids.siteA1, code])
  await w.force('UPDATE "Worker" SET "employeeId" = $2 WHERE id = $1', [workerId, employee])
  await w.force('INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name) VALUES ($1, $2, $3, $4, $5, $5)', [team, w.ids.tenant, w.ids.companyA, w.ids.siteA1, `T-${code}`])
  await w.force(`INSERT INTO "TeamMember" (id, "tenantId", "siteId", "teamId", "employeeId", "isLead", since) VALUES ($1, $2, $3, $4, $5, true, '2020-01-01')`, [newId(), w.ids.tenant, w.ids.siteA1, team, employee])
  for (const made of has) await w.force('INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge") VALUES ($1, $2, $3, $4, $5, $6, $7, true)', [newId(), w.ids.tenant, w.ids.companyA, w.ids.brand, w.ids.siteA1, made.orderId, team])
}
/** Given one basket of the order today, by name: the give a leader makes. */
const nameToday = async (workerId: string, made: Order): Promise<string> => {
  const id = newId()
  const operation = (made.workOrder.spec.operations as Json[]).find((op) => op.seq === 40)!.id
  // The day at the site, by the clock the floor reads (core/time serverClock).
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Rome' })
  await w.force('INSERT INTO "DispatchAssignment" (id, "tenantId", "siteId", "workDate", "workOrderId", "workOrderOperationId", "bundleIds", "workerId") VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [id, w.ids.tenant, w.ids.siteA1, day, made.workOrder.id, operation, [made.baskets[0]!.id], workerId])
  return id
}

const leaks = (text: string): string[] => secrets.filter(([, secret]) => text.toLowerCase().includes(secret.toLowerCase())).map(([what]) => what)
const rowOf = (home: Json, shipmentId: string): Json | undefined => [...home.toPack, ...home.packed].find((row: Json) => row.shipmentId === shipmentId)

beforeAll(async () => {
  w = await packingWorld('named-box')
  order = await w.order(3)
  box = await w.shipment(order, 3)
  const [name] = await w.admin<Record<string, string | null>>(
    `SELECT s.code AS "the product's code", s.name AS "the product", c.code AS "the colour's code", c.name AS "the colour", p.code AS "the customer's code", p."legalName" AS "the customer", p."tradeName" AS "the customer's trade name", o.number AS "the order", x.number AS "the work order"
     FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o.id = l."orderId" JOIN "Party" p ON p.id = o."partyId" JOIN "Style" s ON s.id = l."styleId" JOIN "Colourway" c ON c.id = l."colourwayId" JOIN "WorkOrder" x ON x.id = $2 WHERE l.id = $1`,
    [order.lineId, order.workOrder.id],
  )
  // A colour's short code ("BLK") may be a part of another word; it is asked as a value.
  secrets = Object.entries(name!).flatMap(([what, text]) => (text ? [[what, what === "the colour's code" ? `"${text}"` : text] as const] : []))
  await leads(w.ids.lead, 'LEA', [order])
  await leads(w.ids.otherLead, 'OTTO', [])
  await restrict(order)
}, SLOW)
afterAll(async () => {
  await w?.close()
}, 60_000)

describe('the box of an order that is only for named people', () => {
  it('who is not named finds it, with how many pieces, their size, the day and the courier, and nothing of what it is or whose', { timeout: SLOW }, async () => {
    const home = await w.call('pia', 'GET', '/floor/packing')
    expect(rowOf(home.body, box.id)).toMatchObject({ onlyNamed: true, number: box.number, customer: '', pieces: 3, packed: 0, day: '2026-12-10', way: 'COURIER', contents: [{ name: '', colour: '', picture: null, size: '50', quantity: 3 }] })
    // The box of the same customer beside it, open to all, reads as always.
    expect(leaks(JSON.stringify(rowOf(home.body, box.id)))).toEqual([])
    expect(leaks(home.text)).toEqual(expect.arrayContaining(["the customer's code"]))
    const page = await w.call('pia', 'GET', `/floor/packing/${box.id}`)
    expect(page.body.box).toMatchObject({ onlyNamed: true, customer: '' })
    // The cards of the baskets stay: without them nobody can pack.
    expect(page.body.box.baskets.map((basket: Json) => basket.code)).toEqual(order.baskets.map((basket) => basket.code))
    expect(page.body.bench).toMatchObject({ onlyNamed: true, grid: [{ styleName: '', styleCode: '', colourwayName: '', batchNumbers: [], sizes: [{ size: '50', ordered: 3 }] }] })
    expect(leaks(page.text)).toEqual([])
  })

  it.each<readonly [Session, string]>([
    ['lead', "the leader of the order's team"],
    ['warehouse', 'the office'],
  ])('%s, %s, reads it as always', async (session) => {
    const answer = await w.call(session, 'GET', session === 'warehouse' ? `/shipping/packing/${box.id}/cartons` : `/floor/packing/${box.id}`)
    expect(answer.status).toBe(200)
    expect(leaks(answer.text)).toEqual(expect.arrayContaining(['the product', 'the colour']))
    expect(answer.text).not.toContain('onlyNamed')
  })

  it("another team's leader is asked as everybody is", async () => {
    const answer = await w.call('otherLead', 'GET', `/floor/packing/${box.id}`)
    expect(answer.body.box).toMatchObject({ onlyNamed: true })
    expect(leaks(answer.text)).toEqual([])
  })

  it('an order that no team has opens for every leader, as its baskets do: somebody has to hand it out', async () => {
    const teams = (await w.admin<{ id: string }>('SELECT id::text AS id FROM "OrderTeam" WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [order.orderId])).map((row) => row.id)
    await w.force('UPDATE "OrderTeam" SET "endedAt" = now() WHERE id = ANY($1::uuid[])', [teams])
    const [leader, packer] = [await w.call('otherLead', 'GET', `/floor/packing/${box.id}`), await w.call('pia', 'GET', `/floor/packing/${box.id}`)]
    await w.force('UPDATE "OrderTeam" SET "endedAt" = NULL WHERE id = ANY($1::uuid[])', [teams])
    expect(leaks(leader.text)).toEqual(expect.arrayContaining(['the product', 'the colour']))
    expect(leaks(packer.text)).toEqual([])
  })

  it('named for the order today they read it; not any more, and a press that is sent again says no more than a new one', { timeout: SLOW }, async () => {
    const give = await nameToday(w.ids.omar, order)
    const named = await w.call('omar', 'GET', `/floor/packing/${box.id}`)
    expect(leaks(named.text)).toEqual(expect.arrayContaining(['the product', 'the colour', "the customer's code"]))
    expect(rowOf((await w.call('omar', 'GET', '/floor/packing')).body, box.id)).not.toHaveProperty('onlyNamed')
    const scan = () => w.call('omar', 'POST', `/shipping/packing/${box.id}/scan`, { code: order.baskets[0]!.code }, 'one-press-sent-twice')
    const first = await scan()
    expect([first.status, leaks(first.text).includes('the product')]).toEqual([200, true])
    await w.force('DELETE FROM "DispatchAssignment" WHERE id = $1', [give])
    const again = await scan()
    expect([again.status, leaks(again.text), again.body.scan]).toEqual([200, [], first.body.scan])
  })

  it('its card scanned at a box that is open to all: the refusal says that it does not belong there, not what it is', { timeout: SLOW }, async () => {
    const [open, shut] = [await w.order(1), await w.order(1)]
    const openBox = await w.shipment(open, 1)
    // The other order is of another colour, so the bench says which colour does not belong.
    const pink = newId()
    await w.force(`INSERT INTO "Colourway" SELECT * FROM jsonb_populate_record(NULL::"Colourway", (SELECT to_jsonb(c) || jsonb_build_object('id', $1::uuid, 'code', 'MADEUPPINK', 'name', 'Made-up pink') FROM "Colourway" c JOIN "SalesOrderLine" l ON l."colourwayId" = c.id WHERE l.id = $2))`, [pink, shut.lineId])
    await w.force('UPDATE "SalesOrderLine" SET "colourwayId" = $2 WHERE id = $1', [shut.lineId, pink])
    await w.force('UPDATE "WorkOrderSize" SET "colourwayId" = $2 WHERE "workOrderId" = $1', [shut.workOrder.id, pink])
    const card = shut.baskets[0]!.code as string
    const scan = async (session: Session) => (await w.call(session, 'POST', `/shipping/packing/${openBox.id}/scan`, { code: card })).body.error as Json
    const words = 'SEED-JKT-02 in MADEUPPINK is not on this shipment.'
    expect(await scan('pia')).toMatchObject({ message: words, issues: [{ path: 'refusal/WRONG_COLOUR', message: words }] })
    await restrict(shut)
    expect(await scan('pia')).toMatchObject({ message: '… in … is not on this shipment.', issues: [{ path: 'refusal/WRONG_COLOUR', message: '… in … is not on this shipment.' }] })
    // The same scan kept by a phone that was offline comes in by another door, which keeps the words.
    const queued = (await w.ok('pia', 'POST', '/floor/sync', { events: [{ clientEventId: `evt-${newId()}`, seq: 1, kind: 'shipping.carton.scan', occurredAt: new Date(Date.now() - 30_000).toISOString(), payload: { shipmentId: openBox.id, code: card } }] })).events
    expect(queued).toMatchObject([{ status: 'refused', refusal: { code: 'WRONG_COLOUR', message: '… in … is not on this shipment.' } }])
    expect((await w.ok('pia', 'GET', '/floor/sync')).refused.map((row: Json) => row.message)).toContain('… in … is not on this shipment.')
    // Named for that order today: told as always. And a card of an order that is open to all says what it is, also beside a closed one.
    const give = await nameToday(w.ids.omar, shut)
    expect((await scan('omar')).message).toBe(words)
    await w.force('DELETE FROM "DispatchAssignment" WHERE id = $1', [give])
    await restrict(shut, false)
  })

  it('an order that is open to all reads as before', { timeout: SLOW }, async () => {
    await restrict(order, false)
    const answer = await w.call('pia', 'GET', `/floor/packing/${box.id}`)
    await restrict(order)
    expect(answer.text).not.toContain('onlyNamed')
    expect(leaks(answer.text)).toEqual(expect.arrayContaining(['the product', 'the colour', "the customer's code"]))
  })
})

describe('every door of the bench, for who is not named', () => {
  /** How each door is asked, in an order that packs the box to its end and opens it again. A door that is not here is red. */
  type Ask = { readonly url: () => string; readonly body?: () => Json | undefined; readonly status?: readonly number[] }
  const seen = new Map<string, number>()
  const at = async (door: string, ask: Ask): Promise<{ status: number; body: Json; text: string }> => {
    const [method, path] = door.split(' ') as [Method, string]
    const answer = await w.call('pia', method, ask.url(), method === 'GET' || method === 'DELETE' ? undefined : (ask.body?.() ?? {}))
    seen.set(door, answer.status)
    expect.soft({ door, leaks: leaks(answer.text) }).toEqual({ door, leaks: [] })
    expect.soft(ask.status ?? [200, 201], `${door} (${path}): ${answer.status} ${answer.text.slice(0, 300)}`).toContain(answer.status)
    return answer
  }
  const REFUSED = [404, 409]
  // Every order of the site is only for named people here: no list may say a name of any.
  beforeAll(() => w.force('UPDATE "SalesOrder" SET "floorRestricted" = true'), SLOW)

  it('answers without what the garment is and whose, or refuses without a name; and the box is packed all the same', { timeout: SLOW }, async () => {
    const id = box.id
    const cartons = `/shipping/packing/${id}/cartons`
    const packing = `/shipping/packing/${id}`
    await at('GET /floor/packing', { url: () => '/floor/packing' })
    await at('GET /shipping/packing', { url: () => '/shipping/packing' })
    await at('GET /shipping/packer/:shipmentId', { url: () => `/shipping/packer/${id}` })
    await at('POST /shipping/packer/:shipmentId/open', { url: () => `/shipping/packer/${id}/open` })
    await at('POST /shipping/packing/:shipmentId/scan', { url: () => `${packing}/scan`, body: () => ({ code: order.baskets[1]!.code }) })
    // A refusal: the card is in a box already.
    await at('POST /shipping/packing/:shipmentId/scan', { url: () => `${packing}/scan`, body: () => ({ code: order.baskets[1]!.code }), status: REFUSED })
    const bench = (await at('GET /shipping/packing/:shipmentId/cartons', { url: () => cartons })).body
    const carton = bench.openCartonId as string
    await at('GET /shipping/cartons/scan', { url: () => `/shipping/cartons/scan?code=${box.number}-1` })
    await at('POST /shipping/packing/:shipmentId/cartons/:parcelId/take-out', { url: () => `${cartons}/${carton}/take-out`, body: () => ({ code: order.baskets[1]!.code }) })
    await at('POST /shipping/packing/:shipmentId/scan', { url: () => `${packing}/scan`, body: () => ({ code: order.baskets[1]!.code }) })
    const view = (await at('GET /shipping/packing/:shipmentId', { url: () => packing })).body.shipment
    const extra = (await at('POST /shipping/packing/:shipmentId/parcels', { url: () => `${packing}/parcels` })).body.parcelId
    await at('PATCH /shipping/packing/:shipmentId/parcels/:parcelId', { url: () => `${packing}/parcels/${extra}`, body: () => ({ grossWeightKg: '1' }) })
    await at('PUT /shipping/packing/:shipmentId/lines/:lineId/parcel', { url: () => `${packing}/lines/${view.lines[0].id}/parcel`, body: () => ({ parcelId: extra, quantity: 1 }), status: [200, ...REFUSED] })
    await at('POST /shipping/packing/:shipmentId/serials', { url: () => `${packing}/serials`, body: () => ({ serial: 'NO-SUCH-SERIAL' }), status: REFUSED })
    await at('DELETE /shipping/packing/:shipmentId/serials/:serialId', { url: () => `${packing}/serials/${newId()}`, status: REFUSED })
    await at('DELETE /shipping/packing/:shipmentId/parcels/:parcelId', { url: () => `${packing}/parcels/${extra}`, status: [200, ...REFUSED] })
    // Too early: the bench says what is still open.
    await at('POST /shipping/packing/:shipmentId/pack', { url: () => `${packing}/pack`, status: REFUSED })
    await at('POST /shipping/packing/:shipmentId/scan', { url: () => `${packing}/scan`, body: () => ({ code: order.baskets[2]!.code }) })
    await at('POST /shipping/packing/:shipmentId/cartons/:parcelId/close', { url: () => `${cartons}/${carton}/close`, body: () => ({ grossWeightKg: '6', print: true, printerId: w.ids.labelPrinter }), status: [200, ...REFUSED] })
    await at('POST /floor/packing/:shipmentId/boxes/:boxId/open-again', { url: () => `/floor/packing/${id}/boxes/${carton}/open-again`, status: [200, ...REFUSED] })
    await at('POST /floor/packing/:shipmentId/boxes/:boxId/close', { url: () => `/floor/packing/${id}/boxes/${carton}/close`, body: () => ({ grossWeightKg: '6' }), status: [200, ...REFUSED] })
    await at('GET /floor/packing/:shipmentId', { url: () => `/floor/packing/${id}` })
    await at('POST /shipping/packing/:shipmentId/cartons/marks/print', { url: () => `${cartons}/marks/print`, body: () => ({ printerId: w.ids.labelPrinter }), status: [201, ...REFUSED] })
    await at('GET /shipping/shipments/:shipmentId/labels', { url: () => `/shipping/shipments/${id}/labels` })
    await at('GET /shipping/shipments/:shipmentId/labels/check', { url: () => `/shipping/shipments/${id}/labels/check`, status: [200, ...REFUSED] })
    await at('POST /shipping/shipments/:shipmentId/labels/print', { url: () => `/shipping/shipments/${id}/labels/print`, body: () => ({ printerId: w.ids.labelPrinter }), status: [201, ...REFUSED] })
    const jobs = (await at('GET /shipping/shipments/:shipmentId/label-jobs', { url: () => `/shipping/shipments/${id}/label-jobs` })).body
    const job = jobs.parcels.flatMap((parcel: Json) => parcel.jobs)[0]?.jobId ?? newId()
    await at('POST /shipping/shipments/:shipmentId/label-jobs/reprint', { url: () => `/shipping/shipments/${id}/label-jobs/reprint`, body: () => ({ jobIds: [job], reason: 'The first one came out torn' }), status: [201, ...REFUSED] })
    await at('POST /shipping/packing/:shipmentId/documents/print', { url: () => `${packing}/documents/print`, status: [201, 400, ...REFUSED] })
    await at('PUT /floor/packing/:shipmentId/courier-number', { url: () => `/floor/packing/${id}/courier-number`, body: () => ({ code: 'SEED123456789' }), status: [200, ...REFUSED] })
    const photo = madeUpJpeg('made-up picture')
    const announced = await at('POST /floor/packing/:shipmentId/photos', { url: () => `/floor/packing/${id}/photos`, body: () => ({ originalName: 'box.jpg', contentType: 'image/jpeg', sizeBytes: photo.length, sha256: sha256(photo) }), status: [201, ...REFUSED] })
    const fileId = announced.body.file?.id ?? newId()
    await at('POST /floor/packing/:shipmentId/photos/:fileId/complete', { url: () => `/floor/packing/${id}/photos/${fileId}/complete`, status: [200, ...REFUSED] })
    await at('DELETE /floor/packing/:shipmentId/photos/:fileId', { url: () => `/floor/packing/${id}/photos/${fileId}`, status: [200, ...REFUSED] })
    await at('POST /shipping/packing/:shipmentId/finish', { url: () => `${packing}/finish`, status: [200, ...REFUSED] })
    await at('POST /shipping/packing/:shipmentId/unpack', { url: () => `${packing}/unpack`, status: [200, ...REFUSED] })
    await at('POST /shipping/packing/:shipmentId/take-back', { url: () => `${packing}/take-back`, status: [200, ...REFUSED] })
    await at('GET /shipping/shipments/:shipmentId/pack', { url: () => `/shipping/shipments/${id}/pack`, status: [200, ...REFUSED] })
    await at('POST /shipping/shipments/:shipmentId/pack', { url: () => `/shipping/shipments/${id}/pack`, status: [200, 201, ...REFUSED] })
    await at('POST /shipping/packer/:shipmentId/leave', { url: () => `/shipping/packer/${id}/leave` })
    const scans = await w.admin<{ n: number }>('SELECT coalesce(sum(quantity), 0)::int AS n FROM "ParcelLine" WHERE "shipmentId" = $1', [id])
    expect(scans[0]!.n).toBe(3)
  })

  it("a customer's package: its list, a piece in the hand, the other piece, what is proposed and taken back", { timeout: SLOW }, async () => {
    const [mine, spare] = [await w.order(2), await w.order(1)]
    const { package: pack } = await w.ok(
      'warehouse',
      'POST',
      '/shipping/packages',
      { companyId: w.ids.companyA, partyId: w.ids.brand, lines: [{ salesOrderLineId: mine.lineId, size: '50', quantity: 2 }], boxes: [], to: { from: 'TYPED', name: 'Seed Shop', lines: '1 Seed Street', postcode: '10001', city: 'Seedtown', country: 'IT', phone: null }, courier: { kind: 'COURIER', name: 'Seed Express' }, whenNotReady: 'ASK', wantedOn: null, word: null },
      201,
    )
    await restrict(mine)
    await restrict(spare)
    const list = await at('GET /floor/packages', { url: () => '/floor/packages' })
    const shown = list.body.packages.find((entry: Json) => entry.id === pack.id)
    expect(shown).toMatchObject({ onlyNamed: true, customer: '', seq: null, pieces: 2, lines: [{ piece: { name: '', colour: '', size: '50' } }] })
    const line = shown.lines[0]
    await at('GET /floor/packages/:packageId/piece', { url: () => `/floor/packages/${pack.id}/piece?code=${spare.baskets[0]!.code}` })
    await at('POST /floor/packages/:packageId/swap', { url: () => `/floor/packages/${pack.id}/swap`, body: () => ({ lineId: line.id, salesOrderLineId: spare.lineId, size: '50', quantity: 1 }), status: [200, ...REFUSED] })
    await at('POST /floor/packages/:packageId/propose', { url: () => `/floor/packages/${pack.id}/propose`, body: () => ({ lineId: line.id, answer: 'LEFT_OUT', quantity: 1, instead: null, words: null }), status: [200, ...REFUSED] })
    const step = (await w.ok('lead', 'GET', '/floor/packages')).packages.find((entry: Json) => entry.id === pack.id)?.lastStep?.id ?? newId()
    await at('POST /floor/packages/:packageId/undo', { url: () => `/floor/packages/${pack.id}/undo`, body: () => ({ stepId: step }), status: [200, ...REFUSED] })
  })

  it('the labels still to print stand on the same page: how many and of which size, not of what', { timeout: SLOW }, async () => {
    const more = await w.order(1)
    const other = await w.shipment(more, 1)
    const url = `/production/serials/owed?shipmentId=${other.id}`
    // Open to all it names the product: so the question is a true one.
    const open = await w.call('pia', 'GET', url)
    expect(open.body.lines).toHaveLength(1)
    expect(leaks(open.text)).toEqual(expect.arrayContaining(['the product', 'the colour']))
    await restrict(more)
    const answer = await w.call('pia', 'GET', url)
    expect(leaks(answer.text)).toEqual([])
    expect(answer.body.lines).toMatchObject([{ onlyNamed: true, style: { code: '', name: '' }, colourway: { code: '', name: '' }, workOrder: { number: '' }, size: '50', owed: open.body.lines[0].owed }])
    expect(answer.text).not.toContain(more.workOrder.number)
  })

  it('no door of the manifests is left out', () => {
    // Papers that a printer or a viewer draws: the words on a label or a slip that goes with the box stay on it (quality/final/named-answer.ts).
    const PAPER = ['GET /shipping/shipments/:shipmentId/pack/pdf', 'POST /shipping/packing/:shipmentId/cartons/marks/pdf']
    const doors = doorsOf(w)
    expect(doors.filter((door) => !seen.has(door))).toEqual(PAPER)
    expect(doors.length).toBeGreaterThan(40)
  })
})
