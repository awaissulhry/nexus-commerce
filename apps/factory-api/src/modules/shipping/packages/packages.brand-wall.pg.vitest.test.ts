import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { freshGuard } from '../../../platform/auth/portal/testing/portal'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { askOf, packagesWorld, type Json, type World } from './testing/world'

/**
 * THE BRAND WALL of packages: a package holds pieces of its own customer only, no screen, no command and no database login breaks it, and no
 * word shows that other customers exist. Two customers have an open order of the same product, colour and size (BLK 54); only the OTHER
 * customer's piece is released. World: ./testing/world.ts. WRITTEN, NOT RUN (tests run at the end). Run with
 * `node scripts/factory/run-pg-tests.mjs packages.brand-wall`.
 *
 *   proposals   say to wait or to send without it, never the other customer's piece
 *   answers     with the other's piece get the words an unknown id gets
 *   database    refuses the row itself: asked, instead, offered, and a shipment of the other customer
 *   portal      holds no id, name, number or count of the other; the other's portal does not know the package
 *   floor       a basket of the other customer is "not for this box", without a name
 *   office      a person limited to the other customer does not find the package
 */

const NS = 'packages-wall'
let world: World
let packageId: string
let lineId: string

/** Everything that would name the other customer. */
const names = (): string[] => [world.beta, world.orders.beta1, world.lines.beta1.BLK, world.lines.beta1.RED, 'SEED-BETA-1', 'Brand Beta', 'Beta Riders', 'BRAND-BETA', world.betaBasket]
const clean = (value: unknown): void => {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  for (const name of names()) expect(text, name).not.toContain(name)
}
const their = () => ({ salesOrderLineId: world.lines.beta1.BLK, size: '54', quantity: 1 })

beforeAll(async () => {
  world = await packagesWorld(NS)
  // Only the other customer's BLK 54 is released; P1 has one BLK 52 ready so that its package is not empty.
  await world.release(world.lines.beta1.BLK, '54', 1)
  await world.release(world.lines.so2.BLK, '52', 1)
  expect((await world.office('answerer', 'PUT', '/shipping/package-rules', { companyId: world.companyId, portalOn: true, couriers: ['Seed Express'] })).status).toBe(200)
  const sent = await world.people.buyer.post('/portal/packages', askOf([{ salesOrderLineId: world.lines.so2.BLK, size: '54', quantity: 1 }, { salesOrderLineId: world.lines.so2.BLK, size: '52', quantity: 1 }]))
  expect(sent.status, JSON.stringify(sent.body)).toBe(201)
  packageId = sent.body.package.id
  lineId = (sent.body.package.lines as Json[]).find((line) => line.sizeKey === '54')!.id
}, 300_000)

beforeEach(() => {
  freshGuard(world.h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  await world?.close()
})

describe('the brand wall of packages', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the app never proposes the other customer\'s piece, although it is the same and ready', async () => {
    const read = await world.office('answerer', 'GET', `/shipping/packages/${packageId}`)
    expect(read.status, read.text).toBe(200)
    const line = (read.body.package.lines as Json[]).find((entry) => entry.id === lineId)!
    expect(line.ready).toBe(0)
    expect((line.proposals as Json[]).map((proposal) => proposal.kind)).not.toContain('SAME_PIECE')
    expect((line.proposals as Json[]).every((proposal) => proposal.kind === 'WAIT' || proposal.kind === 'WITHOUT')).toBe(true)
    clean(read.text)
  })

  it('an answer with the other customer\'s piece is refused with the words an unknown id gets, first or offered beside', async () => {
    const answer = (instead: Json, offers?: Json[]) => ({ lines: [{ lineId, answer: 'REPLACED', keeps: 0, instead, waitUntil: null, ...(offers ? { offers } : {}) }] })
    const walled = await world.office('answerer', 'POST', `/shipping/packages/${packageId}/change`, answer(their()))
    const unknown = await world.office('answerer', 'POST', `/shipping/packages/${packageId}/change`, answer({ ...their(), salesOrderLineId: newId() }))
    expect([walled.status, unknown.status]).toEqual([400, 400])
    expect(walled.body.error.message).toBe(unknown.body.error.message)
    expect(walled.body.error.issues).toEqual(unknown.body.error.issues)
    clean({ ...walled.body, issues: null })
    const beside = await world.office('answerer', 'POST', `/shipping/packages/${packageId}/change`, { lines: [{ lineId, answer: 'LEFT_OUT', keeps: 0, instead: null, waitUntil: null, offers: [{ answer: 'REPLACED', instead: their(), waitUntil: null }] }] })
    expect([beside.status, beside.body.error.message]).toEqual([400, unknown.body.error.message])
  })

  it('the customer can not ask for the other\'s piece either: the same words as for an unknown one', async () => {
    const walled = await world.people.buyer.post('/portal/packages', askOf([their()]))
    const unknown = await world.people.buyer.post('/portal/packages', askOf([{ ...their(), salesOrderLineId: newId() }]))
    expect([walled.status, unknown.status]).toEqual([400, 400])
    expect(walled.body.error.message).toBe(unknown.body.error.message)
  })

  it('the database refuses the rows themselves, also for its own admin', async () => {
    const insert = (columns: string, values: unknown[]) => world.admin(columns, values)
    await expect(insert(`INSERT INTO "PackageLine" (id, "tenantId", "partyId", "packageId", seq, "salesOrderLineId", size, quantity) VALUES ($1, $2, $3, $4, 90, $5, '54', 1)`, [newId(), world.tenantId, world.alpha, packageId, world.lines.beta1.BLK])).rejects.toThrow(/foreign key/)
    await expect(insert(`INSERT INTO "PackageLine" (id, "tenantId", "partyId", "packageId", seq, "salesOrderLineId", size, quantity) VALUES ($1, $2, $3, $4, 91, $5, '54', 1)`, [newId(), world.tenantId, world.beta, packageId, world.lines.beta1.BLK])).rejects.toThrow(/foreign key/)
    await expect(insert(`UPDATE "PackageLine" SET answer = 'REPLACED', keeps = 0, "insteadSalesOrderLineId" = $2, "insteadSize" = '54', "insteadQuantity" = 1, "answeredBy" = 'OFFICE' WHERE id = $1`, [lineId, world.lines.beta1.BLK])).rejects.toThrow(/foreign key/)
    await expect(insert(`INSERT INTO "PackageLineOffer" (id, "tenantId", "partyId", "packageId", "lineId", seq, answer, "insteadSalesOrderLineId", "insteadSize", "insteadQuantity") VALUES ($1, $2, $3, $4, $5, 1, 'REPLACED', $6, '54', 1)`, [newId(), world.tenantId, world.alpha, packageId, lineId, world.lines.beta1.BLK])).rejects.toThrow(/foreign key/)
    // A shipment names a package of its own customer only.
    await expect(insert(`INSERT INTO "Shipment" SELECT * FROM jsonb_populate_record(NULL::"Shipment", (SELECT to_jsonb(s) || jsonb_build_object('id', $1::uuid, 'number', 'SEED-SH-WALL', 'partyId', $2::uuid, 'salesOrderId', $3::uuid, 'packageId', $4::uuid) FROM "Shipment" s WHERE s.id = $5))`, [newId(), world.beta, world.orders.beta1, packageId, world.seed.draftShipmentId])).rejects.toThrow()
  })

  it('the customer\'s portal holds nothing of the other customer: not in the pieces, the list, the package', async () => {
    for (const url of ['/portal/packages/pieces', '/portal/packages?tab=mine', '/portal/packages?tab=arrived', `/portal/packages/${packageId}`]) {
      const read = await world.people.buyer.get(url)
      expect(read.status, JSON.stringify(read.body)).toBe(200)
      clean(read.body)
      // Nor a number of ours, nor who works here.
      expect(JSON.stringify(read.body), url).not.toMatch(/SEED-SO-|SEED-WO-|SEED-SH-|SEED-BN-|workerId|askedById|answeredById/)
    }
    // Its package is number 1 of its own count, whatever others asked.
    expect((await world.people.buyer.get(`/portal/packages/${packageId}`)).body.package.seq).toBe(1)
  })

  it('the other customer\'s portal does not know the package: read, change, answer, take back', async () => {
    const unknown = await world.people.other.get(`/portal/packages/${newId()}`)
    const walled = await world.people.other.get(`/portal/packages/${packageId}`)
    expect([walled.status, walled.body.error.message]).toEqual([404, unknown.body.error.message])
    for (const [act, body] of [['take-back', {}], ['answer', { picks: [] }], ['stop', { words: null }]] as const) {
      expect((await world.people.other.post(`/portal/packages/${packageId}/${act}`, body)).status, act).toBe(404)
    }
    expect((await world.people.other.put(`/portal/packages/${packageId}`, askOf([their()]))).status).toBe(404)
    expect((await world.people.other.get('/portal/packages?tab=mine')).body.packages).toEqual([])
  })

  it('an office person limited to the other customer does not find it, and lists none', async () => {
    const unknown = await world.office('betaOnly', 'GET', `/shipping/packages/${newId()}`)
    const walled = await world.office('betaOnly', 'GET', `/shipping/packages/${packageId}`)
    expect([walled.status, walled.body.error.message]).toEqual([404, unknown.body.error.message])
    expect((await world.office('betaOnly', 'POST', `/shipping/packages/${packageId}/yes`, {})).status).toBe(404)
    const list = await world.office('betaOnly', 'GET', '/shipping/packages?tab=all')
    expect([list.body.packages, list.body.counts]).toEqual([[], { toAnswer: 0, waiting: 0, toPack: 0 }])
    expect((await world.office('betaOnly', 'GET', `/shipping/packages/pieces?companyId=${world.companyId}&partyId=${world.alpha}`)).status).toBe(404)
  })

  it('a free word that names another customer is stopped, without saying which name it was', async () => {
    const refused = await world.office('answerer', 'POST', `/shipping/packages/${packageId}/no`, { code: 'OTHER', words: 'We keep it for beta riders.' })
    expect([refused.status, refused.body.error.issues[0].path]).toEqual([409, 'refusal/OTHER_NAME'])
    expect(refused.text.toLowerCase()).not.toContain('beta')
  })

  it('a basket of the other customer is "not for this box", like a card nobody has', async () => {
    expect((await world.office('answerer', 'POST', `/shipping/packages/${packageId}/yes`, { lines: [{ lineId, answer: 'LEFT_OUT', keeps: 0, instead: null, waitUntil: null, offers: [] }] })).status).toBe(409) // it asks the customer
    const changed = await world.office('answerer', 'POST', `/shipping/packages/${packageId}/change`, {})
    expect(changed.status, changed.text).toBe(200)
    expect((await world.people.buyer.post(`/portal/packages/${packageId}/answer`, { picks: [] })).status).toBe(200)
    const walled = await world.floor('pia', 'GET', `/floor/packages/${packageId}/piece?code=${world.betaBasket}`)
    const unknown = await world.floor('pia', 'GET', `/floor/packages/${packageId}/piece?code=BN-NOBODY-1`)
    expect([walled.status, walled.body.error.issues[0].path]).toEqual([409, 'refusal/NOT_FOR_THIS_BOX'])
    expect(walled.body.error.message).toBe(unknown.body.error.message)
    clean({ ...walled.body })
    const bench = await world.floor('pia', 'GET', '/floor/packages')
    clean(bench.text)
    // The bench reads a customer code, never a name, an address or a price.
    expect(bench.text).not.toMatch(/Seed Shop|Seed Street|price|transport/i)
  })
})
