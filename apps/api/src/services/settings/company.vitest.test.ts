/** Settings › Company: one field for each thing, over two tables; who gets the sign-in mail. Real database, no mail, no channel. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, mails: [] as string[] }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../../lib/queue.js', async () => (await import('../../test-support/fake-queue-module.js')).fakeQueueModule())
vi.mock('../email/transport.js', () => ({ sendEmail: async ({ to }: { to: string }) => { state.mails.push(to); return { ok: true, dryRun: false } } }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { syncSignInNotice } from '../cx/sign-in-ended.service.js'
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
  it('one save changes the address on documents and in Nexus, and both changes stand in the history', () => inShop(async () => {
    const answer = await save({ name: 'Test Moto Srl', street: 'Via Nuova 14' })
    expect(answer).toMatchObject({ ok: true, view: { documentAddress: null, documentName: null, values: { street: 'Via Nuova 14' } } })
    expect(await prisma.accountSettings.findFirst()).toMatchObject({ businessName: 'Test Moto Srl', addressLine1: 'Via Nuova 14' })
    expect((await prisma.brandSettings.findFirst())!.addressLines).toEqual(['Via Nuova 14', '36100 Vicenza (VI)', 'Italia'])
    expect((await prisma.auditLog.findMany({ where: { entityType: 'Settings' } })).map((a) => a.entityId).sort()).toEqual(['account', 'company'])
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
  it('a test order is a PDF', () => inShop(async () => { expect((await testOrderPdf()).subarray(0, 4).toString()).toBe('%PDF') }))
})

describe('my alerts', () => {
  it('somebody who switched the mail off gets none; the others and the bell stay', () => inShop(async () => {
    const role = await prisma.role.findFirst({ where: { key: 'OWNER' } }) ?? await prisma.role.create({ data: { key: 'OWNER', name: 'Owner', permissions: [] } as never })
    for (const id of ['al1', 'al2']) {
      await prisma.userProfile.create({ data: { id, email: `${id}@test.example`, displayName: id } as never })
      await prisma.workspaceMembership.create({ data: { workspaceId: LEGACY_WORKSPACE_ID, userId: id, status: 'active', roles: { create: { roleId: role.id } } } as never })
    }
    expect(await readMyAlerts('al1', true)).toEqual({ signInEnded: { mail: true, forMe: true } })
    await saveMyAlerts('al1', { signInEndedMail: false })
    await prisma.channelConnection.create({ data: { id: 'alc', channelType: 'EBAY', accountLabel: 'Shop', externalAccountId: 'alc', isActive: true, isPrimary: true, authStatus: 'needs_reauth' } })
    expect(await syncSignInNotice('alc')).toBe('raised')
    expect(state.mails).toEqual(['al2@test.example'])
    expect(await prisma.notification.count({ where: { entityId: 'alc' } })).toBeGreaterThan(0)
    await saveMyAlerts('al1', { signInEndedMail: true })
    expect((await readMyAlerts('al1', true)).signInEnded.mail).toBe(true)
  }))
})
