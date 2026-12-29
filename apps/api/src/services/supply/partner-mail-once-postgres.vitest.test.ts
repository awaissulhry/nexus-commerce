/**
 * A mail to a supplier leaves once, on a REAL multi-connection PostgreSQL: the button pressed by several at once, in two tabs, or once
 * more after the mail service gave no answer; and "Approve and send" of a window that shows other numbers than the order has by now.
 * No mail leaves: the mail service is a stand-in that knows its keys. Needs NEXUS_TEST_CONCURRENT_PG_URL
 * (scripts/run-real-postgres-tests.mjs); SKIPS without it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string] }) }))
/** `keys`: the real service sends one mail for one key. `line`: LOST = the mail went out, and the answer never came. */
const post = vi.hoisted(() => ({ keys: new Set<string>(), out: 0, line: 'OK' as 'OK' | 'LOST' | 'NO' | 'OFF' }))
vi.mock('../email/transport.js', async (original) => ({ ...(await original<object>()), defaultFrom: () => 'Test <test@example.test>', sendEmail: vi.fn(async (m: { idempotencyKey?: string }) => {
  await new Promise((r) => setTimeout(r, 60))
  if (post.line === 'OFF') return { ok: true, provider: 'mock', dryRun: true }
  if (post.line === 'NO') return { ok: false, provider: 'resend', dryRun: false, error: 'HTTP 422' }
  if (!m.idempotencyKey || !post.keys.has(m.idempotencyKey)) post.out++
  if (m.idempotencyKey) post.keys.add(m.idempotencyKey)
  return post.line === 'LOST' ? { ok: false, provider: 'resend', dryRun: false, error: 'socket hang up', noAnswer: true } : { ok: true, provider: 'resend', dryRun: false, messageId: 'm' }
}) }))
vi.mock('./factory-po-document.service.js', () => ({ buildFactoryPoPdf: vi.fn(async () => ({ buffer: Buffer.from('%PDF-test'), filename: 'order.pdf' })) }))

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
const many = <T>(n: number, work: () => Promise<T>) => Promise.all(Array.from({ length: n }, () => inside(work)))

describe.skipIf(!concurrentDatabaseUrl())(`One mail to a supplier (needs ${CONCURRENT_PG_ENV})`, () => {
  vi.setConfig({ testTimeout: 60_000 })
  let supplierId = ''
  const db = () => database.client as any
  beforeAll(async () => {
    vi.stubEnv('NEXUS_ENABLE_SUPPLIER_ORDER_MAIL', '1'); vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', 'true'); vi.stubEnv('RESEND_API_KEY', 're_test_key_0000')
    database = await concurrentDatabase({ maxConnections: 16 })
    await inside(() => db().brandSettings.create({ data: { contactEmail: 'office@racing.test' } }))
    supplierId = (await inside(() => db().supplier.create({ data: { name: 'Once factory', email: 'once@factory.test' } })) as { id: string }).id
  }, 180_000)
  beforeEach(() => { post.keys.clear(); post.out = 0; post.line = 'OK' })
  afterAll(async () => { vi.unstubAllEnvs(); await database?.close() }, 60_000)

  const mail = async (text: string, over: Record<string, unknown> = {}) => { const { sendSupplierEmail } = await import('./supplier-email.service.js'); return sendSupplierEmail({ supplierId, to: 'once@factory.test', subject: 'Samples', text, byUserId: null, ...over }) }
  const written = (body: string) => inside(() => db().supplierComm.findMany({ where: { supplierId, body }, orderBy: { createdAt: 'asc' } })) as Promise<any[]>
  const age = (body: string, minutes: number) => inside(() => db().$executeRaw`UPDATE "SupplierComm" SET "createdAt" = "createdAt" - make_interval(mins => ${minutes}::int) WHERE body = ${body}`)

  it('🔴 "Send" pressed by six at once: one mail, one line in the messages, and all hear that it went', async () => {
    const got = await many(6, () => mail('Please send three samples.'))
    expect(post.out).toBe(1)
    expect(got.every((g) => g.delivery.ok)).toBe(true)
    expect(await written('Please send three samples.')).toEqual([expect.objectContaining({ mailState: 'SENT', emailOk: true })])
  })
  it('🔴 the page got no answer, and the person presses once more', async () => {
    await inside(() => mail('Is the carton closed?'))
    expect((await inside(() => mail('Is the carton closed?'))).delivery.ok).toBe(true)
    expect(post.out).toBe(1)
    expect(await written('Is the carton closed?')).toHaveLength(1)
  })
  it('🔴 the mail service gave no answer: the same mail goes with the same key, so the supplier reads it once', async () => {
    post.line = 'LOST'
    expect((await inside(() => mail('When do you ship?'))).delivery.ok).toBe(false)
    expect((await written('When do you ship?'))[0]).toMatchObject({ mailState: 'FAILED', mailError: 'NO_ANSWER' })
    post.line = 'OK'
    expect((await inside(() => mail('When do you ship?'))).delivery.ok).toBe(true)
    expect(post.out).toBe(1)
    expect(await written('When do you ship?')).toEqual([expect.objectContaining({ mailState: 'SENT', mailError: null })])
  })
  it('other words, another address, another order, or the same words an hour later are another mail', async () => {
    for (const over of [{}, { to: 'other@factory.test' }, { subject: 'Boxes' }]) await inside(() => mail('Hello', over))
    await inside(() => mail('Hello, once more'))
    expect(post.out).toBe(4)
    await age('Hello', 60)
    await inside(() => mail('Hello'))
    expect(post.out).toBe(5)
  })
  it('a clear no, or sending that is off, holds nothing back', async () => {
    post.line = 'NO'
    expect((await inside(() => mail('Hello?'))).delivery.ok).toBe(false)
    post.line = 'OFF'
    expect((await inside(() => mail('Hello?'))).delivery).toMatchObject({ dryRun: true })
    post.line = 'OK'
    await inside(() => mail('Hello?'))
    expect(post.out).toBe(1)
    expect((await written('Hello?')).map((c) => c.mailState)).toEqual(['FAILED', 'OFF', 'SENT'])
  })

  describe('"Approve and send" from a window that is hours old', () => {
    const draft = async (quantity = 5) => { const { makeOrder } = await import('../buying/make-order.js'); return (await inside(() => makeOrder({ source: 'HAND', supplierId, lines: [{ sku: 'TEST-OLD', quantity, unitCostCents: 100 }] }))).order.id }
    const row = (id: string) => inside(() => db().purchaseOrder.findUniqueOrThrow({ where: { id } })) as Promise<any>
    const press = async (id: string, seen?: Record<string, number>) => { const { sendMany } = await import('../buying/send-order.js'); return (await inside(() => sendMany([id], { actor: null, mayApprove: true, seen })))[0] }

    it('🔴 somebody made it 900 pieces since: nothing goes to the supplier, and the words say why', async () => {
      const id = await draft()
      const { version, poNumber } = await row(id)
      const { editLines } = await import('../buying/edit-draft.js')
      await inside(() => editLines(id, { version, items: [{ sku: 'TEST-OLD', productId: null, supplierSku: null, quantityOrdered: 900, unitCostCents: 100, note: null }] } as never))
      expect(await press(id, { [id]: version })).toMatchObject({ outcome: 'REFUSED', code: 'VERSION', pieces: 900, words: expect.stringContaining(`Somebody changed ${poNumber}`) })
      expect(post.out).toBe(0)
      expect((await row(id)).status).toBe('DRAFT')
      // Looked at again: it goes.
      expect(await press(id, { [id]: (await row(id)).version })).toMatchObject({ outcome: 'SENT' })
    })
    it('the numbers the window shows are the numbers of the order: it goes, and a second press sends no second mail', async () => {
      const id = await draft()
      const seen = { [id]: (await row(id)).version as number }
      const got = await many(4, () => press(id, seen))
      expect(post.out).toBe(1)
      expect(got.filter((g) => g.outcome === 'SENT').length).toBeGreaterThan(0)
      expect((await press(id, seen)).code).not.toBe('VERSION')
    })
  })
})
