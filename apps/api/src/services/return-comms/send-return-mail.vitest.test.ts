/**
 * Mails to the buyer of a return say only what is true (24 December 2026). What was wrong, each red before the repair:
 * a mail that failed answered like a sent one; "rejected" gave the buyer's own reason back as ours; "label ready" had no
 * label and no link; "refunded" went out while nothing was paid; every buyer got Italian and "€".
 *
 * Real SQL (PGlite, production schema) and the real routes; the mail service is a mock.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { inside, noQueue, returnsApp, returnsShop } from '../../test-support/returns-app.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../lib/queue.js', () => noQueue(() => vi.fn()))
const mail = vi.hoisted(() => ({ sent: [] as Array<{ to: string; subject: string; html: string; text: string }>, answer: { ok: true, provider: 'resend', dryRun: false, messageId: 'm1' } as Record<string, unknown> }))
vi.mock('../email/transport.js', async (importOriginal) => ({ ...(await importOriginal<object>()), sendEmail: async (msg: (typeof mail.sent)[number]) => { mail.sent.push(msg); return mail.answer } }))
vi.mock('../business-identity.service.js', async (importOriginal) => ({ ...(await importOriginal<object>()), resolveBusinessIdentity: async () => ({ ok: true, identity: { brandName: 'Test Shop', supportEmail: 'help@example.test', emailFrom: null } }) }))

let app: FastifyInstance
let http: Awaited<ReturnType<typeof returnsApp>>
let shop: Awaited<ReturnType<typeof returnsShop>>
const send = (id: string, body: unknown) => http.send('POST', `/fulfillment/returns/${id}/send-email`, body)

beforeAll(async () => {
  database = await formulaDatabase()
  shop = await returnsShop(database)
  await inside(() => shop.db.marketplace.createMany({ data: [
    { channel: 'EBAY', code: 'IT', name: 'IT', region: 'EU', currency: 'EUR', language: 'it', languages: ['it'] },
    { channel: 'EBAY', code: 'DE', name: 'DE', region: 'EU', currency: 'EUR', language: 'de', languages: ['de'] },
    { channel: 'EBAY', code: 'UK', name: 'UK', region: 'EU', currency: 'GBP', language: 'en', languages: ['en'] },
  ] as never }))
  http = await returnsApp()
  app = http.app
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)
beforeEach(() => { mail.sent.length = 0; mail.answer = { ok: true, provider: 'resend', dryRun: false, messageId: 'm1' } })

it('🔴 a mail that did not go out says so: failed, or mails are switched off', async () => {
  const id = await shop.ret(await shop.order())
  mail.answer = { ok: false, provider: 'resend', dryRun: false, error: 'domain not verified' }
  expect(await send(id, { kind: 'received' })).toMatchObject({ status: 502, body: { sent: false, code: 'MAIL_FAILED', error: 'The mail was not sent: domain not verified' } })
  mail.answer = { ok: true, provider: 'mock', dryRun: true }
  expect(await send(id, { kind: 'received' })).toMatchObject({ status: 200, body: { sent: false, dryRun: true, message: 'Not sent: mails to buyers are switched off here (test mode).' } })
  await vi.waitFor(async () => expect((await http.get(`/fulfillment/returns/${id}/audit-log`)).body.items.map((a: { action: string }) => a.action)).toEqual(['email-not-sent', 'email-not-sent']))
  mail.answer = { ok: true, provider: 'resend', dryRun: false }
  expect((await send(id, { kind: 'received' })).body).toMatchObject({ sent: true, locale: 'it' })
})

it('🔴 "rejected" needs our own reason; the buyer\'s reason never goes back to them as ours', async () => {
  const id = await shop.ret(await shop.order(), { reason: 'too small' })
  expect(await send(id, { kind: 'rejected' })).toMatchObject({ status: 400, body: { code: 'REASON_REQUIRED', sent: false } })
  expect(mail.sent).toEqual([])
  await send(id, { kind: 'rejected', reason: 'worn on the road <b>' })
  expect(mail.sent[0].text).toContain('Motivo: worn on the road <b>.')
  expect(mail.sent[0].html).toContain('worn on the road &lt;b&gt;')
  expect(mail.sent[0].text).not.toContain('too small')
})

it('🔴 "label ready" needs a real label, carries its link and sets "Emailed" when it went out', async () => {
  const id = await shop.ret(await shop.order(), { status: 'AUTHORIZED', receivedAt: null })
  expect((await send(id, { kind: 'label_ready' })).body).toMatchObject({ code: 'NO_LABEL' })
  await inside(() => shop.db.return.update({ where: { id }, data: { returnLabelUrl: 'https://label.example.test/1.pdf', returnTrackingNumber: 'MOCK123', returnLabelIsTest: true } }))
  expect((await send(id, { kind: 'label_ready' })).body).toMatchObject({ code: 'TEST_LABEL' })
  expect((await http.send('POST', `/fulfillment/returns/${id}/label/mark-emailed`)).body).toMatchObject({ code: 'TEST_LABEL' })
  expect((await http.get(`/fulfillment/returns/${id}`)).body.labelIsTest).toBe(true)
  expect(mail.sent).toEqual([])
  await http.send('POST', `/fulfillment/returns/${id}/label`, { url: 'https://label.example.test/2.pdf', trackingNumber: 'REAL1' })
  expect((await send(id, { kind: 'label_ready' })).body.sent).toBe(true)
  expect(mail.sent[0].text).toContain('Apri la tua etichetta: https://label.example.test/2.pdf')
  expect(mail.sent[0].html).toContain('href="https://label.example.test/2.pdf"')
  expect(await shop.row(id)).toMatchObject({ returnLabelEmailedAt: expect.any(Date), returnLabelIsTest: false })
})

it('🔴 "refunded" goes out only when the money is paid, in the order\'s currency', async () => {
  const order = await shop.order({ marketplace: 'UK', currencyCode: 'GBP', shippingAddress: { city: 'Testville', countryCode: 'GB' } })
  const id = await shop.ret(order, { marketplace: 'UK', currencyCode: 'GBP', refundCents: 4550 })
  expect((await send(id, { kind: 'refunded' })).body).toMatchObject({ code: 'NOT_PAID', sent: false })
  await inside(() => shop.db.return.update({ where: { id }, data: { refundStatus: 'REFUNDED' } }))
  expect((await send(id, { kind: 'refunded' })).body).toMatchObject({ sent: true, locale: 'en' })
  expect(mail.sent[0].text).toContain('We\'ve issued your refund of £45.50.')
})

describe('the language', () => {
  it('🔴 a German buyer does not get Italian: the answer says there is no text, and a person chooses', async () => {
    const id = await shop.ret(await shop.order({ marketplace: 'DE', shippingAddress: { city: 'Testville', countryCode: 'DE' } }))
    expect(await send(id, { kind: 'received' })).toMatchObject({ status: 409, body: { code: 'NO_TEXT_IN_LANGUAGE', language: 'de', languages: ['it', 'en'], error: 'This buyer\'s language is German, and there is no German text yet. Choose Italian or English. Nothing was sent.' } })
    expect(mail.sent).toEqual([])
    expect((await send(id, { kind: 'received', locale: 'en' })).body).toMatchObject({ sent: true, locale: 'en' })
  })
  it('without a market the country of the parcel decides; eBay\'s placeholder address gets no mail', async () => {
    const id = await shop.ret(await shop.order({ marketplace: null, shippingAddress: { countryCode: 'GB' } }))
    expect((await send(id, { kind: 'received' })).body).toMatchObject({ sent: true, locale: 'en' })
    const hidden = await shop.ret(await shop.order({ customerEmail: 'buyer-1@ebay.invalid' }))
    expect((await send(hidden, { kind: 'received' })).body).toMatchObject({ code: 'NO_EMAIL', sent: false })
  })
})
