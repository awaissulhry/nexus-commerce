import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { addRole, addTenant, addUser, Browser, startHarness, type Harness, type TestTenant } from '../sessions/testing/harness'

/**
 * A tablet that the office said stands at the warehouse has no station and nobody asks for one again: the word is kept on the device, taken back by a
 * station or by another kind of device, never said on the floor, and such a tablet is not counted among those that nobody gave a place.
 */
let h: Harness
let tenant: TestTenant
let office: Browser
const site = { id: newId(), stationId: newId(), lineId: newId() }

beforeAll(async () => {
  h = await startHarness('at_warehouse')
  tenant = await addTenant(h, 'alpha')
  const companyId = tenant.companies[0]!.id
  await h.database.withScope({ audience: 'office', tenantId: tenant.id, actorId: newId() }, async (client) => {
    const centreId = newId()
    await client.site.create({ data: { id: site.id, companyId, code: 'P1', name: 'Test plant', kind: 'PLANT' } })
    await client.workCentre.create({ data: { id: centreId, companyId, siteId: site.id, code: 'CUT', name: 'Cutting', kind: 'CUTTING' } })
    await client.line.create({ data: { id: site.lineId, companyId, siteId: site.id, code: 'L1', name: 'Line 1' } })
    await client.station.create({ data: { id: site.stationId, companyId, siteId: site.id, workCentreId: centreId, code: 'CUT-01', name: 'Cutting table 1' } })
  })
  const user = await addUser(h, tenant, { email: 'lead@example.com', role: 'floor_supervisor' })
  // Who connects a device, and who reads the rules of the floor.
  await addRole(h, tenant, user.id, 'production_manager')
  office = new Browser(h.app)
  expect((await office.signIn(tenant.slug, user.email, user.password)).status).toBe(200)
}, 600_000)

afterAll(async () => {
  await h?.close()
})

const connect = (over: object) => office.post('/auth/floor/devices', { siteId: site.id, name: `Tablet ${newId().slice(-4)}`, ...over })
/** The tablet itself: it trades the code, as after the scan of the QR code. */
const enrol = async (code: string) => {
  const tablet = new Browser(h.app)
  await tablet.get('/auth/csrf')
  return tablet.post('/floor/device/enrol', { code, appVersion: '1.0.0' })
}
const edit = (id: string, version: number, over: object) => office.send('PATCH', `/auth/floor/devices/${id}`, { version, ...over })
const audited = async (id: string, action: string) => (await h.db.admin.query('SELECT before, after FROM "AuditLog" WHERE "recordId" = $1::uuid AND action = $2 ORDER BY at DESC, id DESC LIMIT 1', [id, action])).rows[0] as { before: object | null; after: object }
const without = async (): Promise<number> => {
  const answer = await office.get(`/production/settings/${site.id}`)
  expect(answer.status).toBe(200)
  return answer.body.affected.devicesWithoutStation
}

describe('a tablet of the warehouse', () => {
  it('is said when it is connected, kept, told to the tablet itself, and written in its history', async () => {
    const made = await connect({ atWarehouse: true })
    expect(made.status).toBe(200)
    expect(made.body.device).toMatchObject({ stationId: null, atWarehouse: true, mode: 'STATION' })
    expect((await audited(made.body.device.id, 'devices.enrol')).after).toMatchObject({ atWarehouse: true, stationId: null })
    const enrolled = await enrol(made.body.enrolment.code)
    expect(enrolled.status).toBe(200)
    expect(enrolled.body.device).toMatchObject({ station: null, atWarehouse: true })
    const list = await office.get('/auth/floor/devices')
    expect(list.body.devices.find((device: { id: string }) => device.id === made.body.device.id)).toMatchObject({ atWarehouse: true, status: 'ACTIVE' })
    // One that says nothing: as before, and its history has no word of it.
    const plain = await connect({})
    expect(plain.body.device).toMatchObject({ stationId: null, atWarehouse: false })
    expect((await audited(plain.body.device.id, 'devices.enrol')).after).not.toHaveProperty('atWarehouse')
  })

  it('cannot be a tablet with a station, a line tablet, a line board or a phone: refused at the field', async () => {
    for (const over of [{ stationId: site.stationId }, { mode: 'LINE', lineId: site.lineId }, { mode: 'DISPLAY', lineId: site.lineId }]) {
      const refused = await connect({ atWarehouse: true, ...over })
      expect(refused.status, JSON.stringify(over)).toBe(400)
      expect(JSON.stringify(refused.body)).toContain('atWarehouse')
    }
  })

  it('is said later on its record; a station, or another kind of device, takes it back; another name does not', async () => {
    const { device } = (await connect({})).body
    const said = await edit(device.id, device.version, { stationId: null, atWarehouse: true })
    expect(said.status).toBe(200)
    expect(said.body.atWarehouse).toBe(true)
    expect(await audited(device.id, 'devices.edit')).toMatchObject({ before: { atWarehouse: false }, after: { atWarehouse: true } })
    const named = await edit(device.id, said.body.version, { name: 'Warehouse tablet' })
    expect(named.body).toMatchObject({ name: 'Warehouse tablet', atWarehouse: true })
    expect((await audited(device.id, 'devices.edit')).after).not.toHaveProperty('atWarehouse')
    // A page of before this word sends the station only: it is enough.
    const placed = await edit(device.id, named.body.version, { stationId: site.stationId })
    expect(placed.body).toMatchObject({ stationId: site.stationId, atWarehouse: false })
    expect((await edit(device.id, placed.body.version, { atWarehouse: true })).status).toBe(400)
    const again = await edit(device.id, placed.body.version, { stationId: null, atWarehouse: true })
    expect(again.body.atWarehouse).toBe(true)
    const line = await edit(device.id, again.body.version, { mode: 'LINE', lineId: site.lineId })
    expect(line.body).toMatchObject({ mode: 'LINE', atWarehouse: false })
  })

  it('is not counted among the tablets that nobody gave a place; neither is a line board. A line tablet without a station is: it records nothing', async () => {
    const used = async (over: object) => {
      const made = await connect(over)
      expect((await enrol(made.body.enrolment.code)).status).toBe(200)
      return made.body.device as { id: string; version: number }
    }
    const before = await without()
    await used({ atWarehouse: true })
    await used({ mode: 'DISPLAY', lineId: site.lineId })
    await used({ stationId: site.stationId })
    expect(await without()).toBe(before)
    const bare = await used({})
    expect(await without()).toBe(before + 1)
    await used({ mode: 'LINE', lineId: site.lineId })
    expect(await without()).toBe(before + 2)
    const [{ version }] = (await office.get('/auth/floor/devices')).body.devices.filter((device: { id: string }) => device.id === bare.id)
    expect((await edit(bare.id, version, { atWarehouse: true })).status).toBe(200)
    expect(await without()).toBe(before + 1)
  })

  it('the database says the same: never with a station or another mode, and never by the floor', async () => {
    const { device } = (await connect({ atWarehouse: true })).body
    const row = (sql: string, values: unknown[] = [device.id]) => h.db.admin.query(sql, values)
    await expect(row('UPDATE "Device" SET "stationId" = $2::uuid WHERE id = $1::uuid', [device.id, site.stationId])).rejects.toThrow(/Device_at_warehouse_check/)
    await expect(h.database.withScope({ audience: 'floor', tenantId: tenant.id, siteId: site.id, actorId: device.id }, (client) => client.device.updateMany({ where: { id: device.id }, data: { atWarehouse: false } }))).rejects.toThrow(/said in the office/)
  })
})
