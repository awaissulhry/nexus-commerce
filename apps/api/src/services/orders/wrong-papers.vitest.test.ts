/** The list of invoices with a wrong sum (24 December 2026). The database is mocked: made-up orders, no real names. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FIELDS } from '@nexus/shared/permissions'
import Fastify from 'fastify'

const h = vi.hoisted(() => ({ invoices: [] as unknown[], orders: [] as unknown[] }))
vi.mock('../../db.js', () => ({ default: { fiscalInvoice: { findMany: vi.fn(async () => h.invoices) }, order: { findMany: vi.fn(async () => h.orders) } } }))
import insightsRoutes from '../../routes/insights.routes.js'
import { wrongPapers, wrongPapersCsv } from './wrong-papers.js'

type Line = [quantity: number, price: string, vat?: string]
let n = 0
const order = (channel: string, totalPrice: string, lines: Line[], more: object = {}) => ({
  id: `o${++n}`, channel, channelOrderId: `TEST-${n}`, totalPrice, currencyCode: 'EUR', purchaseDate: new Date('2026-12-01T10:00:00Z'), createdAt: new Date('2026-12-01T10:00:00Z'),
  items: lines.map(([quantity, price, itVatRatePct = null as never]) => ({ quantity, price, itVatRatePct })), ...more,
})
const invoice = (number: string, of: ReturnType<typeof order>, issuedAt = '2026-12-02T10:00:00Z') => ({ invoiceNumber: number, issuedAt: new Date(issuedAt), order: of })
beforeEach(() => { h.invoices = []; h.orders = [] })
const say = async () => (await wrongPapers()).invoices.map((i) => [i.number, i.onPaper, i.right, i.difference, i.why])

describe('invoices with a wrong sum', () => {
  it('eBay with 2 and 3 pieces and with two lines; one piece and Amazon are right', async () => {
    h.invoices = [
      invoice('1', order('EBAY', '100.00', [[2, '100.00']])), invoice('2', order('EBAY', '180.00', [[3, '150.00'], [1, '30.00']])),
      invoice('3', order('EBAY', '50.00', [[1, '50.00']])), invoice('4', order('AMAZON', '100.00', [[2, '50.00']])),
    ]
    const twice = 'a line with 2 or more pieces was counted more than once'
    expect(await say()).toEqual([['1', 20000, 10000, 10000, twice], ['2', 48000, 18000, 30000, twice]])
    expect((await wrongPapers()).invoices[0]).toMatchObject({ vatOnPaper: 3607, vatRight: 1803, saleDay: '2026-12-01' })
  })
  it('every channel: shipping that is missing (too little), a discount (too much), no total, another money', async () => {
    h.invoices = [
      invoice('1', order('EBAY', '108.90', [[2, '100.00']])), invoice('2', order('SHOPIFY', '90.00', [[2, '50.00']])), invoice('3', order('AMAZON', '105.00', [[2, '50.00']])),
      invoice('4', order('EBAY', '0.00', [[2, '80.00']])), invoice('5', order('EBAY', '50.00', [[1, '50.00']], { currencyCode: 'GBP' })),
    ]
    expect(await say()).toEqual([
      ['1', 20000, 10890, 9110, 'a line with 2 or more pieces was counted more than once; shipping or another amount is missing on it'],
      ['2', 10000, 9000, 1000, 'the discount was not taken off'],
      ['3', 10000, 10500, -500, 'shipping or another amount is missing on it'],
      ['4', 16000, null, null, 'a line with 2 or more pieces was counted more than once; the channel sent no total: look at the order there'],
      ['5', 5000, 5000, null, 'the buyer paid in GBP, the paper says EUR'],
    ])
  })
  it('an invoice numbered after the repair is worked out as it is printed since then', async () => {
    h.invoices = [invoice('1', order('EBAY', '100.00', [[2, '100.00']]), '2026-12-24T12:00:00Z'), invoice('2', order('EBAY', '105.00', [[2, '100.00']]), '2026-12-24T12:00:00Z')]
    expect(await say()).toEqual([['2', 10000, 10500, -500, 'shipping or another amount is missing on it']])
  })
  it('two VAT rates: each line keeps its own', async () => {
    h.invoices = [invoice('1', order('EBAY', '232.00', [[2, '122.00', '22'], [1, '110.00', '10']]))]
    expect((await wrongPapers()).invoices[0]).toMatchObject({ onPaper: 35400, right: 23200, vatOnPaper: 5400, vatRight: 3200 })
  })
})

describe('takings typed by hand', () => {
  it('per day of the sale, Italian time: at most how much too high; never below zero', async () => {
    const late = { purchaseDate: new Date('2026-12-02T23:30:00Z') }
    h.invoices = [invoice('1', order('EBAY', '100.00', [[2, '100.00']])), invoice('2', order('EBAY', '58.00', [[1, '50.00']])), invoice('3', order('SHOPIFY', '90.00', [[2, '50.00']]))]
    h.orders = [order('EBAY', '45.00', [[2, '40.00']]), order('EBAY', '30.00', [[3, '30.00']], late), order('EBAY', '20.00', [[1, '20.00']])]
    const list = await wrongPapers()
    expect(list.orders.map((o) => [o.shown, o.paid, o.difference])).toEqual([[8000, 4500, 3500], [9000, 3000, 6000]])
    expect(list.days).toEqual([{ day: '2026-12-01', invoices: 1, orders: 1, tooHigh: 13500 }, { day: '2026-12-03', invoices: 0, orders: 1, tooHigh: 6000 }])
  })
  it('the file holds the papers, the orders and the days, and runs no formula', async () => {
    h.invoices = [invoice('00001/2026', order('EBAY', '100.00', [[2, '100.00']], { channelOrderId: '=1+1' }))]
    const [head, first, last] = wrongPapersCsv(await wrongPapers()).trim().split('\r\n')
    expect(head).toContain('Sum on the paper,Right sum')
    expect(first).toContain("Invoice,00001/2026,2026-12-02,2026-12-01,'=1+1,EBAY,EUR,200.00,100.00,100.00,36.07,18.03")
    expect(last).toContain('Nexus does not know what was typed')
  })
})

describe('the address', () => {
  const ask = async (permissions: string[], path = '/api/insights/fiscal/wrong-papers') => {
    const app = Fastify()
    app.addHook('onRequest', async (request) => { request.__rbacResolved = { isOwner: false, permissions: new Set(permissions) } as never })
    await app.register(insightsRoutes, { prefix: '/api' })
    const answer = await app.inject({ method: 'GET', url: path })
    await app.close()
    return answer
  }
  beforeEach(() => { vi.stubEnv('NEXUS_RBAC_MODE', 'enforce'); h.invoices = [invoice('00001/2026', order('EBAY', '100.00', [[2, '100.00']]))] })
  afterEach(() => vi.unstubAllEnvs())
  it('is only for a person who may see money', async () => {
    expect((await ask(['insights.view'])).statusCode).toBe(403)
    expect((await ask([FIELDS.financialsView])).json()).toMatchObject({ invoices: [{ number: '00001/2026', difference: 10000 }], orders: [], days: [{ tooHigh: 10000 }] })
  })
  it('gives the file', async () => {
    const file = await ask([FIELDS.financialsView], '/api/insights/fiscal/wrong-papers?format=csv')
    expect(file.headers['content-disposition']).toContain('papers-with-a-wrong-sum.csv')
    expect(file.body).toContain('Invoice,00001/2026')
  })
})
