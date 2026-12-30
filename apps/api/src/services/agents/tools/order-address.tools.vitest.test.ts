/**
 * Round 37 — `set-order-address`, and where somebody lives in the records of a request: asked by Claude through its own door
 * (mcp-tool-call.ts), approved or refused through the Approvals page's own path, on a real PostgreSQL (PGlite, production schema and
 * policies). Nothing leaves the machine. Invented people and places only.
 *
 * The rule that everything here is held against: when a request is over, none of the parts of an address, the new one or the one before,
 * stands anywhere but in the order (`kept`): run, request, plan step, change, example, history, audit.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 180_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, agentPlanQueue: null, buyerMessageSendQueue: {},
  addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
vi.mock('../../message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: vi.fn() }))
/** A fault of the database that repeats what it was about to write, once. */
const fault = vi.hoisted(() => ({ next: false }))
vi.mock('../../orders/ship-to-edit.service.js', async (original) => {
  const real = await original<typeof import('../../orders/ship-to-edit.service.js')>()
  return { ...real, setShipToOverride: vi.fn(async (...args: Parameters<typeof real.setShipToOverride>) => {
    if (fault.next && !args[3]?.look) { fault.next = false; throw new Error(`Invalid order.update() invocation: ${JSON.stringify(args[1])}`) }
    return real.setShipToOverride(...args)
  }) }
})

import { logger } from '../../../utils/logger.js'
import { commitScheduledApproval, decideFleetApproval, runApprovalMaintenance } from '../../agent-fleet/approval-inbox.service.js'
import { queueDetail } from '../../agent-fleet/approval-queue.service.js'
import { runToolForClaude } from '../../mcp/mcp-tool-call.js'
import type { McpPrincipal } from '../../mcp/mcp-auth.js'
import { eraseBuyer, purgeDue, upsertIncoming } from '../../messages/thread-store.js'
import { threadKeys } from '../../messages/thread-rules.js'
import { listApprovals, requestApproval } from '../approval-gate.service.js'
import type { UserPrincipal } from '../call-tool.js'
import { setNoApproval } from '../claude-trust.service.js'
import { ADDRESS_OUT, PLAN_TITLE, takeAddressesOut } from '../address-records.js'
import { amendPlan } from '../change-plan.service.js'
import { getTool } from '../tool-registry.js'

const A = LEGACY_WORKSPACE_ID, B = 'order_address_bravo'
const NAMES: Record<string, string> = { [A]: '', [B]: 'Bravo address business' }
/** What stood there before: at the shop, and typed by somebody. */
const OLD = { name: 'Tina Altmann', address1: 'Altgasse 77', city: 'Oldstadt', zip: '10115', country_code: 'DE', phone: '+49 30 5550001' }
const NEW = { name: 'Nora Neumann', street: 'Neuweg 22', postalCode: '80331', city: 'Newburg', phone: '+49 89 5550002' }
const PARTS = ['Altmann', 'Altgasse', 'Oldstadt', '10115', '5550001', 'Neumann', 'Neuweg', '80331', 'Newburg', '5550002']
let person = ''
let n = 0
const db = () => database.client
const workspace = (workspaceId: string) => ({ workspaceId, actorUserId: person || null, membershipId: null, roleKeys: ['OWNER'] })
const inside = <T>(work: () => Promise<T>, workspaceId = A) => withWorkspace(workspace(workspaceId), work)
const ALL = [...Object.values(FEATURES), ...Object.values(FIELDS)] as string[]
const claude = (workspaceId = A, permissions = ALL): McpPrincipal => ({
  kind: 'user', userId: person, label: 'Olga Owner', permissions: { isOwner: false, permissions: new Set(permissions) }, workspace: workspace(workspaceId), via: 'claude',
  scopes: ['nexus.read', 'nexus.write', 'nexus.run'], business: { id: workspaceId, name: NAMES[workspaceId] }, oauthGrantId: 'grant-1',
}) as unknown as McpPrincipal
const owner = (workspaceId = A, permissions = ALL) => ({ kind: 'user', userId: person, label: 'Olga Owner', permissions: { isOwner: permissions === ALL, permissions: new Set(permissions) }, workspace: workspace(workspaceId), via: 'app' }) as unknown as UserPrincipal

const call = async (name: string, args: Record<string, unknown>, workspaceId = A, permissions = ALL) => {
  const tool = getTool(name)!
  const out = await runToolForClaude(claude(workspaceId, permissions), tool, { ...args, ...(tool.readOnly ? {} : { business: NAMES[workspaceId] }) }) as { isError?: boolean; content: Array<{ text: string }> }
  return { isError: !!out.isError, text: out.content[0].text, answer: JSON.parse(out.content[0].text) }
}
const ask = async (args: Record<string, unknown>, workspaceId = A) => {
  const out = await call('set-order-address', args, workspaceId)
  expect(out.isError, out.text).toBe(false)
  return { id: out.answer.approvalId as string, preview: out.answer.preview, answer: out.answer }
}
const order = (data: Record<string, unknown> = {}, workspaceId = A) => inside(async () => (await db().order.create({ data: {
  channel: 'SHOPIFY', channelOrderId: `#T-${++n}`, status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '20.00', customerName: 'Tina Altmann', customerEmail: `tina-${n}@example.test`, shippingAddress: OLD, fulfillmentMethod: 'OWN', ...data,
} as never })), workspaceId) as Promise<{ id: string; channelOrderId: string; customerEmail: string }>
const read = (id: string, workspaceId = A) => inside(() => db().order.findUniqueOrThrow({ where: { id }, select: { shippingAddress: true, shippingAddressOverride: true } }), workspaceId) as Promise<{ shippingAddress: unknown; shippingAddressOverride: Record<string, string> | null }>
/** A person says yes, and the stop window ends. */
const yes = async (id: string, workspaceId = A) => {
  const said = await inside(() => decideFleetApproval({ id, decision: 'approve', actor: owner(workspaceId) }), workspaceId)
  expect(said.ok, said.error).toBe(true)
  await inside(() => db().agentApproval.update({ where: { id }, data: { executeAfter: new Date(Date.now() - 1000) } }), workspaceId)
  return inside(() => commitScheduledApproval(id), workspaceId)
}
/** Every record of requests, runs and history of a business, as one text. The order itself is not in it. */
const kept = (workspaceId = A) => inside(async () => JSON.stringify([
  await db().agentRun.findMany({}), await db().agentApproval.findMany({}), await db().agentPlanStep.findMany({}), await db().agentChange.findMany({}), await db().agentExemplar.findMany({}), await db().agentControlAudit.findMany({}), await db().auditLog.findMany({}), await db().eventOutbox.findMany({}),
]), workspaceId)
const nothingKept = async (workspaceId = A) => { const all = await kept(workspaceId); for (const part of PARTS) expect(all, part).not.toContain(part) }

beforeAll(async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('nothing may leave the machine') }))
  vi.stubEnv('NEXUS_OAUTH_ISSUER', 'https://web.example.test')
  database = await formulaDatabase()
  await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${B}', '${NAMES[B]}', 'active', 'test', '${B}', now())`)
  NAMES[A] = (await db().workspace.findUniqueOrThrow({ where: { id: A } })).name
  const role = await db().role.create({ data: { key: `T_${randomUUID().slice(0, 8)}`, name: 'T', description: 'test', isSystem: false, permissions: ALL } })
  person = (await db().userProfile.create({ data: { email: `${randomUUID()}@example.test`, status: 'active', displayName: 'Olga Owner', roleAssignments: { create: { roleId: role.id } } } as never })).id
  for (const workspaceId of [A, B]) {
    const member = await db().workspaceMembership.create({ data: { workspaceId, userId: person, status: 'active' } })
    await db().workspaceMemberRole.create({ data: { membershipId: member.id, roleId: role.id } })
  }
}, 180_000)
beforeEach(async () => {
  fault.next = false
  for (const workspaceId of [A, B]) await inside(async () => { await db().agentRun.deleteMany({}); await db().agentExemplar.deleteMany({}); await db().agentAutonomy.deleteMany({}); await db().agentControlAudit.deleteMany({}) }, workspaceId)
})
afterAll(async () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); await database?.close() }, 30_000)

describe('what the one who says yes reads', () => {
  it('which parts change with the new values, never the old address; what the shop keeps; the name and the country as a warning', async () => {
    const one = await order()
    const { preview, answer } = await ask({ orderId: one.id, address: { ...NEW, country: 'at' } })
    expect(answer.status).toBe('waiting_for_approval')
    expect(preview.summary).toBe(`Order ${one.channelOrderId}: the parcel goes to another address. New: name, street, postal code, town, country and telephone.`)
    expect(preview.changes).toEqual([['Name', 'Nora Neumann'], ['Street', 'Neuweg 22'], ['Postal code', '80331'], ['Town', 'Newburg'], ['Country', 'Austria (AT)'], ['Telephone', '+49 89 5550002']].map(([field, to]) => ({ field, to })))
    expect(preview.warnings.join('\n')).toMatch(/Another country: Nexus chooses carrier.*\nAnother name: somebody else.*\nThe postal code does not look like one of this country.*\nOnly Nexus changes: .* The order at Shopify and the invoice keep the old one\.\nPayPal and eBay protect/)
    for (const old of PARTS.slice(0, 5)) expect(JSON.stringify(answer), old).not.toContain(old)
    // The words of a warning are kept nowhere else: none of them repeats a value.
    for (const part of PARTS) expect(preview.warnings.join() + preview.summary + preview.note, part).not.toContain(part)
    const card = await inside(() => queueDetail(answer.approvalId, owner()))
    expect(card!.allChanges[0]).toEqual({ label: 'Goes to', from: null, to: 'Name: Nora Neumann · Street: Neuweg 22 · Postal code: 80331 · Town: Newburg · Country: Austria (AT) · Telephone: +49 89 5550002' })
    expect(card!.allChanges.slice(1).every((line) => line.label === 'Know this')).toBe(true)
  })

  it('only the parts that change are given; the others stay; null takes a part off', async () => {
    const one = await order({ shippingAddressOverride: { name: 'Tina Altmann', addressLine1: 'Altgasse 77', addressLine2: 'Hinterhaus', city: 'Oldstadt', postalCode: '10115', countryCode: 'DE' } })
    const { id, preview } = await ask({ orderId: one.id, address: { street: 'Neuweg 22', street2: null } })
    expect(preview.changes).toEqual([{ field: 'Street', to: 'Neuweg 22' }, { field: 'Address line 2', to: null }])
    expect(await yes(id)).toMatchObject({ ok: true, status: 'executed' })
    expect((await read(one.id)).shippingAddressOverride).toEqual({ name: 'Tina Altmann', addressLine1: 'Neuweg 22', city: 'Oldstadt', postalCode: '10115', countryCode: 'DE' })
  })
})

describe('a label with half of the old address goes nowhere', () => {
  it('another town, street or person: the parts that would stay are asked for, by their name only; null takes one off', async () => {
    const one = await order({ shippingAddressOverride: { name: 'Tina Altmann', company: 'Altmann Test', addressLine1: 'Altgasse 77', addressLine2: 'Hinterhaus', city: 'Oldstadt', stateOrProvince: 'BE', postalCode: '10115', countryCode: 'DE', phone: '+49 30 5550001' } })
    const said = async (address: Record<string, unknown>) => (await call('set-order-address', { orderId: one.id, address })).answer.error as string | undefined
    expect(await said({ city: 'Newburg' })).toBe(`Order ${one.channelOrderId}: parts of the old address would stay on the label. Give also: postalCode, street, province and street2. When the new address has none, null takes the old one off (company, street2, province, phone). Nothing was queued.`)
    expect(await said({ country: 'AT' })).toMatch(/Give also: city, postalCode, street, province and street2\./)
    expect(await said({ street: 'Neuweg 22' })).toMatch(/Give also: street2\./)
    expect(await said({ name: 'Nora Neumann' })).toMatch(/Give also: company and phone\./)
    // The same words in other letters are no other town; a floor or a telephone alone changes nothing else.
    expect(await said({ city: 'OLDSTADT', street2: '2. Stock' })).toBeUndefined()
    expect(await said({ phone: '+49 89 5550002' })).toBeUndefined()
    expect(await said({ street: 'Neuweg 22', street2: null, city: 'Newburg', postalCode: '80331', province: null })).toBeUndefined()
  })
})

describe('🔴 the address goes out of every record', () => {
  it('approved: the order has it, the shop\'s own stays, and nothing else keeps a part of it; the page and Claude read that it was changed', async () => {
    const one = await order()
    const { id } = await ask({ orderId: one.id, address: NEW })
    // It waits: the one who approves reads it in the request, and only there.
    expect(JSON.stringify(await inside(() => db().agentRun.findMany({})))).not.toContain('Neuweg')
    expect(await yes(id)).toMatchObject({ ok: true, status: 'executed' })
    expect(await read(one.id)).toEqual({ shippingAddress: OLD, shippingAddressOverride: { name: 'Nora Neumann', addressLine1: 'Neuweg 22', city: 'Newburg', postalCode: '80331', countryCode: 'DE', phone: '+49 89 5550002' } })
    await nothingKept()
    const row = await inside(() => db().agentApproval.findUniqueOrThrow({ where: { id }, include: { changes: true } }))
    expect(row).toMatchObject({ status: 'executed', args: { orderId: one.id, address: ADDRESS_OUT }, preview: { summary: expect.stringContaining('New: name, street'), changes: ['Name', 'Street', 'Postal code', 'Town', 'Telephone'].map((field) => ({ field, to: ADDRESS_OUT })), order: { id: one.id } }, changes: [{ before: { orderId: one.id, address: 'shop' }, after: { orderId: one.id, address: 'typed', mark: expect.any(String) }, undoTool: 'set-order-address' }] })
    expect(await inside(() => db().agentExemplar.count({ where: { charterKey: 'claude' } }))).toBe(1)
    const told = await call('approval-status', { approvalId: id })
    expect(told.answer.status).toBe('executed')
    for (const part of PARTS) expect(told.text, part).not.toContain(part)
    const card = await inside(() => queueDetail(id, owner()))
    expect(card!.allChanges[0]).toEqual({ label: 'New', from: null, to: 'Name, Street, Postal code, Town, Telephone' })
    // A second pass finds nothing to do.
    expect(await inside(() => takeAddressesOut())).toBe(0)
  })

  it('refused by a person, too old, replaced by an edit, a run that died: the same', async () => {
    const asked = async () => (await ask({ orderId: (await order()).id, address: NEW })).id
    const [refused, old, replaced, died, waits] = [await asked(), await asked(), await asked(), await asked(), await asked()]
    expect((await inside(() => decideFleetApproval({ id: refused, decision: 'reject', actor: owner() }))).ok).toBe(true)
    await inside(async () => {
      await db().agentApproval.update({ where: { id: old }, data: { expiresAt: new Date(Date.now() - 1000) } })
      await db().agentApproval.update({ where: { id: replaced }, data: { status: 'superseded' } })
      await db().agentApproval.update({ where: { id: died }, data: { status: 'executing', decidedAt: new Date(Date.now() - 2 * 3_600_000) } })
    })
    await inside(() => runApprovalMaintenance())
    const rows = await inside(() => db().agentApproval.findMany({ select: { id: true, status: true, args: true, preview: true } }))
    const of = (id: string) => rows.find((row) => row.id === id)!
    for (const [id, status] of [[refused, 'rejected'], [old, 'expired'], [replaced, 'superseded'], [died, 'executing']] as const) {
      expect(of(id).status).toBe(status)
      for (const part of PARTS) expect(JSON.stringify(of(id)), `${status} ${part}`).not.toContain(part)
    }
    // One that waits keeps it: a person must read it.
    expect(JSON.stringify(of(waits))).toContain('Neuweg 22')
    await inside(() => decideFleetApproval({ id: waits, decision: 'reject', actor: owner() }))
    await nothingKept()
  })

  it('a step of a plan: out when the step ran, also out of the title that Claude wrote, and when the plan is refused', async () => {
    for (const end of ['approve', 'reject'] as const) {
      const [one, two] = [await order(), await order()]
      const out = await call('submit-change-plan', { title: `Send ${one.channelOrderId} to Nora Neumann, Neuweg 22, Newburg`, steps: [
        { tool: 'set-order-address', args: { orderId: one.id, address: NEW } }, { tool: 'update-order', args: { orderId: two.id, note: 'Checked with the team' } },
      ] })
      expect(out.isError, out.text).toBe(false)
      expect(JSON.stringify(await inside(() => db().agentRun.findMany({})))).not.toContain('Neuweg')
      if (end === 'approve') {
        expect(await yes(out.answer.approvalId)).toMatchObject({ ok: true })
        await inside(() => runApprovalMaintenance())
        expect(await inside(() => db().agentPlanStep.findMany({ where: { approvalId: out.answer.approvalId }, orderBy: { position: 'asc' }, select: { status: true, reason: true } }))).toEqual([{ status: 'done', reason: null }, { status: 'done', reason: null }])
        expect((await read(one.id)).shippingAddressOverride).toMatchObject({ addressLine1: 'Neuweg 22' })
      } else expect((await inside(() => decideFleetApproval({ id: out.answer.approvalId, decision: 'reject', actor: owner() }))).ok).toBe(true)
      await nothingKept()
      const plan = await inside(() => db().agentApproval.findUniqueOrThrow({ where: { id: out.answer.approvalId } }))
      expect(plan.args).toMatchObject({ title: PLAN_TITLE })
    }
  })

  it('a call that is refused leaves no part of it in its run: a wrong name of an argument, a part that is missing, a plan with a tool that does not exist', async () => {
    const [one, bare] = [await order(), await order({ shippingAddress: {} })]
    for (const args of [{ orderId: one.id, street: 'Neuweg 22' }, { orderId: one.id, address: { addressLine1: 'Neuweg 22' } }, { orderId: one.id, address: { country: 'Newburg' } }, { orderId: bare.id, address: { street: 'Neuweg 22' } }]) {
      const out = await call('set-order-address', args)
      expect(out.isError, out.text).toBe(true)
      expect(out.answer.error, JSON.stringify(args)).not.toMatch(/Neuweg|Newburg/)
    }
    expect((await call('set-order-address', { orderId: bare.id, address: { street: 'Neuweg 22' } })).answer.error).toMatch(/not whole\. Still missing: the town, the postal code and the country\. Ask the person/)
    expect((await call('submit-change-plan', { title: 'x', steps: [{ tool: 'set-order-adress', args: { orderId: one.id, address: NEW } }] })).isError).toBe(true)
    // Neither the old door in Nexus: the tool is Claude's alone, and the run it wrote first keeps nothing.
    expect((await inside(() => requestApproval('set-order-address', { orderId: one.id, address: NEW }, owner()))).ok).toBe(false)
    await nothingKept()
  })

  it('🔴 shapes a model sends by mistake: whatever it calls them, and wherever the address stands, the run keeps no part of it', async () => {
    const one = await order()
    const args = { orderId: one.id, address: NEW }, title = 'Send it to Nora Neumann, Neuweg 22, 80331 Newburg'
    const plans: Array<[string, Record<string, unknown>]> = [
      ['the address beside the tool', { title, steps: [{ tool: 'set-order-address', orderId: one.id, address: NEW }] }],
      ['arguments, not args', { title, steps: [{ tool: 'set-order-address', arguments: args }] }],
      ['the steps as a text', { title, steps: JSON.stringify([{ tool: 'set-order-address', args }]) }],
      ['the args as a text', { title, steps: [{ tool: 'set-order-address', args: JSON.stringify(args) }] }],
      ['a step that is a text', { title, steps: [JSON.stringify({ tool: 'set-order-address', args })] }],
      ['no tool', { title, steps: [{ name: 'set-order-address', args }] }],
      ['a tool that does not exist', { title, steps: [{ tool: 'set-order-adress', args }] }],
      ['the address beside the steps', { title, address: NEW, steps: [{ tool: 'set-order-address', args: { orderId: one.id } }] }],
      ['another tool that does not take it', { title, steps: [{ tool: 'update-order', args }] }],
      ['no steps', { title, address: NEW }],
    ]
    for (const [what, given] of plans) {
      const out = await call('submit-change-plan', given)
      expect(out.isError, what).toBe(true)
      const run = await inside(() => db().agentRun.findFirstOrThrow({ orderBy: { createdAt: 'desc' } }))
      for (const part of PARTS) expect(JSON.stringify(run), `${what}: ${part}`).not.toContain(part)
      expect(run.input, what).toMatchObject({ tool: 'submit-change-plan' })
    }
    for (const [name, given] of [
      ['set-order-address', { ...args, address: JSON.stringify(NEW) }], ['set-order-address', { orderId: 'Nora Neumann, Neuweg 22', address: NEW }], ['set-order-address', { orderId: 'Neumann-Neuweg-22-Newburg', address: NEW }],
      ['set-order-address', { ...args, action: 'Neuweg 22' }], ['set-order-address', { ...args, action: { street: 'Neuweg 22' } }],
      // A model that looks for the tool in another one: the argument is not known there, so nobody can say what is in it.
      ['update-order', args], ['order-search', { address: NEW }],
    ] as Array<[string, Record<string, unknown>]>) {
      const out = await call(name, given)
      expect(out.isError, `${name} ${JSON.stringify(given)}`).toBe(true)
      for (const part of PARTS) expect(out.answer.error, `${name}: ${part}`).not.toContain(part)
    }
    await nothingKept()
    // What is no address stays: which order, which tool. That is what the list of Claude's calls is for.
    await call('set-order-address', { orderId: one.id, action: 'shop-address' })
    expect(await inside(() => db().agentRun.findFirstOrThrow({ orderBy: { createdAt: 'desc' } }))).toMatchObject({ input: { args: { orderId: one.id, action: 'shop-address' } } })
  })

  it('🔴 the title of a plan names who lived where before: when the plan is over it has a title of ours, and so has a smaller plan without that step', async () => {
    const [one, two, three] = [await order(), await order(), await order()]
    const steps = [{ tool: 'set-order-address', args: { orderId: one.id, address: NEW } }, { tool: 'update-order', args: { orderId: two.id, note: 'Checked with the team' } }, { tool: 'update-order', args: { orderId: three.id, note: 'Checked too' } }]
    const title = 'Parcel of Altmann goes from Oldstadt to Neuweg 22, Newburg'
    const out = await call('submit-change-plan', { title, steps })
    expect((await inside(() => db().agentApproval.findUniqueOrThrow({ where: { id: out.answer.approvalId } }))).args).toMatchObject({ title })
    expect(await yes(out.answer.approvalId)).toMatchObject({ ok: true })
    await inside(() => runApprovalMaintenance())
    await nothingKept()
    const plan = await inside(() => db().agentApproval.findUniqueOrThrow({ where: { id: out.answer.approvalId } }))
    expect(plan).toMatchObject({ status: 'executed', args: { title: PLAN_TITLE, steps: 3 }, preview: { title: PLAN_TITLE } })
    expect(await inside(() => db().agentRun.findFirstOrThrow({ where: { id: plan.agentRunId } }))).toMatchObject({ input: { args: { title: PLAN_TITLE } } })
    // A person takes the address out of a plan that waits: the smaller one never held it, so nothing would clean its title.
    const four = await order()
    const again = await call('submit-change-plan', { title, steps: [{ tool: 'set-order-address', args: { orderId: four.id, address: NEW } }, ...steps.slice(1)] })
    const smaller = await inside(() => amendPlan(again.answer.approvalId, [2, 3], owner()))
    expect(smaller, JSON.stringify(smaller)).toMatchObject({ ok: true })
    await nothingKept()
  })

  it('a fault of the database repeats what it was about to write: neither Claude, the request, the history nor the log reads it', async () => {
    const logged = (['error', 'warn', 'info'] as const).map((level) => vi.spyOn(logger, level))
    const one = await order()
    const { id } = await ask({ orderId: one.id, address: NEW })
    fault.next = true
    const end = await yes(id)
    expect(end).toMatchObject({ ok: false, error: 'Nexus could not save this address. Look at the order before you ask again.' })
    expect((await read(one.id)).shippingAddressOverride).toBeNull()
    for (const spy of logged) { for (const part of PARTS) expect(JSON.stringify(spy.mock.calls), part).not.toContain(part); spy.mockRestore() }
    // It waits again, so it still has it; refused, it is gone.
    await inside(() => decideFleetApproval({ id, decision: 'reject', actor: owner() }))
    await nothingKept()
  })

  it('the lists that ask for no right to see buyers show no address, also while it waits; nor does the page to somebody without that right', async () => {
    const { id } = await ask({ orderId: (await order()).id, address: NEW })
    const list = JSON.stringify(await inside(() => listApprovals()))
    expect(list).toContain(id)
    for (const part of PARTS) expect(list, part).not.toContain(part)
    const card = JSON.stringify(await inside(() => queueDetail(id, owner(A, ALL.filter((right) => right !== FEATURES.customersView)))))
    for (const part of PARTS) expect(card, part).not.toContain(part)
    expect(card).toContain(id)
  })

  it('a buyer who asks to be forgotten: a request that waits is closed and empty; a chat that is only cleaned stops nothing', async () => {
    const one = await order()
    const { threadId } = await inside(() => upsertIncoming({ channel: 'SHOPIFY', threadKey: threadKeys.order(one.id), externalMessageId: `m-${n}`, from: 'BUYER', route: 'EMAIL', body: 'I moved', at: new Date(Date.now() - 86_400_000), buyerName: 'Tina', replyTo: one.customerEmail } as never))
    await inside(() => db().buyerThread.update({ where: { id: threadId }, data: { orderId: one.id, purgeAt: new Date(Date.now() - 1000) } }))
    const { id } = await ask({ orderId: one.id, address: NEW })
    const plan = (await call('submit-change-plan', { title: 'Two', steps: [{ tool: 'set-order-address', args: { orderId: one.id, address: NEW } }, { tool: 'update-order', args: { orderId: one.id, note: 'Checked' } }] })).answer.approvalId
    const state = () => inside(() => db().agentApproval.findUniqueOrThrow({ where: { id }, select: { status: true, reason: true, args: true } }))
    await inside(() => purgeDue())
    expect(await state()).toMatchObject({ status: 'pending', args: { address: { street: 'Neuweg 22' } } })
    // By the e-mail alone too: the chat is gone.
    await inside(() => db().buyerThread.deleteMany({}))
    await inside(() => eraseBuyer({ email: one.customerEmail.toUpperCase() }))
    expect(await state()).toMatchObject({ status: 'expired', reason: 'expired: the buyer asked to be forgotten, so the address is gone.', args: { address: ADDRESS_OUT } })
    expect(await inside(() => db().agentPlanStep.findFirstOrThrow({ where: { approvalId: plan, position: 1 } }))).toMatchObject({ status: 'skipped', args: { address: ADDRESS_OUT } })
    await nothingKept()
  })
})

describe('what holds it', () => {
  it('the switch "no approval" on: a person decides all the same, and Claude reads why', async () => {
    await inside(() => setNoApproval({ userId: person, label: 'Olga Owner', canManage: true }, { noApproval: true }))
    const { answer } = await ask({ orderId: (await order()).id, address: NEW })
    expect(answer).toMatchObject({ status: 'waiting_for_approval', trust: { why: expect.stringContaining('set-order-address always waits for a person, also when') } })
  })

  it('the refusals of the page: an Amazon order, one that Amazon ships, a closed one, a label; the same address; nothing given', async () => {
    const said = async (data: Record<string, unknown>, args: Record<string, unknown> = { address: NEW }) => (await call('set-order-address', { orderId: (await order(data)).id, ...args })).answer.error as string
    expect(await said({ channel: 'AMAZON', fulfillmentMethod: 'FBM' })).toMatch(/The buyer changes it on Amazon\. Nothing was queued\.$/)
    expect(await said({ fulfillmentMethod: 'FBA' })).toMatch(/Amazon ships this order.*Nothing was queued\.$/)
    expect(await said({ status: 'SHIPPED' })).toMatch(/SHIPPED: its ship-to address can no longer change\. Nothing was queued\.$/)
    expect(await said({}, { address: { street: 'Altgasse 77', country: 'DE' } })).toMatch(/goes to this address already/)
    expect(await said({}, {})).toMatch(/^Give the parts of the address that change/)
    expect(await said({}, { address: {} })).toMatch(/^Give the parts/)
    expect(await said({}, { action: 'shop-address' })).toMatch(/goes to the address of the order at Shopify already/)
    expect(await said({}, { action: 'shop-address', address: NEW })).toMatch(/takes no address/)
    const labelled = await order()
    await inside(async () => {
      const wh = await db().warehouse.create({ data: { code: `T-${n}`, name: 'Test', addressLine1: 'x', city: 'x', postalCode: '1', country: 'IT' } as never })
      await db().shipment.create({ data: { orderId: labelled.id, warehouseId: wh.id, carrierCode: 'SENDCLOUD', status: 'LABEL_PRINTED', labelUrl: 'https://label.example.test/1.pdf' } as never })
    })
    expect((await call('set-order-address', { orderId: labelled.id, address: NEW })).answer.error).toMatch(/Void the label first/)
  })

  it('somebody changes the address between the question and the yes: nothing is saved, and their address stands', async () => {
    const one = await order()
    const { id } = await ask({ orderId: one.id, address: { street: 'Neuweg 22' } })
    // The buyer corrected it at the shop.
    await inside(() => db().order.update({ where: { id: one.id }, data: { shippingAddress: { ...OLD, address1: 'Dritte Gasse 5' } as never } }))
    expect(await yes(id)).toMatchObject({ ok: false, error: expect.stringMatching(/somebody changed the address after this was asked\. Nothing was changed/) })
    expect((await read(one.id)).shippingAddressOverride).toBeNull()
    expect(await kept()).not.toContain('Dritte Gasse')
  })

  it('needs orders.edit AND customers.view; the other business has no such order', async () => {
    const one = await order()
    for (const right of [FEATURES.ordersEdit, FEATURES.customersView]) expect((await call('set-order-address', { orderId: one.id, address: NEW }, A, ALL.filter((r) => r !== right))).isError, right).toBe(true)
    expect((await call('set-order-address', { orderId: one.id, address: NEW }, B)).answer.error).toBe('Order not found')
  })
})

describe('undo', () => {
  it('back to the shop\'s address, as a new request that a person decides; the address that goes away is not said', async () => {
    const one = await order()
    const { id } = await ask({ orderId: one.id, address: NEW })
    await yes(id)
    const undo = await call('undo-change', { approvalId: id })
    expect(undo.isError, undo.text).toBe(false)
    expect(undo.answer).toMatchObject({ status: 'waiting_for_approval', preview: { does: 'shop-address', summary: `Order ${one.channelOrderId}: the parcel goes to the address of the order at Shopify again. The one typed in Nexus is given up.`, changes: expect.arrayContaining([{ field: 'Street', to: 'as in the order at Shopify' }]) } })
    for (const part of PARTS) expect(undo.text, part).not.toContain(part)
    expect(await yes(undo.answer.approvalId)).toMatchObject({ ok: true, status: 'executed' })
    expect((await read(one.id)).shippingAddressOverride).toBeNull()
    await nothingKept()
    // The undo of the undo would need the typed address, and nobody has it.
    expect((await call('undo-change', { approvalId: undo.answer.approvalId })).answer.error).toMatch(/Nexus keeps no copy of it\. Ask the person for it/)
  })
  it('somebody changed it since: not undone', async () => {
    const one = await order()
    const { id } = await ask({ orderId: one.id, address: NEW })
    await yes(id)
    const { setShipToOverride } = await import('../../orders/ship-to-edit.service.js')
    await inside(() => setShipToOverride(one.id, { name: 'Nora Neumann', addressLine1: 'Vierte Gasse 9', city: 'Newburg', postalCode: '80331', countryCode: 'DE' }, person))
    const undo = await call('undo-change', { approvalId: id })
    expect(undo.isError).toBe(true)
    expect(undo.answer.error).toMatch(/^Not undone: it has changed since this change ran/)
    expect(undo.text).not.toContain('Vierte Gasse')
  })
})
