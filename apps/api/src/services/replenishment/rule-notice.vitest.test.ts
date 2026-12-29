/**
 * The notice of a replenishment rule: the bell of everybody who may run Replenishment, one entry a day for each rule; the mail
 * only to who switched it on. Two businesses, business profiles ON. The mail service is a fake: nothing leaves.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

const state = vi.hoisted(() => ({ db: null as any, mails: [] as Array<{ to: string; subject: string; text: string }>, answer: { ok: true, dryRun: false } as { ok: boolean; dryRun: boolean; error?: string } }))
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, k) => Reflect.get(state.db.client, k) }) }))
vi.mock('../email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: vi.fn(async (m: { to: string; subject: string; text: string }) => { state.mails.push({ to: m.to, subject: m.subject, text: m.text }); return { provider: 'mock', ...state.answer } }) }))

import { hitsOf, sendRuleNotices, skuWords } from './rule-notice.service.js'
import { saveMyAlerts } from '../settings/my-alerts.service.js'

const OTHER = 'rule-notice-other'
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inside = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => state.db.client
const NOON = new Date('2026-12-28T11:00:00.000Z')
const bells = (ws: string) => inside(ws, async () => (await db().notification.findMany({ orderBy: { userId: 'asc' } })).map((n: any) => ({ who: n.userId, title: n.title, body: n.body, unread: n.readAt === null })))
let rule = ''

beforeAll(async () => {
  process.env.NEXUS_WORKSPACES_ENABLED = '1'
  state.db = await formulaDatabase()
  await state.db.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${OTHER}', 'Second', 'active', 'test', '${OTHER}', CURRENT_TIMESTAMP)`)
  const people = async (ws: string, list: Array<[string, string]>) => inside(ws, async () => {
    for (const [id, right] of list) {
      const role = await db().role.create({ data: { key: `TEST_${id}`, name: id, permissions: [right] } })
      await db().userProfile.create({ data: { id, email: `${id}@test.example`, displayName: id } })
      await db().workspaceMembership.create({ data: { workspaceId: ws, userId: id, status: 'active', roles: { create: { roleId: role.id } } } })
    }
  })
  await people(LEGACY_WORKSPACE_ID, [['anna', 'replenishment.run'], ['bruno', 'replenishment.run'], ['carla', 'replenishment.view']])
  await people(OTHER, [['dario', 'replenishment.run']])
  rule = (await inside<{ id: string }>(LEGACY_WORKSPACE_ID, () => db().automationRule.create({ data: { domain: 'replenishment', name: 'Stockout emergency', trigger: 'stockout_imminent' } }))).id
}, 180_000)
afterAll(async () => {
  if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
  else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
  await state.db?.close()
}, 30_000)

const send = (skus: string[], at = NOON, ws = LEGACY_WORKSPACE_ID, message: string | null = null) => inside(ws, () => sendRuleNotices(skus.map((sku) => ({ ruleId: rule, sku, message })), at))

describe('hitsOf', () => {
  const result = (delivered: boolean) => ({ ruleId: 'r1', actionResults: [{ type: 'create_po', ok: true }, { type: 'notify', ok: true, output: { delivered, message: 'Look' } }] })
  it('a rule that acted says it; one in dry run says nothing; without a SKU there is nothing to say', () => {
    expect(hitsOf([result(true)], { product: { sku: 'A' } })).toEqual([{ ruleId: 'r1', sku: 'A', message: 'Look' }])
    expect(hitsOf([result(false)], { product: { sku: 'A' } })).toEqual([])
    expect(hitsOf([result(true)], {})).toEqual([])
  })
  it('names five SKUs and counts the rest', () => {
    expect(skuWords(['A'])).toBe('1 SKU: A')
    expect(skuWords(['A', 'B', 'C', 'D', 'E', 'F', 'G'])).toBe('7 SKUs: A, B, C, D, E and 2 more')
  })
})

describe('the notice', () => {
  it('🔴 is born in the bell only: nobody gets a mail who did not switch it on', async () => {
    expect(await send(['A', 'B'])).toEqual({ bell: 2, mails: 0 })
    expect(await bells(LEGACY_WORKSPACE_ID)).toEqual([
      { who: 'anna', title: 'Rule "Stockout emergency"', body: '2 SKUs: A, B', unread: true },
      { who: 'bruno', title: 'Rule "Stockout emergency"', body: '2 SKUs: A, B', unread: true },
    ])
    expect(state.mails).toEqual([])
  })
  it('🔴 the same SKUs again the same day say nothing; a new SKU comes to the same entry, unread again', async () => {
    await inside(LEGACY_WORKSPACE_ID, () => db().notification.updateMany({ data: { readAt: NOON } }))
    expect(await send(['A'])).toEqual({ bell: 0, mails: 0 })
    expect((await bells(LEGACY_WORKSPACE_ID)).map((b: any) => b.unread)).toEqual([false, false])
    await send(['C'])
    expect(await bells(LEGACY_WORKSPACE_ID)).toMatchObject([{ who: 'anna', body: '3 SKUs: A, B, C', unread: true }, { who: 'bruno', unread: true }])
  })
  it('🔴 the mail goes to who switched it on, once a day for each rule, with the words of the rule', async () => {
    await inside(LEGACY_WORKSPACE_ID, () => saveMyAlerts('anna', { ruleNoticeMail: true }))
    // Carla may only look: switched on or not, no notice of a rule is for her.
    await inside(LEGACY_WORKSPACE_ID, () => saveMyAlerts('carla', { ruleNoticeMail: true }))
    const tomorrow = new Date(NOON.getTime() + 86_400_000)
    expect(await send(['A'], tomorrow, LEGACY_WORKSPACE_ID, 'Order by phone.')).toEqual({ bell: 2, mails: 1 })
    expect(state.mails).toMatchObject([{ to: 'anna@test.example', subject: 'Rule "Stockout emergency"' }])
    expect(state.mails[0]!.text).toContain('Order by phone. 1 SKU: A')
    await send(['B'], tomorrow)
    expect(state.mails).toHaveLength(1)
  })
  it('mails that are off on the server, or a mail service that says no, count as none; the bell stays', async () => {
    const day = (n: number) => new Date(NOON.getTime() + n * 86_400_000)
    state.answer = { ok: true, dryRun: true }
    expect(await send(['A'], day(2))).toEqual({ bell: 2, mails: 0 })
    state.answer = { ok: false, dryRun: false, error: 'no' }
    expect(await send(['A'], day(3))).toEqual({ bell: 2, mails: 0 })
  })
  it('🔴 another business neither sees the entries nor can name the rule', async () => {
    expect(await send(['A'], NOON, OTHER)).toEqual({ bell: 0, mails: 0 })
    expect(await bells(OTHER)).toEqual([])
  })
})
