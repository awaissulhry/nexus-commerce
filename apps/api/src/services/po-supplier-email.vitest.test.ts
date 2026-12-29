/**
 * The supplier's e-mail really carries the order PDF, and its words are true: "attached" only when it is.
 * The PDF is the real one (`renderFactoryPoPdf`), from invented rows in a real database (PGlite). The mail sender is replaced:
 * no mail leaves this test. What else the mail does stands in buying/send-order.vitest.test.ts.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
const m = vi.hoisted(() => ({ sendEmail: vi.fn(), render: vi.fn() }))
vi.mock('./email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: m.sendEmail, defaultFrom: () => 'Test <test@example.test>' }))
vi.mock('./factory-po-pdf.service.js', async (original) => ({ ...(await original<object>()), renderFactoryPoPdf: m.render }))

const { renderFactoryPoPdf } = await vi.importActual<typeof import('./factory-po-pdf.service.js')>('./factory-po-pdf.service.js')
const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
interface Mail { to: string; html: string; text: string; attachments?: Array<{ filename: string; content: Buffer; contentType?: string }> }
const mails = () => m.sendEmail.mock.calls.map(([mail]) => mail as Mail)
let sendPoToSupplier: typeof import('./po-supplier-email.service.js')['sendPoToSupplier']
let n = 0
const send = (who: Record<string, unknown> = {}) => inside(async () => {
  n++
  const supplier = await database.client.supplier.create({ data: { name: `Tessuti Test ${n}`, contactName: 'Marta', email: 'marta@supplier.test', country: 'IT', ...who } as never })
  const po = await database.client.purchaseOrder.create({ data: { poNumber: `PO-T-${n}`, supplierId: supplier.id, status: 'APPROVED', totalCents: 44_000, currencyCode: 'EUR', expectedDeliveryDate: new Date('2027-01-20'), items: { create: [{ sku: 'TEST-M', quantityOrdered: 22, unitCostCents: 2000 }] } } as never })
  return sendPoToSupplier(po.id)
})

beforeAll(async () => {
  vi.stubEnv('NEXUS_ENABLE_SUPPLIER_ORDER_MAIL', '1'); vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', 'true'); vi.stubEnv('RESEND_API_KEY', 're_test_key_0000')
  database = await formulaDatabase()
  await inside(() => database.client.brandSettings.create({ data: { companyName: 'Test Racing', contactEmail: 'office@racing.test' } as never }))
  ;({ sendPoToSupplier } = await import('./po-supplier-email.service.js'))
}, 180_000)
afterAll(async () => { await database?.close(); vi.unstubAllEnvs() }, 60_000)
beforeEach(() => {
  vi.clearAllMocks()
  m.render.mockImplementation(renderFactoryPoPdf)
  m.sendEmail.mockResolvedValue({ ok: true, provider: 'resend', dryRun: false, messageId: 'm-1' })
})
afterEach(() => { vi.useRealTimers() })

describe('the PDF is made', () => {
  it('the mail carries exactly one file, the order PDF, and says so', async () => {
    expect(await send({ country: 'PT' })).toMatchObject({ ok: true, emailDelivery: { sent: true } })
    const [mail] = mails()
    expect(mail.to).toBe('marta@supplier.test')
    expect(mail.attachments).toHaveLength(1)
    expect(mail.attachments![0]).toMatchObject({ filename: `factory-po-PO-T-${n}.pdf`, contentType: 'application/pdf' })
    expect(mail.attachments![0].content.subarray(0, 5).toString()).toBe('%PDF-')
    expect(mail.html).toContain('attached'); expect(mail.text).toContain('attached')
  }, 60_000)
  it('the PDF is in Italian for an Italian supplier; a Chinese supplier gets English, which the PDF font can write', async () => {
    await send(); await send({ country: 'CN' })
    expect(m.render.mock.calls.map(([doc]) => (doc as { locale: string }).locale)).toEqual(['it', 'en'])
  }, 60_000)
  it('an order without a supplier e-mail makes no PDF and sends nothing', async () => {
    expect((await send({ email: null })).emailDelivery).toMatchObject({ sent: false, error: expect.stringMatching(/no e-mail address/i) })
    expect(m.render).not.toHaveBeenCalled(); expect(m.sendEmail).not.toHaveBeenCalled()
  })
})

describe('the PDF cannot go with the mail: the mail still goes, with true words', () => {
  const withoutFile = async () => {
    expect((await send({ country: 'PT' })).emailDelivery.sent).toBe(true)
    const [mail] = mails()
    expect(mail.attachments ?? []).toHaveLength(0)
    expect(mail.text).not.toContain('attached'); expect(mail.html).not.toContain('attached')
    expect(mail.text).toContain('/po/ack/')
  }
  it('making it fails', async () => { m.render.mockRejectedValue(new Error('no font')); await withoutFile() })
  it('it is too big for a mailbox (the photos): a refused mail would reach nobody', async () => { m.render.mockResolvedValue(Buffer.alloc(19 * 1024 * 1024)); await withoutFile() })
  it('it takes too long: the press does not wait for ever', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true, advanceTimeDelta: 2000 })
    m.render.mockImplementation(() => new Promise(() => {}))
    await withoutFile()
  }, 40_000)
})
