/**
 * Easy send PR 2 — the supplier's e-mail really carries the order PDF, and its words are true: "attached" only when it is.
 * The mail sender is replaced: no mail leaves this test. The PDF is the real one (`renderFactoryPoPdf`), from fake rows.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ sendEmail: vi.fn(), render: vi.fn(), warn: vi.fn(), poFind: vi.fn() }))

vi.mock('../db.js', () => ({ default: {
  purchaseOrder: { findUnique: m.poFind, update: vi.fn(async () => ({})) },
  brandSettings: { findFirst: async () => ({ companyName: 'Test Racing', addressLines: [], factoryEmailFrom: null, piva: null }), create: vi.fn() },
  productVariation: { findMany: async () => [] },
  product: { findMany: async () => [] },
} }))
vi.mock('./email/transport.js', () => ({ sendEmail: m.sendEmail }))
vi.mock('./factory-po-pdf.service.js', () => ({ renderFactoryPoPdf: m.render }))
vi.mock('../lib/workspace-public-links.js', () => ({ scopePublicToken: (t: string) => t }))
vi.mock('../utils/logger.js', () => ({ logger: { info: vi.fn(), warn: m.warn, error: vi.fn(), debug: vi.fn() } }))

const { renderFactoryPoPdf } = await vi.importActual<typeof import('./factory-po-pdf.service.js')>('./factory-po-pdf.service.js')
const { sendPoToSupplier } = await import('./po-supplier-email.service.js')

const PO = {
  id: 'po-1', poNumber: 'PO-2664', status: 'SUBMITTED', totalCents: 44000, currencyCode: 'EUR', notes: null,
  expectedDeliveryDate: new Date('2027-01-20T00:00:00Z'), createdAt: new Date('2026-12-22T00:00:00Z'), warehouse: null,
  supplier: { id: 's1', name: 'Tessuti Test', contactName: 'Marta', email: 'marta@supplier.test', phone: null, country: 'IT' },
  items: [{ id: 'l1', sku: 'GALE-M', productId: null, quantityOrdered: 22, unitCostCents: 2000 }],
}
const sent = () => m.sendEmail.mock.calls[0][0] as { to: string; html: string; text: string; attachments?: Array<{ filename: string; content: Buffer; contentType?: string }> }

beforeEach(() => {
  vi.clearAllMocks()
  m.poFind.mockResolvedValue(PO)
  m.render.mockImplementation(renderFactoryPoPdf)
  m.sendEmail.mockResolvedValue({ ok: true, provider: 'mock', dryRun: true })
})

describe('the PDF is made', () => {
  it('the mail carries exactly one file, the order PDF, and says so', async () => {
    const result = await sendPoToSupplier('po-1')
    expect(result.ok).toBe(true)
    expect(sent().to).toBe('marta@supplier.test')
    expect(sent().attachments).toHaveLength(1)
    const [file] = sent().attachments!
    expect(file).toMatchObject({ filename: 'factory-po-PO-2664.pdf', contentType: 'application/pdf' })
    expect(file.content.subarray(0, 5).toString()).toBe('%PDF-')
    expect(sent().html).toContain('attached')
    expect(sent().text).toContain('attached')
  })

  it('the PDF is in Italian for an Italian supplier; a Chinese supplier gets English, which the PDF font can write', async () => {
    await sendPoToSupplier('po-1')
    expect(m.render.mock.calls[0][0].locale).toBe('it')
    m.poFind.mockResolvedValue({ ...PO, supplier: { ...PO.supplier, country: 'CN' } })
    await sendPoToSupplier('po-1')
    expect(m.render.mock.calls[1][0].locale).toBe('en')
  })

  it('an order without a supplier e-mail makes no PDF and sends nothing', async () => {
    m.poFind.mockResolvedValue({ ...PO, supplier: { ...PO.supplier, email: null } })
    await sendPoToSupplier('po-1')
    expect(m.render).not.toHaveBeenCalled()
    expect(m.sendEmail).not.toHaveBeenCalled()
  })
})

describe('the PDF cannot go with the mail: the mail still goes, with true words', () => {
  const goesWithoutPdf = async () => {
    const result = await sendPoToSupplier('po-1')
    expect(result.ok).toBe(true)
    expect(m.sendEmail).toHaveBeenCalledTimes(1)
    expect(sent().attachments ?? []).toHaveLength(0)
    for (const words of [sent().html, sent().text]) {
      expect(words).not.toMatch(/attach/i)
      expect(words).toContain('PO-2664')
      expect(words).toContain('/po/ack/')
      expect(words).toContain('Its lines are on the confirmation page')
    }
    expect(m.warn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ poNumber: 'PO-2664' }))
  }

  it('making it fails', async () => {
    m.render.mockRejectedValue(new Error('bad font'))
    await goesWithoutPdf()
  })

  it('it is too big for a mailbox (the photos): a refused mail would reach nobody', async () => {
    m.render.mockResolvedValue(Buffer.alloc(19 * 1024 * 1024))
    await goesWithoutPdf()
  })

  it('it takes too long: the press does not wait for ever', async () => {
    vi.useFakeTimers()
    try {
      m.render.mockReturnValue(new Promise(() => {}))
      await Promise.all([goesWithoutPdf(), vi.advanceTimersByTimeAsync(60_000)])
    } finally { vi.useRealTimers() }
  })
})
