/**
 * Returns — the text that really goes with a yes, a no and a swap: in the language of the buyer, with the address and the cost as the
 * rule says, and never asking for goods that are on their way or here. Real SQL (PGlite) and the real routes; no mail leaves.
 */
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'
import { inside, noQueue, returnsApp, returnsShop, sizedJacket } from '../test-support/returns-app.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => noQueue(() => vi.fn()))
vi.mock('../services/email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: async () => ({ ok: true, provider: 'mock', dryRun: true }) }))

vi.setConfig({ testTimeout: 30_000 })
let app: FastifyInstance
let http: Awaited<ReturnType<typeof returnsApp>>
let shop: Awaited<ReturnType<typeof returnsShop>>
let n = 0
const hours = (count: number) => new Date(Date.now() - count * 3_600_000)
const ASKED = { status: 'REQUESTED', receivedAt: null, authorizedAt: null, arrivalFrom: null }

beforeAll(async () => {
  vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', 'true'); vi.stubEnv('RESEND_API_KEY', 're_test_key_0000'); vi.stubEnv('NEXUS_MESSAGES_LIVE_ROUTES', 'EMAIL'); vi.stubEnv('NEXUS_ENABLE_MESSAGES', '1')
  database = await formulaDatabase()
  shop = await returnsShop(database)
  await sizedJacket(database, { M: 5, L: 9 })
  await inside(async () => {
    const address = { country: '*', name: 'Test Racing', address: 'Test Road 1', address2: null, postalCode: '10000', city: 'Testville', toCountry: 'IT' }
    const settings = await database.client.returnSettings.findFirst()
    if (settings) await database.client.returnSettings.update({ where: { id: settings.id }, data: { addresses: [address] as never } })
    else await database.client.returnSettings.create({ data: { addresses: [address] } as never })
  })
  http = await returnsApp({ desk: true }); app = http.app
}, 180_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 60_000)

/** A German buyer of the shop sends a jacket M back; the text that waits to go out after `path`. */
async function noteAfter(path: string, body: unknown, state: Record<string, unknown> = ASKED): Promise<string> {
  const key = ++n
  const order = await shop.order({ channel: 'SHOPIFY', shopifyMetadata: { name: '#1499' }, marketplace: 'DE', customerName: 'Hans Beispiel', shippingAddress: { city: 'Testdorf', countryCode: 'DE' }, items: { create: [{ id: `note-line-${key}`, sku: 'TEST-JACKET-M', productId: 'jacket-M', quantity: 1, price: '100.00' }] } })
  const id = await shop.ret(order, { reason: 'too small', requestedAt: hours(95), ...state }, { sku: 'TEST-JACKET-M', productId: 'jacket-M', orderItemId: `note-line-${key}` })
  const answer = await http.send('POST', `/returns/desk/${id}/${path}`, body, { 'idempotency-key': `note-${key}` })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  const step = await inside(() => database.client.returnChannelStep.findFirstOrThrow({ where: { returnId: id }, orderBy: { createdAt: 'desc' } }))
  const note = (step.payload as { note?: { text: string; language: string } | null }).note
  expect(note, JSON.stringify(step.payload)).toMatchObject({ language: 'de' })
  return note!.text
}

it('🔴 a ready "no" reaches a German buyer in German, own words as they were typed', async () => {
  expect(await noteAfter('decline', { reason: 'It was worn, not only tried on' })).toMatch(/Der Artikel wurde getragen, nicht nur anprobiert\.$/)
  expect(await noteAfter('decline', { reason: 'Der Reißverschluss fehlt.' })).toMatch(/Der Reißverschluss fehlt\.$/)
})
it('🔴 a "yes" says where the parcel goes and who pays, as the person chose', async () => {
  const text = await noteAfter('approve', { label: false, wayBack: 'BUYER' })
  expect(text).toMatch(/Bitte schicken Sie die Rücksendung an: Test Racing, Test Road 1, 10000 Testville, Italien\. Die Kosten der Rücksendung tragen Sie\./)
  expect(await noteAfter('approve', { label: false, wayBack: 'US' })).toContain('Die Rücksendung ist für Sie kostenlos.')
})
it('🔴 a swap asks for the old size only while the buyer has it', async () => {
  expect(await noteAfter('swap', { toProductId: 'jacket-L', label: false, leaves: 'POSTED' })).toMatch(/Rücksendung an: Test Racing.*Sobald Sie die andere abschicken, versenden wir die neue\.$/)
  const here = { status: 'RECEIVED', receivedAt: hours(3), authorizedAt: hours(90), arrivalFrom: 'US' }
  const arrived = await noteAfter('swap', { toProductId: 'jacket-L', label: false, leaves: 'HERE' }, here)
  expect(arrived).toBe('Guten Tag Hans, Größe L liegt für Sie bereit (Bestellung #1499).')
  expect(await noteAfter('swap', { toProductId: 'jacket-L', label: false, leaves: 'POSTED' }, here)).toMatch(/\)\. Die neue Größe geht sofort raus\.$/)
})
