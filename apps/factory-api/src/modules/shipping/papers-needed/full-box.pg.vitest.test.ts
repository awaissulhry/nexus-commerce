import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { callerFor } from '../../../core/command'
import { SYSTEM_ACTOR_ID } from '../../../core/context'
import { addUser } from '../../../platform/auth/sessions/testing/harness'
import { systemContext } from '../../../platform/outbox/system'
import { packingWorld, type Json, type World } from '../packing-phone/testing/world'
import { fullBoxHandler } from './full-box'

/**
 * A full box on the floor that waits for a paper of the law: the app asks who makes it, with the one task of "Ask Quality…", once. Run with
 * `node scripts/factory/run-pg-tests.mjs shipping/papers-needed/full-box`. Made-up data.
 */

let w: World
const SLOW = 900_000
const away = newId()

beforeAll(async () => {
  w = await packingWorld('full-box')
  await addUser(w.h, { id: w.ids.tenant, slug: 'full-box', companies: [{ id: w.ids.companyA, code: 'SCA' }] }, { email: 'quinn.quality@example.com', role: 'quality_inspector' })
}, SLOW)
afterAll(async () => {
  await w?.close()
}, 60_000)

const tasks = () => w.admin<Json>(`SELECT id, title, status::text AS status, "assigneeId", "createdById", "recordType", "recordId" FROM "Task" WHERE "recordType" = 'Style' AND "recordId" = $1 ORDER BY title`, [w.ids.style])
const papers = (from: string, to: string) => w.force(`UPDATE "ComplianceDocument" SET "styleId" = $2 WHERE "styleId" = $1`, [from, to])
const told = (shipmentId: string, status = 'DRAFT') =>
  fullBoxHandler().handle({ eventId: newId(), type: 'shipment.packing_changed', payload: { shipmentId, number: 'SEED', status, change: 'parcels', partyId: null } } as never, { caller: callerFor(w.h.database, systemContext(w.ids.tenant, 'full-box-test')) } as never)
const paperOf = async (shipmentId: string) => (await w.ok('pia', 'GET', `/floor/packing/${shipmentId}`)).box.paper
const scan = (shipmentId: string, code: string) => w.ok('pia', 'POST', `/shipping/packing/${shipmentId}/scan`, { code })

describe('a full box that waits for a paper', () => {
  it('is asked for once, when the last piece is in; the phone says who was asked', { timeout: SLOW }, async () => {
    const order = await w.order(2)
    const more = await w.order(1)
    const box = await w.shipment(order, 2)
    await papers(w.ids.style, away)
    try {
      await scan(box.id, order.baskets[0]!.code)
      await told(box.id)
      expect(await tasks()).toEqual([])
      expect(await paperOf(box.id)).toMatchObject({ missing: ['DECLARATION', 'LEAFLET'], asked: null })

      await scan(box.id, order.baskets[1]!.code)
      await told(box.id)
      const made = await tasks()
      // In the language of the person who is asked.
      expect(made.map((task) => task.title)).toEqual([expect.stringMatching(/^Manca: dichiarazione UE/), expect.stringMatching(/^Manca: nota informativa/)])
      expect(made[0]).toMatchObject({ status: 'OPEN', assigneeId: expect.any(String), createdById: SYSTEM_ACTOR_ID })
      expect((await paperOf(box.id)).asked).toEqual(expect.any(String))

      // Another scan, another box of the same product, the office's own press: the same tasks.
      await told(box.id)
      const second = await w.shipment(more, 1)
      await scan(second.id, more.baskets[0]!.code)
      await told(second.id)
      expect(await tasks()).toEqual(made)
      // Closed without the paper: this box does not ask again.
      await w.force(`UPDATE "Task" SET status = 'DONE', "closedAt" = now() WHERE "recordId" = $1`, [w.ids.style])
      await told(box.id)
      expect((await tasks()).map((task) => task.status)).toEqual(['DONE', 'DONE'])
    } finally {
      await papers(away, w.ids.style)
    }
  })

  it('a box that is packed, or one with its papers, asks for nothing', { timeout: SLOW }, async () => {
    const order = await w.order(1)
    const box = await w.shipment(order, 1)
    await scan(box.id, order.baskets[0]!.code)
    const before = (await tasks()).length
    await told(box.id)
    await told(box.id, 'PACKED')
    expect((await tasks()).length).toBe(before)
    expect(await paperOf(box.id)).toBeNull()
  })

  it('goods for a customer outside the EU: no such law, so the phone says nothing of it and nobody is asked', { timeout: SLOW }, async () => {
    const order = await w.order(1)
    const box = await w.shipment(order, 1)
    await w.force(`UPDATE "Shipment" SET "shipTo" = "shipTo" || '{"country":"US","postalCode":"10001","city":"Seedtown"}'::jsonb WHERE id = $1`, [box.id])
    const before = (await tasks()).length
    await papers(w.ids.style, away)
    try {
      await scan(box.id, order.baskets[0]!.code)
      await told(box.id)
      expect((await tasks()).length).toBe(before)
      expect(await paperOf(box.id)).toBeNull()
    } finally {
      await papers(away, w.ids.style)
    }
  })
})
