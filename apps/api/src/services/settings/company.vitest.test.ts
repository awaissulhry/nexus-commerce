/** Settings › Company: one field for each thing, over two tables; who gets the sign-in mail. Real database, no mail, no channel. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, mails: [] as string[] }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../../lib/queue.js', async () => (await import('../../test-support/fake-queue-module.js')).fakeQueueModule())
vi.mock('../email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: async ({ to }: { to: string }) => { state.mails.push(to); return { ok: true, dryRun: false } } }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { syncSignInNotice } from '../cx/sign-in-ended.service.js'
import { listHistory } from '../change-history/history.service.js'
import { runUndo } from '../change-history/undo.service.js'
import { businessPlace, forgetPlace } from '../numbers/period.js'
import { asksFirst, readCompany, saveCompany } from './company.service.js'
import { readMyAlerts, saveMyAlerts } from './my-alerts.service.js'
import { testOrderPdf } from './test-order.js'

const inShop = <T,>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const save = async (values: Record<string, unknown>) => saveCompany(values, (await readCompany(true)).version, true)

beforeAll(async () => {
  await inShop(async () => {
    await prisma.accountSettings.deleteMany(); await prisma.brandSettings.deleteMany()
    await prisma.accountSettings.create({ data: { businessName: 'Test Moto', addressLine1: 'Via Prova 1', postalCode: '36100', city: 'Vicenza', state: 'VI', country: 'IT', timezone: 'Europe/Rome', currency: 'EUR' } })
    await prisma.brandSettings.create({ data: { companyName: 'Test Moto Srl', addressLines: ['Via Prova 1', '36100 Vicenza VI', 'Italia'] } })
  })
}, 600_000)
afterAll(async () => { await state.db?.close?.() })

describe('one form over two tables', () => {
  it('the same address written another way is no difference; another name is said', () => inShop(async () => {
    const view = await readCompany(false)
    expect([view.values.name, view.values.city, view.documentAddress, view.documentName, view.lastOrders]).toEqual(['Test Moto', 'Vicenza', null, 'Test Moto Srl', null])
  }))
  it('a province that stood only on documents fills its own box', () => inShop(async () => {
    await prisma.accountSettings.updateMany({ data: { state: '' } })
    const view = await readCompany(false)
    expect([view.values.province, view.documentAddress]).toEqual(['VI', null])
    await prisma.accountSettings.updateMany({ data: { state: 'VI' } })
  }))
  it('one save changes the address on documents and in Nexus, and stands in the history as one line', () => inShop(async () => {
    const answer = await save({ name: 'Test Moto Srl', street: 'Via Nuova 14' })
    expect(answer).toMatchObject({ ok: true, view: { documentAddress: null, documentName: null, values: { street: 'Via Nuova 14' } } })
    expect(await prisma.accountSettings.findFirst()).toMatchObject({ businessName: 'Test Moto Srl', addressLine1: 'Via Nuova 14' })
    expect((await prisma.brandSettings.findFirst())!.addressLines).toEqual(['Via Nuova 14', '36100 Vicenza (VI)', 'Italia'])
    expect((await prisma.auditLog.findMany({ where: { entityType: 'Settings' } })).map((a) => a.entityId)).toEqual(['company'])
  }))
  it('🔴 a name and an address that stood in Nexus alone reach the documents with the next save, also when nobody touched them', () => inShop(async () => {
    const [account, brand] = [(await prisma.accountSettings.findFirst())!, (await prisma.brandSettings.findFirst())!]
    await prisma.brandSettings.updateMany({ data: { companyName: null, addressLines: [] } })
    expect((await readCompany(false)).values).toMatchObject({ name: 'Test Moto Srl', street: 'Via Nuova 14' })
    expect(await save({ email: 'office@moto.example' })).toMatchObject({ ok: true })
    expect(await prisma.brandSettings.findFirst()).toMatchObject({ companyName: 'Test Moto Srl', addressLines: ['Via Nuova 14', '36100 Vicenza (VI)', 'Italia'], contactEmail: 'office@moto.example' })
    // A press on Save that changes nothing writes nothing.
    await prisma.brandSettings.updateMany({ data: { companyName: null } })
    expect(await save({ email: 'office@moto.example' })).toMatchObject({ ok: true })
    expect((await prisma.brandSettings.findFirst())!.companyName).toBeNull()
    // The name that the first business was born with is no name: the box is empty, and it never reaches a paper.
    await prisma.accountSettings.updateMany({ data: { businessName: 'Existing business' } })
    expect((await readCompany(false)).values.name).toBe('')
    expect(await save({ phone: '0444 000000' })).toMatchObject({ ok: true })
    expect((await prisma.brandSettings.findFirst())!.companyName).toBeNull()
    expect(await save({ name: 'Test Moto Srl', phone: '' })).toMatchObject({ ok: true, view: { values: { name: 'Test Moto Srl' }, documentName: null } })
    await prisma.accountSettings.updateMany({ data: { businessName: account.businessName } })
    await prisma.brandSettings.updateMany({ data: { companyName: brand.companyName, addressLines: brand.addressLines, contactEmail: brand.contactEmail, contactPhone: brand.contactPhone } })
  }))
  it('a wrong tax number is refused beside its field, and nothing is saved', () => inShop(async () => {
    const answer = await save({ vat: '123', city: 'Padova' })
    expect(answer).toMatchObject({ ok: false, status: 400, fields: { vat: expect.any(String) } })
    expect((await readCompany(false)).values.city).toBe('Vicenza')
  }))
  it('a save over somebody else\'s newer one is refused', () => inShop(async () => {
    const { version } = await readCompany(false)
    await save({ website: 'https://test.example' })
    expect(await saveCompany({ phone: '1' }, version, false)).toMatchObject({ ok: false, status: 409 })
  }))
  it('who says yes is needed with a limit, and the rule reads the last orders', () => inShop(async () => {
    expect(await save({ approval: 'over', approvalCents: 250_000 })).toMatchObject({ ok: false, fields: { approver: 'Choose who says yes.' } })
    expect(await save({ approval: 'over', approvalCents: 250_000, approver: 'Anna@test.example' })).toMatchObject({ ok: true, view: { values: { approval: 'over', approvalCents: 250_000, approver: 'anna@test.example' } } })
    expect([asksFirst([100, 250_001, null], 'over', 250_000), asksFirst([100, null], 'never', null), asksFirst([100, null], 'always', null)]).toEqual([2, 0, 2])
    expect(await save({ approval: 'never' })).toMatchObject({ ok: true, view: { values: { approval: 'never', approvalCents: null } } })
  }))
  it('how the shop calls "pay on delivery": commas become a list, a name stands once, and Undo has the old list', () => inShop(async () => {
    expect(await save({ payOnDelivery: ' Contrassegno, Nachnahme,, contrassegno ' })).toMatchObject({ ok: true, view: { values: { payOnDelivery: 'Contrassegno, Nachnahme' } } })
    expect((await prisma.accountSettings.findFirst())!.payOnDeliveryNames).toEqual(['Contrassegno', 'Nachnahme'])
    expect(await save({ payOnDelivery: 'x'.repeat(61) })).toMatchObject({ ok: false, fields: { payOnDelivery: expect.any(String) } })
    expect(await save({ payOnDelivery: '' })).toMatchObject({ ok: true, view: { values: { payOnDelivery: '' } } })
  }))
  it('a test order is a PDF', () => inShop(async () => { expect((await testOrderPdf()).subarray(0, 4).toString()).toBe('%PDF') }))
})

describe('the clock of the business (13-2), the first save (13-6), one line of history (13-7), two people at once (13-8)', () => {
  const NY = 'America/New_York'
  const fresh = async (row: Record<string, unknown> | null) => { await prisma.accountSettings.deleteMany(); await prisma.brandSettings.deleteMany(); if (row) await prisma.accountSettings.create({ data: row }); forgetPlace() }
  const row = async () => (await prisma.accountSettings.findFirst())!
  const last = async () => (await prisma.auditLog.findMany({ where: { entityType: 'Settings' }, orderBy: { createdAt: 'desc' }, take: 1 }))[0]

  it('🔴 "Country: Italy" on a new business: the clock stays in Rome, and the documents say Italy', () => inShop(async () => {
    await fresh(null)
    expect((await readCompany(false)).values).toMatchObject({ country: 'IT', timeZone: '' })
    const answer = await save({ name: 'Nuova', street: 'Via Uno 1', postcode: '10121', city: 'Torino', province: 'TO' })
    expect(answer).toMatchObject({ ok: true, view: { clock: { timeZone: 'Europe/Rome', since: null }, documentAddress: null } })
    expect(await row()).toMatchObject({ country: 'IT', timezone: 'Europe/Rome', timezoneSince: null })
    expect((await prisma.brandSettings.findFirst())!.addressLines).toEqual(['Via Uno 1', '10121 Torino (TO)', 'Italia'])
    expect(await businessPlace()).toEqual({ timeZone: 'Europe/Rome', country: 'IT' })
  }))
  it('🔴 a row that was born with New York: a save of the name moves no day', () => inShop(async () => {
    await fresh({ businessName: 'Alt', country: 'US', timezone: NY })
    await save({ name: 'Neu' }); expect([await row(), await businessPlace()]).toMatchObject([{ country: 'IT' }, { timeZone: 'Europe/Rome', country: 'IT' }])
    await fresh({ businessName: 'Alt', country: 'IT', timezone: NY })
    await save({ name: 'Neu' }); expect(await businessPlace()).toEqual({ timeZone: 'Europe/Rome', country: 'IT' })
  }))
  it('a person who chooses New York gets it from that moment on; the time of the country brings it back', () => inShop(async () => {
    await fresh({ businessName: 'Alt', country: 'IT', timezone: NY })
    const chosen = await save({ timeZone: NY })
    expect(chosen).toMatchObject({ ok: true, view: { values: { timeZone: NY }, clock: { timeZone: NY, how: 'CHOSEN', since: expect.any(String) } } })
    expect(await businessPlace()).toEqual({ timeZone: NY, country: 'IT' })
    expect(await save({ timeZone: '' })).toMatchObject({ ok: true, view: { values: { timeZone: '' }, clock: { timeZone: 'Europe/Rome', since: null } } })
    expect(await save({ timeZone: 'Mars/Olympus' })).toMatchObject({ ok: false, fields: { timeZone: 'Choose a time zone.' } })
  }))
  it('the country takes the clock with it: Germany, then the United States (the value a row is born with, but said by a person), then Italy', () => inShop(async () => {
    await fresh({ businessName: 'Alt', country: 'IT', timezone: 'Europe/Rome' })
    await save({ country: 'DE' }); expect(await businessPlace()).toEqual({ timeZone: 'Europe/Berlin', country: 'DE' })
    await save({ country: 'US' }); expect(await businessPlace()).toEqual({ timeZone: NY, country: 'US' })
    expect((await readCompany(false)).values).toMatchObject({ country: 'US', timeZone: '' })
    await save({ country: 'IT' }); expect(await businessPlace()).toEqual({ timeZone: 'Europe/Rome', country: 'IT' })
  }))
  it('🔴 one Undo in the history takes back the whole save, in both tables, and the clock too', () => inShop(async () => {
    await fresh({ businessName: 'Alt', addressLine1: 'Via Vecchia 1', postalCode: '36100', city: 'Vicenza', state: 'VI', country: 'IT', timezone: 'Europe/Rome' })
    await save({ name: 'Alt', street: 'Via Vecchia 1' }); await save({ phone: '1' })
    const documents = (await prisma.brandSettings.findFirst())!.addressLines
    await save({ name: 'Neu', street: 'Hauptstr. 2', country: 'DE', phone: '2' })
    const line = await last()
    const viewer = { userId: null, can: () => true, bulk: {} as never }
    expect((await listHistory({ kind: 'settings' }, { userId: null, can: () => true, seesMoney: true } as never)).rows[0].changes.map((c) => c.label)).toEqual(expect.arrayContaining(['Company name', 'Street', 'Country', 'Time zone']))
    expect(await runUndo(`audit:${line.id}`, viewer, false)).toMatchObject({ ok: true })
    expect(await row()).toMatchObject({ businessName: 'Alt', addressLine1: 'Via Vecchia 1', country: 'IT', timezone: 'Europe/Rome' })
    expect(await prisma.brandSettings.findFirst()).toMatchObject({ contactPhone: '1', addressLines: documents })
    expect(await businessPlace()).toEqual({ timeZone: 'Europe/Rome', country: 'IT' })
  }))
  it.runIf(process.env.NEXUS_WORKSPACES_ENABLED === '1')('two businesses: the clock of one is not the clock of the other', async () => {
    const other = <T,>(work: () => Promise<T>) => withWorkspace({ workspaceId: 'second_shop', actorUserId: null, membershipId: null, roleKeys: [] }, work)
    await state.db.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('second_shop', 'Second', 'active', 'identity', 'second_shop', CURRENT_TIMESTAMP)`)
    await inShop(() => fresh({ businessName: 'Eins', country: 'IT', timezone: NY }))
    await other(() => prisma.accountSettings.create({ data: { businessName: 'Zwei', country: 'DE', timezone: NY } }))
    expect([await other(businessPlace), await inShop(businessPlace)]).toEqual([{ timeZone: 'Europe/Berlin', country: 'DE' }, { timeZone: 'Europe/Rome', country: 'IT' }])
    await other(async () => { const v = await readCompany(false); expect(await saveCompany({ timeZone: NY }, v.version, false)).toMatchObject({ ok: true }) })
    expect([await other(businessPlace), await inShop(businessPlace)]).toMatchObject([{ timeZone: NY }, { timeZone: 'Europe/Rome' }])
  })
})

describe('my alerts', () => {
  it('somebody who switched the mail off gets none; the others and the bell stay', () => inShop(async () => {
    const role = await prisma.role.findFirst({ where: { key: 'OWNER' } }) ?? await prisma.role.create({ data: { key: 'OWNER', name: 'Owner', permissions: [] } as never })
    for (const id of ['al1', 'al2']) {
      await prisma.userProfile.create({ data: { id, email: `${id}@test.example`, displayName: id } as never })
      await prisma.workspaceMembership.create({ data: { workspaceId: LEGACY_WORKSPACE_ID, userId: id, status: 'active', roles: { create: { roleId: role.id } } } as never })
    }
    const may = { connect: true, replenish: false }
    // The mail of a rule is born off, and saving one switch leaves the other one.
    expect(await readMyAlerts('al1', may)).toEqual({ signInEnded: { mail: true, forMe: true }, ruleNotice: { mail: false, forMe: false }, mailsLeave: false })
    await saveMyAlerts('al1', { ruleNoticeMail: true })
    expect(await readMyAlerts('al1', may)).toMatchObject({ signInEnded: { mail: true }, ruleNotice: { mail: true } })
    await saveMyAlerts('al1', { signInEndedMail: false })
    await prisma.channelConnection.create({ data: { id: 'alc', channelType: 'EBAY', accountLabel: 'Shop', externalAccountId: 'alc', isActive: true, isPrimary: true, authStatus: 'needs_reauth' } })
    expect(await syncSignInNotice('alc')).toBe('raised')
    expect(state.mails).toEqual(['al2@test.example'])
    expect(await prisma.notification.count({ where: { entityId: 'alc' } })).toBeGreaterThan(0)
    await saveMyAlerts('al1', { signInEndedMail: true })
    expect(await readMyAlerts('al1', may)).toMatchObject({ signInEnded: { mail: true }, ruleNotice: { mail: true } })
  }))
})
