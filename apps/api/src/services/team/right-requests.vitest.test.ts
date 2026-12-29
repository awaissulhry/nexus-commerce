/**
 * "Ask for this right" and the owner's one Yes, on real SQL (PGlite, production policies, two businesses). Invented people only.
 * 🔴 Only an owner can say yes, only for their own business, and a Yes opens a page to read — never money, never a right to change.
 */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { ALL_PERMISSIONS, SYSTEM_ROLES } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'
import { createWorkspaceService } from '../workspace.service.js'

const mails = vi.hoisted(() => [] as Array<{ to: string; subject: string; html: string }>)
vi.mock('../email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: vi.fn(async (mail: never) => { mails.push(mail); return { ok: true } }) }))
import { ASK_PER_DAY, ASKABLE, createRightRequests } from './right-requests.service.js'
import { roleSummary } from './role-summary.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
let service: ReturnType<typeof createWorkspaceService>
let rights: ReturnType<typeof createRightRequests>
const role: Record<string, string> = {}
const db = () => database.client
const person = (displayName: string) => db().userProfile.create({ data: { email: `${displayName.toLowerCase()}-${randomUUID()}@person.example.test`, displayName, status: 'active' } })
const inside = async <T>(userId: string, workspaceId: string, work: () => Promise<T>) => withWorkspace((await service.membership(userId, workspaceId)).context, work)
async function team() {
  const paola = await person('Paola'), marco = await person('Marco')
  const { id } = await service.create(paola.id, { name: 'Test shop', country: 'IT', currency: 'EUR', timezone: 'Europe/Rome', creationKey: randomUUID() })
  await inside(paola.id, id, () => db().workspaceMembership.create({ data: { workspaceId: id, userId: marco.id, roles: { create: { roleId: role.WAREHOUSE } } } }))
  return { paola, marco, id }
}
const questions = (userId: string, id: string) => inside(userId, id, () => db().notification.findMany({ where: { userId, type: 'right.asked' } }))

beforeAll(async () => {
  database = await formulaDatabase()
  service = createWorkspaceService(db())
  rights = createRightRequests(db(), service)
  role.OWNER = (await db().role.create({ data: { key: 'OWNER', name: 'Owner', isSystem: true } })).id
  role.WAREHOUSE = (await db().role.create({ data: { key: 'WAREHOUSE', name: 'Warehouse', isSystem: true, permissions: ['pages.dashboard', 'orders.fulfill'] } })).id
}, 240_000)
afterAll(async () => { await database?.close() }, 30_000)
beforeEach(() => { mails.length = 0 })

it('asked once: the owner has one message with one link, and asking again asks nobody again', async () => {
  const { paola, marco, id } = await team()
  const ask = () => inside(marco.id, id, () => rights.askForRight(marco.id, id, { right: 'pages.fulfillment', page: '/fulfillment/stock' }))
  expect(await inside(marco.id, id, () => rights.lookAtRight(marco.id, id, 'pages.fulfillment'))).toMatchObject({ roleNames: ['Warehouse'], who: ['Paola'], has: false, asked: false, askable: true })
  expect(await ask()).toEqual({ state: 'ASKED', who: ['Paola'] })
  expect(await ask()).toEqual({ state: 'ASKED', who: ['Paola'] })
  const [question, ...more] = await questions(paola.id, id)
  expect(more).toEqual([])
  expect(question.href).toBe(`/profiles/ask/${id}/${question.id}`)
  expect(mails.map((mail) => mail.to)).toEqual([paola.email])
  expect((await inside(marco.id, id, () => rights.lookAtRight(marco.id, id, 'pages.fulfillment'))).asked).toBe(true)
})
it('🔴 one Yes opens the page for this one person, and nobody else; they hear of it; a second press tells nothing again', async () => {
  const { paola, marco, id } = await team()
  const anna = await person('Anna')
  await inside(paola.id, id, () => db().workspaceMembership.create({ data: { workspaceId: id, userId: anna.id, roles: { create: { roleId: role.WAREHOUSE } } } }))
  await inside(marco.id, id, () => rights.askForRight(marco.id, id, { right: 'pages.fulfillment', page: '/fulfillment/stock' }))
  const [question] = await questions(paola.id, id)
  expect(await inside(paola.id, id, () => rights.readRequest(paola.id, id, question.id))).toMatchObject({ state: 'OPEN', person: { name: 'Marco', roleNames: ['Warehouse'] }, gives: ASKABLE['pages.fulfillment'] })
  mails.length = 0
  const yes = () => inside(paola.id, id, () => rights.answerRequest(paola.id, id, question.id, true))
  await yes(); await yes()
  const marcoNow = await service.membership(marco.id, id)
  for (const right of ASKABLE['pages.fulfillment']) expect(marcoNow.permissions.has(right)).toBe(true)
  expect(marcoNow.permissions.has('orders.fulfill')).toBe(true)
  expect([...marcoNow.permissions].filter((right) => right.startsWith('financials.') || /\.(edit|manage|create|approve|adjust|delete)$/.test(right))).toEqual([])
  expect((await service.membership(anna.id, id)).permissions.has('pages.fulfillment')).toBe(false)
  expect(mails.map((mail) => mail.to)).toEqual([marco.email])
  expect(await inside(paola.id, id, () => db().notification.findMany({ where: { userId: marco.id }, select: { type: true, href: true } }))).toEqual([{ type: 'right.answered', href: '/fulfillment/stock' }])
  // A second right joins the first in the same role.
  await inside(marco.id, id, () => rights.askForRight(marco.id, id, { right: 'pages.pricing' }))
  const next = (await questions(paola.id, id)).find((row) => row.id !== question.id)!
  await inside(paola.id, id, () => rights.answerRequest(paola.id, id, next.id, true))
  expect((await service.membership(marco.id, id)).roles.map((r) => r.role.name).sort()).toEqual(['Extra rights: Marco', 'Warehouse'])
  // The person is still "Warehouse": the extra rights are not a role somebody would know.
  expect(await inside(marco.id, id, () => rights.lookAtRight(marco.id, id, 'pages.settings'))).toMatchObject({ roleNames: ['Warehouse'], has: false })
  expect((await service.list(marco.id)).find((profile: { id: string }) => profile.id === id)?.roleNames).toEqual(['Warehouse'])
})
it('🔴 reading the question in the bell is no answer: it stays open until an owner says yes or no', async () => {
  const { paola, marco, id } = await team()
  const ask = () => inside(marco.id, id, () => rights.askForRight(marco.id, id, { right: 'pages.orders', page: '/orders' }))
  await ask()
  const [question] = await questions(paola.id, id)
  // The bell marks a notice as read when it is pressed, and "Mark all read" does it for all.
  await inside(paola.id, id, () => db().notification.updateMany({ where: { userId: paola.id }, data: { readAt: new Date() } }))
  expect((await inside(paola.id, id, () => rights.readRequest(paola.id, id, question.id))).state).toBe('OPEN')
  expect((await inside(marco.id, id, () => rights.lookAtRight(marco.id, id, 'pages.orders'))).asked).toBe(true)
  mails.length = 0
  expect(await ask()).toMatchObject({ state: 'ASKED' })
  expect(mails).toEqual([])
  await inside(paola.id, id, () => rights.answerRequest(paola.id, id, question.id, true))
  expect((await service.membership(marco.id, id)).permissions.has('pages.orders')).toBe(true)
  expect(mails.map((mail) => mail.to)).toEqual([marco.email])
  // Answered: it stands no longer among the open questions of the bell.
  expect(await questions(paola.id, id)).toEqual([])
})
it('No changes nothing, and says so to the person', async () => {
  const { paola, marco, id } = await team()
  await inside(marco.id, id, () => rights.askForRight(marco.id, id, { right: 'pages.pricing', page: '//evil.example' }))
  const [question] = await questions(paola.id, id)
  expect((question.meta as { page: unknown }).page).toBeNull()
  await inside(paola.id, id, () => rights.answerRequest(paola.id, id, question.id, false))
  expect((await service.membership(marco.id, id)).permissions.has('pages.pricing')).toBe(false)
  expect((await inside(paola.id, id, () => rights.readRequest(paola.id, id, question.id))).state).toBe('ANSWERED')
})
it('🔴 nobody but an owner of this business can read or answer it', async () => {
  const { paola, marco, id } = await team()
  const other = await team()
  await inside(marco.id, id, () => rights.askForRight(marco.id, id, { right: 'pages.orders' }))
  const [question] = await questions(paola.id, id)
  await expect(inside(marco.id, id, () => rights.answerRequest(marco.id, id, question.id, true))).rejects.toMatchObject({ code: 'workspace_owner_required' })
  await expect(inside(other.paola.id, other.id, () => rights.answerRequest(other.paola.id, other.id, question.id, true))).rejects.toMatchObject({ code: 'request_gone' })
  await expect(rights.lookAtRight(other.paola.id, id, 'pages.orders')).rejects.toMatchObject({ code: 'workspace_unavailable' })
  expect((await service.membership(marco.id, id)).permissions.has('pages.orders')).toBe(false)
})
it('🔴 only the owners of this business hear of it: not another member, not an owner elsewhere, not one who left', async () => {
  const { paola, marco, id } = await team()
  const other = await team()
  const [luca, sara, anna] = [await person('Luca'), await person('Sara'), await person('Anna')]
  await inside(paola.id, id, async () => {
    await db().workspaceMembership.create({ data: { workspaceId: id, userId: luca.id, roles: { create: { roleId: role.OWNER } } } })
    await db().workspaceMembership.create({ data: { workspaceId: id, userId: sara.id, status: 'revoked', roles: { create: { roleId: role.OWNER } } } })
    await db().workspaceMembership.create({ data: { workspaceId: id, userId: anna.id, roles: { create: { roleId: role.WAREHOUSE } } } })
  })
  expect((await inside(marco.id, id, () => rights.askForRight(marco.id, id, { right: 'pages.orders' }))).who).toEqual(['Paola', 'Luca'])
  expect(mails.map((mail) => mail.to).sort()).toEqual([paola.email, luca.email].sort())
  expect(await questions(other.paola.id, other.id)).toEqual([])
  // One owner's Yes answers it for the other one too.
  const [forPaola] = await questions(paola.id, id), [forLuca] = await inside(luca.id, id, () => db().notification.findMany({ where: { userId: luca.id } }))
  await inside(luca.id, id, () => rights.answerRequest(luca.id, id, forLuca.id, true))
  expect((await inside(paola.id, id, () => rights.readRequest(paola.id, id, forPaola.id))).state).toBe('GIVEN')
})
it('🔴 one person asks at most 5 times a day; tomorrow it goes on; another person is not held up', async () => {
  const { paola, marco, id } = await team()
  const anna = await person('Anna')
  await inside(paola.id, id, () => db().workspaceMembership.create({ data: { workspaceId: id, userId: anna.id, roles: { create: { roleId: role.WAREHOUSE } } } }))
  const all = Object.keys(ASKABLE).filter((right) => right !== 'pages.dashboard')
  const ask = (who: string, right: string) => inside(who, id, () => rights.askForRight(who, id, { right }))
  for (const right of all.slice(0, ASK_PER_DAY)) await ask(marco.id, right)
  await expect(ask(marco.id, all[ASK_PER_DAY])).rejects.toMatchObject({ code: 'asked_enough', statusCode: 429 })
  expect(mails).toHaveLength(ASK_PER_DAY)
  expect(await ask(marco.id, all[0])).toMatchObject({ state: 'ASKED' }) // asked already: no new message, so no refusal
  expect(await ask(anna.id, all[ASK_PER_DAY])).toMatchObject({ state: 'ASKED' })
  await inside(paola.id, id, () => db().notification.updateMany({ where: { userId: paola.id }, data: { createdAt: new Date(Date.now() - 25 * 3_600_000) } }))
  expect(await ask(marco.id, all[ASK_PER_DAY])).toMatchObject({ state: 'ASKED' })
})
it('🔴 what a Yes can give is short: pages and reading, no money, no change, nothing of the team', async () => {
  const given = new Set(Object.values(ASKABLE).flat())
  for (const right of given) { expect(ALL_PERMISSIONS).toContain(right); expect(right).toMatch(/^pages\.|\.view$/); expect(right).not.toMatch(/financials|users|roles|admin|audit|teamAccess|developer/) }
  const { marco, id } = await team()
  for (const right of ['users.manage', 'financials.view', 'pages.admin', '__proto__', 7, null]) await expect(inside(marco.id, id, () => rights.askForRight(marco.id, id, { right }))).rejects.toMatchObject({ code: 'right_not_askable' })
})
it('what a role may do, for the invitation', () => {
  const of = (key: keyof typeof SYSTEM_ROLES) => roleSummary([SYSTEM_ROLES[key]])
  expect(of('OWNER')).toEqual({ can: ['everything'], cannot: [] })
  expect(of('FULFILLMENT')).toEqual({ can: ['pack', 'stock'], cannot: ['money', 'settings'] })
  expect(of('VIEWER')).toEqual({ can: ['look'], cannot: ['change', 'money', 'settings'] })
  expect(of('FINANCE')).toEqual({ can: ['look', 'money'], cannot: ['change', 'settings'] })
})
