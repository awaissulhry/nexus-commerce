import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { callerFor } from '../../../core/command'
import { addRole } from '../../../platform/auth/sessions/testing/harness'
import { fanOut } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { startFloorDay, type FloorDay, type Json } from '../testing/floor-day-world'

/**
 * A worker asks the designer about a basket: with nobody of the designers on the order the office hears it (its bell, the order's questions)
 * and gives it to a designer with one press; from then on that designer hears it, and the worker reads the truth at each step. The app's
 * real routes on a throwaway PostgreSQL (`node scripts/factory/run-pg-tests.mjs modules/production/calls/designer-asks`).
 */

const fromTemplate = (key: string): Permission[] => [...ROLE_TEMPLATES.find((role) => role.key === key && role.audience === 'office')!.permissions]

let day: FloorDay
const PEOPLE = { sales: newId(), dina: newId(), other: newId(), planner: newId() }
let askLogo = ''

beforeAll(async () => {
  day = await startFloorDay('designer-asks')
  const [member] = await day.admin<{ id: string }>(`SELECT id::text AS id FROM "User" WHERE "tenantId" = $1 AND audience = 'OFFICE' ORDER BY "createdAt" LIMIT 1`, [day.ids.tenant])
  const names = { sales: 'Seed Sales', dina: 'Seed Dina', other: 'Seed Olga', planner: 'Seed Planner' } as const
  const roles = { sales: 'sales', dina: 'designer', other: 'designer', planner: 'planner' } as const
  for (const who of Object.keys(PEOPLE) as (keyof typeof PEOPLE)[]) {
    await day.replica(`INSERT INTO "User" SELECT (jsonb_populate_record(u, jsonb_build_object('id', $2::text, 'email', $3::text, 'displayName', $4::text, 'status', 'ACTIVE'))).* FROM "User" u WHERE u.id = $1`, [member!.id, PEOPLE[who], `${who}-asks@example.com`, names[who]])
    await addRole(day.h, { id: day.ids.tenant, slug: 'designer-asks', companies: [] }, PEOPLE[who], roles[who])
    day.sessions[who] = day.office(fromTemplate(roles[who]), {}, PEOPLE[who])
  }
  // Nobody is on the order, and its customer names no designer.
  await day.replica('DELETE FROM "RecordFollower" WHERE "recordId" = $1', [day.ids.orderId])
  await day.replica('UPDATE "PortalSettings" SET "factoryDesignerId" = NULL, "factoryDesignerBackupId" = NULL WHERE "tenantId" = $1', [day.ids.tenant])
  askLogo = (await day.admin<{ id: string }>(`SELECT id::text AS id FROM "HelpCallType" WHERE "siteId" = $1 AND code = 'ASK_LOGO'`, [day.ids.siteA1]))[0]!.id
}, 600_000)

afterAll(async () => day?.close(), 60_000)

beforeEach(async () => {
  await day.replica(`UPDATE "HelpCall" SET status = 'CANCELLED', "cancelledAt" = now() WHERE "tenantId" = $1 AND status IN ('SENT', 'SEEN', 'ON_THE_WAY')`, [day.ids.tenant])
  await day.replica('DELETE FROM "RecordFollower" WHERE "recordId" = $1', [day.ids.orderId])
  await day.replica('DELETE FROM "Notification" WHERE "recordId" = $1', [day.ids.orderId])
})

let n = 0
const ask = async (extra: object = {}): Promise<Json> => (await day.ok('worker', 'POST', '/production/calls/station', { typeId: askLogo, bundleId: day.ids.bundle1, workOrderId: day.ids.wo1, clientEventId: `designer-ask-${Date.now()}-${++n}`, ...extra }, 201)).call as Json
/** The office's worker runs over the events of these kinds that it did not see yet. */
const seen = new Set<string>()
async function ring(...types: string[]): Promise<void> {
  for (const row of await day.admin(`SELECT * FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = ANY($2::text[]) ORDER BY "occurredAt", id`, [day.ids.tenant, types])) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    await fanOut(callerFor(day.h.database, systemContext(day.ids.tenant, `bell-${row.id}`)), { eventId: row.id, type: row.type, version: row.version, context: row.context, tenantId: row.tenantId, companyId: row.companyId, siteId: row.siteId, subject: row.subject, occurredAt: row.occurredAt, payload: row.payload } as never)
  }
}
const bells = () => day.admin<{ userId: string; messageKey: string; label: string; title: string; done: boolean }>(`SELECT "userId"::text AS "userId", "messageKey", "recordLabel" AS label, params->>'title' AS title, "doneAt" IS NOT NULL AS done FROM "Notification" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1 AND "messageKey" LIKE 'notifications.calls.asked%' ORDER BY "createdAt"`, [day.ids.orderId])
/** What the worker reads beside their question, on the basket's page. */
const heard = async (callId: string): Promise<Json | undefined> => {
  const flag = (await day.ok('worker', 'GET', `/production/baskets/${day.ids.bundle1}`)).flags.ask
  return flag?.callId === callId ? flag.heard : undefined
}
const asksOf = async (who: string): Promise<Json[]> => (await day.ok(who, 'GET', `/sales/orders/${day.ids.orderId}/floor-asks`)).asks
const deskOf = async (who: string): Promise<string[]> => ((await day.ok(who, 'GET', '/design-desk')).floor as Json[]).map((row) => row.callId)

describe("a worker's question to the designer", () => {
  it('nobody is on the order: the worker reads "to the office", who may give it is told, no designer and nobody else', async () => {
    const call = await ask()
    expect(call.heard).toMatchObject({ at: 'OFFICE', names: [] })
    expect(await heard(call.id)).toMatchObject({ at: 'OFFICE' })
    await ring('help_call.raised')
    const told = await bells()
    expect(told.every((row) => row.messageKey === 'notifications.calls.askedNoDesigner')).toBe(true)
    expect(told.map((row) => row.userId)).toContain(PEOPLE.sales)
    for (const who of ['dina', 'other', 'planner'] as const) expect(told.map((row) => row.userId), who).not.toContain(PEOPLE[who])
    expect(told[0]!.title).toMatch(/B-/)
    // The wall: a designer who is not on the order sees none of it.
    expect(await deskOf('dina')).not.toContain(call.id)
    expect((await day.call('dina', 'GET', `/sales/orders/${day.ids.orderId}/floor-asks`)).statusCode).toBe(404)
  })

  it('one press gives it to a designer: on the order, on their desk, in their bell; the worker reads their name; the office\'s notice is over', async () => {
    const call = await ask()
    await ring('help_call.raised')
    const [row] = await asksOf('sales')
    expect(row).toMatchObject({ callId: call.id, to: 'DESIGNER', noDesigner: { giveTo: [{ id: PEOPLE.dina, name: 'Seed Dina' }, { id: PEOPLE.other, name: 'Seed Olga' }] } })
    // Who may not give an order to a designer reads that nobody has it, and is offered nobody.
    expect((await asksOf('planner'))[0]).toMatchObject({ noDesigner: { giveTo: [] } })

    await day.ok('sales', 'POST', '/sales/orders/designer', { orderIds: [day.ids.orderId], userId: PEOPLE.dina })
    await ring('thread.followers_changed')
    expect(await heard(call.id)).toMatchObject({ at: 'DESIGN_DESK', names: ['Seed Dina'] })
    expect(await deskOf('dina')).toContain(call.id)
    expect(await deskOf('other')).not.toContain(call.id)
    expect((await asksOf('sales'))[0]).toMatchObject({ noDesigner: null })
    const told = await bells()
    expect(told.filter((entry) => entry.userId === PEOPLE.dina)).toMatchObject([{ messageKey: 'notifications.calls.askedDesigner', done: false }])
    expect(told.filter((entry) => entry.userId === PEOPLE.sales).every((entry) => entry.done)).toBe(true)

    // Another change of who follows the order tells nobody twice.
    await day.ok('sales', 'POST', '/sales/orders/designer', { orderIds: [day.ids.orderId], userId: PEOPLE.other })
    await ring('thread.followers_changed')
    expect((await bells()).filter((entry) => entry.userId === PEOPLE.dina)).toHaveLength(1)
    // And the next question goes straight to them: the office is not told again.
    const office = async () => (await bells()).filter((entry) => entry.messageKey === 'notifications.calls.askedNoDesigner').length
    const before = await office()
    await day.replica(`UPDATE "HelpCall" SET status = 'CANCELLED', "cancelledAt" = now() WHERE id = $1`, [call.id])
    const next = await ask()
    expect(next.heard).toMatchObject({ at: 'DESIGN_DESK', names: ['Seed Dina', 'Seed Olga'] })
    await ring('help_call.raised')
    expect(await office()).toBe(before)
  })

  it('each reads the question in their own language; answered, it leaves the bell of everybody', async () => {
    const [words] = await day.admin<{ it: string; en: string }>(`SELECT "labelIt" AS it, "labelEn" AS en FROM "ReasonCode" WHERE "tenantId" = $1 AND list = 'HELP_CALL' AND code = 'ASK_LOGO'`, [day.ids.tenant])
    await day.replica(`UPDATE "User" SET locale = CASE WHEN id = $2 THEN 'it' ELSE 'en' END WHERE "tenantId" = $1`, [day.ids.tenant, PEOPLE.sales])
    const call = await ask()
    await ring('help_call.raised')
    await day.ok('sales', 'POST', '/sales/orders/designer', { orderIds: [day.ids.orderId], userId: PEOPLE.dina })
    await ring('thread.followers_changed')
    const told = await bells()
    expect(words!.it).not.toBe(words!.en)
    expect(told.find((row) => row.userId === PEOPLE.sales)!.title).toMatch(new RegExp(`^${words!.it} · B-`))
    expect(told.find((row) => row.userId === PEOPLE.dina)).toMatchObject({ done: false, title: expect.stringMatching(new RegExp(`^${words!.en} · B-`)) })
    await day.ok('dina', 'POST', `/production/calls/${call.id}/solve`, { resolutionCode: 'ANSWERED', resolutionNote: 'Test: the logo is on the order' })
    await ring('help_call.answered')
    expect((await bells()).every((row) => row.done)).toBe(true)
    // Answered by mistake: the designer has it in the bell again; the office, which gave it away, has not.
    await day.ok('dina', 'POST', `/production/now/calls/${call.id}/reopen`, {})
    await ring('help_call.changed')
    expect((await bells()).filter((row) => !row.done).map((row) => [row.userId, row.messageKey])).toEqual([[PEOPLE.dina, 'notifications.calls.askedDesigner']])

    // Answered while only the office had it, a designer put on the order, and only then taken back: the designer hears it, who never had it before.
    await day.replica('DELETE FROM "RecordFollower" WHERE "recordId" = $1', [day.ids.orderId])
    await day.replica('DELETE FROM "Notification" WHERE "recordId" = $1', [day.ids.orderId])
    await day.replica(`UPDATE "HelpCall" SET status = 'CANCELLED', "cancelledAt" = now() WHERE id = $1`, [call.id])
    const second = await ask()
    await ring('help_call.raised')
    await day.ok('worker', 'POST', `/production/calls/station/${second.id}/solve`, {})
    await ring('help_call.answered')
    await day.ok('sales', 'POST', '/sales/orders/designer', { orderIds: [day.ids.orderId], userId: PEOPLE.other })
    await ring('thread.followers_changed')
    expect((await bells()).every((row) => row.done)).toBe(true)
    await day.ok('other', 'POST', `/production/now/calls/${second.id}/reopen`, {})
    await ring('help_call.changed')
    expect((await bells()).filter((row) => !row.done).map((row) => [row.userId, row.messageKey])).toEqual([[PEOPLE.other, 'notifications.calls.askedDesigner']])
  })

  it("the customer's own designer is the one offered; a question to the team leader is not the designer's", async () => {
    await day.replica('UPDATE "PortalSettings" SET "factoryDesignerId" = $2 WHERE "partyId" = $1', [day.ids.partyId, PEOPLE.other])
    const settings = await day.admin('SELECT 1 FROM "PortalSettings" WHERE "partyId" = $1', [day.ids.partyId])
    await ask()
    if (settings.length > 0) expect((await asksOf('sales'))[0]!.noDesigner.giveTo).toEqual([{ id: PEOPLE.other, name: 'Seed Olga' }])
    await day.replica(`UPDATE "HelpCall" SET status = 'CANCELLED', "cancelledAt" = now() WHERE "tenantId" = $1 AND status = 'SENT'`, [day.ids.tenant])
    await ask({ askTo: 'TEAM_LEADER' })
    expect((await asksOf('sales'))[0]).toMatchObject({ to: 'TEAM_LEADER', noDesigner: null })
  })

  it('it stands on Today of who may answer or give it on, and the order counts it; a designer sees only the ones of their own orders; answered it is gone', async () => {
    const [order] = await day.admin<{ number: string }>('SELECT number FROM "SalesOrder" WHERE id = $1', [day.ids.orderId])
    const today = async (who: string): Promise<Json[]> => ((await day.ok(who, 'GET', '/home/today?limit=200')).items as Json[]).filter((item) => item.kind === 'FLOOR_ASK')
    const counted = async (who: string): Promise<string[]> => ((await day.ok(who, 'GET', `/sales/orders/${day.ids.orderId}`)).order.waits.forYou as Json[]).filter((row) => row.kind === 'FLOOR_ASK').map((row) => row.door.id)
    const call = await ask()

    // Nobody of the designers is on the order: the office's, with what is asked, the order, and the basket with what it is.
    const [row, ...more] = await today('sales')
    expect(more).toEqual([])
    expect(row).toMatchObject({ key: `FLOOR_ASK:${day.ids.orderId}:${call.id}`, state: 'OFFICE', category: 'APPROVAL', decide: 'OPEN', record: { type: 'SalesOrder', id: day.ids.orderId, label: order!.number } })
    expect(row!.sentence).toMatch(new RegExp(`^The floor asks: the logo is missing · ${order!.number} · B-\\S+ · \\S+`))
    expect(await counted('sales')).toEqual([call.id])
    for (const who of ['dina', 'other', 'planner'] as const) expect(await today(who), who).toEqual([])
    expect(await counted('planner')).toEqual([])

    // Given to a designer: theirs, on their Today and their order; the office's is over, and no other designer reads it.
    await day.ok('sales', 'POST', '/sales/orders/designer', { orderIds: [day.ids.orderId], userId: PEOPLE.dina })
    expect(await today('dina')).toMatchObject([{ key: `FLOOR_ASK:${day.ids.orderId}:${call.id}`, state: 'DESIGNER' }])
    expect(await counted('dina')).toEqual([call.id])
    for (const who of ['sales', 'other', 'planner'] as const) expect(await today(who), who).toEqual([])
    expect(await counted('sales')).toEqual([])

    // Answered: gone for everybody.
    await day.ok('dina', 'POST', `/production/calls/${call.id}/solve`, { resolutionCode: 'ANSWERED', resolutionNote: 'Test: the logo is on the order' })
    expect([await today('dina'), await counted('dina'), await today('sales')]).toEqual([[], [], []])
  })
})
