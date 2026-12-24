/**
 * An eBay line holds the price of all its pieces; every other channel holds the price of one. Papers must not multiply an
 * eBay line again, and a paper that is out keeps the sum it went out with. On real SQL; every name and amount is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 60_000 })
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { issuedWithOldSums, LINE_WORTH_SINCE, pieceWorth, pieceWorthById } from './line-worth.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const after = new Date(LINE_WORTH_SINCE.getTime() + 60_000)
const env = { NEXUS_ISSUER_NAME: 'Test S.r.l.', NEXUS_ISSUER_ADDRESS: 'Via Prova 1', NEXUS_ISSUER_POSTAL: '20100', NEXUS_ISSUER_CITY: 'Milano', NEXUS_ISSUER_PROVINCE: 'MI', NEXUS_ISSUER_COUNTRY: 'IT', NEXUS_ISSUER_VAT: '01234567890', NEXUS_ISSUER_CF: '01234567890', NEXUS_ISSUER_REGIME: 'RF01', NEXUS_ISSUER_EMAIL: 'test@example.test', NEXUS_ISSUER_PHONE: '000' }
const before = { ...process.env }

let n = 0
/** Two pieces: eBay says 40.00 for both, the others say 20.00 for one. The order is always 40.00. */
const order = (channel: string) => prisma.order.create({ data: {
  channel, channelOrderId: `WORTH-${++n}`, marketplace: 'IT', status: 'SHIPPED', currencyCode: 'EUR', totalPrice: 40, customerName: 'Test Company', customerEmail: 't@example.test',
  fiscalKind: 'B2B', partitaIva: '09876543210', codiceDestinatario: '0000000', shippingAddress: { line1: 'Via Test 2', city: 'Roma', postalCode: '00100', state: 'RM', countryCode: 'IT' }, purchaseDate: new Date(),
  items: { create: [{ sku: 'TEST-GLOVE-M', quantity: 2, price: channel === 'EBAY' ? 40 : 20 }] } } as never })
const issuedAt = (orderId: string, at: Date) => prisma.fiscalInvoice.update({ where: { orderId }, data: { issuedAt: at } as never })

beforeAll(() => { Object.assign(process.env, env); return scoped(async () => { await prisma.order.count() }) }, 120_000)
afterAll(async () => { process.env = before; await state.db?.close?.() }, 60_000)

describe('what one piece is worth', () => {
  it('eBay: the line divided by its pieces; every other channel: the price itself', () => {
    expect(pieceWorth({ channel: 'EBAY' }, { price: '40.00', quantity: 2 })).toBe(20)
    expect(pieceWorth({ channel: 'EBAY' }, { price: '10.00', quantity: 3 }) * 3).toBeCloseTo(10, 10)
    expect(pieceWorth({ channel: 'EBAY' }, { price: '40.00', quantity: 1 })).toBe(40)
    for (const channel of ['AMAZON', 'SHOPIFY', 'ETSY', 'MANUAL']) expect(pieceWorth({ channel }, { price: '20.00', quantity: 2 })).toBe(20)
  })
  it('a parcel with a part of the pieces: the piece is worked out from the order\'s line, not from the parcel\'s', () => {
    const worth = pieceWorthById({ channel: 'EBAY', items: [{ id: 'a', price: '40.00', quantity: 2 }] })
    expect(worth({ id: 'a' }) * 1).toBe(20)
  })
  it('a paper numbered before the repair keeps its sums', () => {
    expect(issuedWithOldSums(new Date(LINE_WORTH_SINCE.getTime() - 1))).toBe(true)
    expect(issuedWithOldSums(LINE_WORTH_SINCE)).toBe(false)
    expect(issuedWithOldSums(null)).toBe(false)
  })
})

describe('the invoice and the electronic invoice of two pieces for 40.00', () => {
  it.each(['EBAY', 'SHOPIFY'])('%s: both say 40.00, one piece is 20.00', async (channel) => scoped(async () => {
    const { invoiceHtml } = await import('../fiscal-pdf.service.js')
    const { generateFatturaPaXml } = await import('../fattura-pa.service.js')
    const { assignInvoiceNumber } = await import('../fiscal-invoice.service.js')
    const { id } = await order(channel)
    await assignInvoiceNumber(id)
    await issuedAt(id, after)
    const html = await invoiceHtml(id)
    expect(html).toContain('40,00')
    expect(html).not.toContain('80,00')
    const { xml } = await generateFatturaPaXml(id)
    expect(xml).toMatch(/<ImportoTotaleDocumento>40\.00</)
  }))
  it('eBay, issued before the repair: the paper still says what it said when it went out', async () => scoped(async () => {
    const { invoiceHtml } = await import('../fiscal-pdf.service.js')
    const { assignInvoiceNumber } = await import('../fiscal-invoice.service.js')
    const { id } = await order('EBAY')
    await assignInvoiceNumber(id)
    await issuedAt(id, new Date(LINE_WORTH_SINCE.getTime() - 86_400_000))
    expect(await invoiceHtml(id)).toContain('80,00')
  }))
})
