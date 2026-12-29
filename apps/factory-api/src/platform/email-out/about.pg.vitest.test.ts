import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ourSeriesIn } from '@nexus/factory-domain/shipping/delivery-name'
import { freshGuard } from '../auth/portal/testing/portal'
import { usePortalOptions } from '../auth/portal/service'
import { startHarness, type Harness } from '../auth/sessions/testing/harness'
import { inTenant, partnerWorld, type PartnerWorld } from '../search/partner/testing/world'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { THREAD_RECORDS } from '../threads/records'
import { aboutForCustomer } from './about'

/**
 * The subject that the page proposes for the first mail of a conversation, on the made-up records of every module: each record that a customer has a
 * conversation about is called as they call it, and never by the number of a series that all customers share.
 */

let h: Harness
let world: PartnerWorld

beforeAll(async () => {
  h = await startHarness('mail_about')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, 'mailabout')
}, 600_000)

afterAll(async () => {
  usePortalOptions({})
  await h?.close()
})

const rowsOf = async (type: string, partyId: string) => (await h.db.admin.query(`SELECT id, number FROM "${type}" WHERE "tenantId" = $1 AND "partyId" = $2 ORDER BY number`, [world.tenantId, partyId])).rows as { id: string; number: string | null }[]
const about = (type: string, id: string, partyId: string | null) => inTenant(h, world, (client) => aboutForCustomer(client, { type, id }, partyId))

describe('what a first mail is about, as the customer calls it', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('every kind of record that has a conversation, a customer and a number of ours is known here', async () => {
    // From the database itself, so the next kind is not forgotten.
    const found = (await h.db.admin.query(`SELECT table_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND column_name IN ('number', 'partyId') GROUP BY table_name HAVING count(*) = 2`)).rows as { name: string }[]
    const tables = found.map((row) => row.name)
    const kinds = Object.keys(THREAD_RECORDS).filter((type) => tables.includes(type))
    expect(kinds).toEqual(expect.arrayContaining(['SalesOrder', 'Shipment', 'PortalOrderRequest']))
    for (const type of kinds) {
      for (const row of await rowsOf(type, world.p1)) {
        if (row.number && ourSeriesIn(row.number)) expect(await about(type, row.id, world.p1), `${type} ${row.number}`).not.toBeNull()
      }
    }
  })

  it.each(['Inquiry', 'Quote', 'SalesOrder', 'PortalOrderRequest', 'ReturnAuthorisation', 'Complaint', 'RepairOrder', 'Shipment', 'ServiceCase', 'SampleRound'])('%s: in the customer’s words, never by our number', async (type) => {
    const rows = await rowsOf(type, world.p1)
    for (const row of rows) {
      const said = await about(type, row.id, world.p1)
      expect(said, row.number ?? row.id).not.toBeNull()
      expect(ourSeriesIn(said!), `${row.number}: ${said}`).toBeNull()
      if (row.number) expect(said, row.number).not.toContain(row.number)
    }
    if (type === 'SalesOrder') expect(await about(type, rows[0]!.id, world.p1)).toMatch(/^(?:Your order|Il vostro ordine) \d+(?: \(.+\))?$/)
    if (type === 'Shipment') expect(await about(type, rows[0]!.id, world.p1)).toMatch(/^(?:Your delivery|La vostra consegna)/)
    if (type === 'RepairOrder') expect(await about(type, rows[0]!.id, world.p1)).toMatch(/^(?:Your repair|La vostra riparazione) \d+$/)
  })

  it('speaks the customer’s language', async () => {
    const [order] = await rowsOf('SalesOrder', world.p1)
    const inLanguage = async (language: string) => {
      await h.db.admin.query('UPDATE "Party" SET language = $1 WHERE id = $2', [language, world.p1])
      return about('SalesOrder', order!.id, world.p1)
    }
    expect(await inLanguage('it')).toMatch(/^Il vostro ordine /)
    // Another language than ours two: English.
    expect(await inLanguage('de')).toMatch(/^Your order /)
  })

  it('says nothing where there is nothing to hide: a supplier’s order, a record of nobody, the customer itself', async () => {
    const [purchase] = await rowsOf('PurchaseOrder', world.p2)
    expect(purchase).toBeDefined()
    expect(await about('PurchaseOrder', purchase!.id, world.p2)).toBeNull()
    expect(await about('SalesOrder', (await rowsOf('SalesOrder', world.p1))[0]!.id, null)).toBeNull()
    expect(await about('Party', world.p1, world.p1)).toBeNull()
  })
})
