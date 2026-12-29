/**
 * 2026-12-25 — our printed papers as the BROWSER gets them: the page together with the header of the server.
 *
 * The header said "nothing may run and nothing may be styled" for every page. The papers were measured without it, so nobody saw that
 * the browser threw their look away: an invoice of bare words, two packing slips on one sheet, a dead "Print now". Here every paper is
 * asked from its real route. Its style may stand, and of scripts only our own print lines, by a fingerprint of their very words.
 * What a buyer writes stays words. Real PostgreSQL (PGlite); all invented.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 180_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, key) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), key) }) }
})
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })), redis: { connection: null }, resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue, readinessQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }),
  }
})
import { apiContentSecurityPolicy, sendPaper } from '../lib/api-content-security-policy.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { assignInvoiceNumber } from '../services/fiscal-invoice.service.js'
import { ordersRoutes } from './orders.routes.js'
import fulfillmentRoutes from './fulfillment.routes.js'

const db = () => database.client as any
const inside = <T,>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
/** What a bad buyer could write. */
const BAD = '<script>alert(1)</script><style>*{display:none}</style><img src=x onerror=alert(1)>'
const CLOSED = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
let app: FastifyInstance

async function order(id: string, country: string, bad = '') {
  await inside(() => db().order.create({ data: {
    id, channel: 'SHOPIFY', marketplace: 'IT', channelOrderId: `TEST-${id}${bad}`, status: 'PROCESSING', totalPrice: '122.00', currencyCode: 'EUR', customerName: `Prova Uno${bad}`, customerEmail: 'prova@example.test',
    fiscalKind: 'B2B', partitaIva: 'IT01234567890', codiceDestinatario: '0000000', purchaseDate: new Date('2026-12-10T10:00:00Z'),
    shippingAddress: { name: `Prova Uno${bad}`, company: `Officina${bad}`, address1: `Via Prova 1${bad}`, address2: bad, city: `Testville${bad}`, zip: '10000', country_code: country, countryCode: country },
    items: { create: [{ sku: `SKU-1${bad}`, quantity: 1, price: '122.00', externalLineItemId: `${id}-1` }] }, notes: { create: [{ body: `Note${bad}` }] },
    shipments: { create: [{ id: `parcel-${id}`, warehouseId: 'wh', status: 'DRAFT', carrierCode: 'MANUAL', weightGrams: 900, notes: bad || null }] },
  } }))
}
const PAPERS: Array<[name: string, address: string, words: string]> = [
  ['the invoice', '/api/orders/made/invoice.html', 'SKU-1'],
  ['its draft', '/api/orders/one/invoice.html', 'SKU-1'],
  ['the packing slip of an order', '/api/orders/one/packing-slip.html', 'Prova Uno'],
  ['the packing slips of many orders', '/api/orders/bulk-packing-slips.html?ids=one,made', 'Prova Uno'],
  ['the packing slip of a parcel', '/api/fulfillment/shipments/parcel-one/pack-slip.html', 'Prova Uno'],
  ['the customs paper', '/api/fulfillment/shipments/parcel-swiss/customs-declaration.html', 'Prova Uno'],
]
const open = async (url: string, method: 'GET' | 'HEAD' = 'GET') => {
  // `await` inside: a request of `inject` starts only when somebody waits for it, and it must start in this business.
  const answer = await inside(async () => await app.inject({ method, url }))
  return { status: answer.statusCode, type: String(answer.headers['content-type']), rule: String(answer.headers['content-security-policy']), html: answer.body }
}
const part = (rule: string, name: string) => rule.split('; ').find((one) => one.startsWith(`${name} `)) ?? ''
const print = (words: string) => `'sha256-${createHash('sha256').update(words).digest('base64')}'`
/** Every line that wants to run in a page. */
const lines = (html: string) => [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi), ...html.matchAll(/\son[a-z]+="([^"]*)"/gi)].map((found) => found[1])

beforeAll(async () => {
  for (const [key, value] of Object.entries({ NAME: 'Test Issuer', ADDRESS: 'Test Road 1', POSTAL: '10000', CITY: 'Testville', COUNTRY: 'IT', PROVINCE: 'TS', VAT: 'IT11111111111', CF: '11111111111', REGIME: 'RF01', EMAIL: 'issuer@example.test', PHONE: '000' })) vi.stubEnv(`NEXUS_ISSUER_${key}`, value)
  database = await formulaDatabase()
  await inside(() => db().warehouse.create({ data: { id: 'wh', code: 'WH', name: 'Test' } }))
  await order('one', 'IT'); await order('made', 'IT'); await order('swiss', 'CH'); await order('bad', 'IT', BAD); await order('badswiss', 'CH', BAD)
  await inside(() => assignInvoiceNumber('made'))
  app = Fastify()
  // The line of the server itself (src/index.ts); the test below holds the two together.
  app.addHook('onSend', async (request, reply, payload) => { reply.header('Content-Security-Policy', apiContentSecurityPolicy(request.url ?? '', reply, request.method)); return payload })
  await app.register(ordersRoutes)
  await app.register(fulfillmentRoutes, { prefix: '/api' })
  await app.ready()
})
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() })

describe('a printed paper with the header of the server', () => {
  it('the server asks for the header with the address, the answer and the method', () => {
    expect(readFileSync(new URL('../index.ts', import.meta.url), 'utf8')).toContain("reply.header('Content-Security-Policy', apiContentSecurityPolicy(request.url ?? '', reply, request.method))")
  })
  it.each(PAPERS)('🔴 %s keeps its look, and only our own print lines may run', async (_name, address, words) => {
    const { status, type, rule, html } = await open(address)
    expect([status, type]).toEqual([200, 'text/html; charset=utf-8'])
    expect(html).toContain(words)
    expect(html).toMatch(/<style>[\s\S]+<\/style>/)
    expect(part(rule, 'style-src')).toBe("style-src 'unsafe-inline'")
    for (const line of lines(html)) expect(part(rule, 'script-src'), line).toContain(print(line))
    expect(part(rule, 'script-src')).not.toMatch(/unsafe-inline|unsafe-eval|\*|https?:/)
    expect(rule.startsWith(CLOSED)).toBe(true)
    // A paper has no picture, no font of its own and no form: the header lets none in, and here is the proof that none is missed.
    expect(html).not.toMatch(/<img|<form|<link|<iframe|url\(/i)
    expect(rule).not.toMatch(/img-src|connect-src|font-src|frame-src/)
  })
  it('🔴 many slips: "Print now" may print, and every slip starts on its own sheet', async () => {
    const { rule, html } = await open('/api/orders/bulk-packing-slips.html?ids=one,made')
    expect(lines(html)).toEqual(['window.print()'])
    expect(part(rule, 'script-src')).toContain(print('window.print()'))
    expect(html.match(/<div class="sheet">/g)).toHaveLength(2)
    expect(html).toMatch(/\.sheet \{ break-after: page/)
    expect(html).toContain('2 packing slips ready')
  })
  it('many slips: the one that cannot be made is named with its reason, and is no sheet', async () => {
    const { html } = await open('/api/orders/bulk-packing-slips.html?ids=one,gone')
    expect(html).toContain('1 packing slip ready, 1 could not be made')
    expect(html.match(/<div class="sheet">/g)).toHaveLength(1)
  })
  it('🔴 what a buyer writes stays words, in every paper', async () => {
    for (const address of ['/api/orders/bad/invoice.html', '/api/orders/bad/packing-slip.html', '/api/orders/bulk-packing-slips.html?ids=bad,one', '/api/fulfillment/shipments/parcel-bad/pack-slip.html', '/api/fulfillment/shipments/parcel-badswiss/customs-declaration.html']) {
      const { html } = await open(address)
      expect(html, address).toContain('&lt;')
      expect(html, address).not.toMatch(/<script>alert|<style>\*|<img/)
      expect(html.match(/<style/g), address).toHaveLength(1)
      for (const line of lines(html)) expect(line, address).toMatch(/window\.print\(\)/)
    }
  })
  it('the page that says why a label did not open: its look, our words, the right number', async () => {
    const { status, type, rule, html } = await open('/api/fulfillment/shipments/labels.pdf?ids=nobody')
    expect(status).toBeGreaterThanOrEqual(400)
    expect(type).toContain('text/html')
    expect(html).toContain('The label could not be opened')
    expect(part(rule, 'style-src')).toBe("style-src 'unsafe-inline'")
  })
})

describe('everything else stays closed', () => {
  const reply = (type: string) => { const heads: Record<string, string> = {}; const one = { code: () => one, header: (name: string, value: string) => { heads[name.toLowerCase()] = value; return one }, send: () => one, getHeader: (name: string) => heads[name] } as any; sendPaper(one, 'x'); heads['content-type'] = type; return one }
  const rule = (address: string, method = 'GET', type = 'text/html; charset=utf-8') => apiContentSecurityPolicy(address, reply(type), method)
  it('another address, another method, an answer that is no page, a page that no handler called a paper', () => {
    expect(rule('/api/orders/1/invoice.html')).not.toBe(CLOSED)
    for (const address of ['/api/orders/1/export.json', '/api/orders/1/invoice.html/more', '/api/messages/files/1/invoice.html', '/api/orders/1/2/invoice.html', '/x/api/orders/1/invoice.html', '/api/fulfillment/shipments/1/label.html']) expect(rule(address), address).toBe(CLOSED)
    expect(rule('/api/orders/1/invoice.html', 'POST')).toBe(CLOSED)
    expect(rule('/api/orders/1/invoice.html', 'GET', 'application/json')).toBe(CLOSED)
    expect(rule('/api/fulfillment/shipments/labels.pdf', 'GET', 'application/pdf')).toBe(CLOSED)
    expect(apiContentSecurityPolicy('/api/orders/1/invoice.html', { getHeader: () => 'text/html' }, 'GET')).toBe(CLOSED)
  })
})
