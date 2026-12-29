/**
 * The leak check (leak-check.ts): what may not go to a buyer in words that Claude wrote. The pure part on its own, the rest on real SQL (PGlite,
 * production schema and policies) with two businesses. Invented names, numbers and addresses only.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../../lib/queue.js', () => ({ outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, agentPlanQueue: null, buyerMessageSendQueue: {}, addJobSafely: vi.fn(async () => ({ enqueued: false })) }))
import { leakIn, orderNumbersIn, secretIn } from './leak-check.js'

const OTHER = 'test_leak_second'
const as = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const inside = <T>(work: () => Promise<T>) => as(LEGACY_WORKSPACE_ID, work)
const db = () => database.client
const ids: Record<string, string> = {}
const check = (text: string, about: { orderId?: string; threadId?: string } = { orderId: ids.mine }) => inside(() => leakIn([text], about))

beforeAll(async () => {
  database = await formulaDatabase()
  await db().workspace.create({ data: { id: OTHER, name: 'Second', createdByUserId: 'test', creationKey: OTHER } })
  const order = (workspaceId: string, data: Record<string, unknown>) => as(workspaceId, async () => (await db().order.create({ data: { channel: 'SHOPIFY', marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '10.00', customerName: 'Testa Persona', customerEmail: 'none', shippingAddress: {}, ...data } as never })).id)
  await inside(async () => {
    await db().brandSettings.create({ data: { contactEmail: 'help@shop.example.test', contactPhone: '+39 0400 111222', addressLines: ['Test shop', 'Via del Magazzino 8', '00000 Testville'] } as never })
    await db().warehouse.create({ data: { code: 'T1', name: 'Test', addressLine1: 'Strada Prova 21', city: 'Testville', postalCode: '00000', country: 'IT' } as never })
  })
  ids.mine = await order(LEGACY_WORKSPACE_ID, { channelOrderId: '900000000001', shopifyMetadata: { name: '#1201' }, customerEmail: 'mine_one@example.test', shippingAddress: { address1: 'Via Prova 12', city: 'Testville', phone: '+39 333 000 1111' } })
  ids.mineToo = await order(LEGACY_WORKSPACE_ID, { channelOrderId: '900000000002', shopifyMetadata: { name: '#1202' }, customerEmail: 'Mine_One@example.test' })
  ids.almost = await order(LEGACY_WORKSPACE_ID, { channelOrderId: '900000000003', shopifyMetadata: { name: '#1203' }, customerEmail: 'mineXone@example.test', shippingAddress: { address1: 'Corso Inventato 77', phone: '333 999 8888' } })
  ids.ebay = await order(LEGACY_WORKSPACE_ID, { channel: 'EBAY', channelOrderId: '11-22222-33333', ebayMetadata: { buyer: { username: 'test_rider' } }, items: { create: [{ sku: 'T', quantity: 1, price: '10.00', ebayMetadata: { legacyItemId: '110000000001' } }] } })
  ids.ebaySame = await order(LEGACY_WORKSPACE_ID, { channel: 'EBAY', channelOrderId: '11-22222-44444', ebayMetadata: { buyer: { username: 'test_rider' } } })
  ids.ebayOther = await order(LEGACY_WORKSPACE_ID, { channel: 'EBAY', channelOrderId: '11-22222-55555', ebayMetadata: { buyer: { username: 'curva_prova' } }, shippingAddress: { addressLine1: 'Am Alten Weg 5b' }, shippingAddressOverride: { addressLine1: 'Musterstraße 40', phone: '+49 151 00000000' } })
  await order(OTHER, { channelOrderId: '900000000009', shopifyMetadata: { name: '#7777' }, customerEmail: 'theirs@example.test' })
  ids.chat = await inside(async () => (await db().buyerThread.create({ data: { channel: 'EBAY', threadKey: 'ebay:x:1', replyTo: 'test_rider', orderId: ids.ebay } as never })).id)
}, 180_000)
afterAll(async () => { await database?.close() }, 30_000)

// The invented token is put together here: a scanner of keys must not find one in this file.
describe('keys, inner numbers, our own money', () => {
  it.each([
    ['a key of a mail service', 'Use re_0123456789abcdefghij to sign in', 'key or a password'], ['a shop token', `shpat_${'0123456789abcdef'.repeat(2)}`, 'key or a password'], ['a password', 'The password: Prova12345', 'key or a password'],
    ['a signed token', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.x', 'key or a password'], ['an id of Nexus', 'Your chat is cmhk3z0000001abcd1234efgh', 'inner number of Nexus'],
    ['our cost', 'Our cost is 30 euro, so we cannot go lower', 'costs us'], ['the margin in Italian', 'Il nostro margine è troppo basso', 'costs us'], ['the margin in German', 'Die Marge: nur 12 %', 'costs us'], ['the buying price', 'Der Einkaufspreis ist gestiegen', 'costs us'],
    ['the price of the supplier', 'Le prix fournisseur a changé', 'costs us'], ['earnings beside a sum', 'Con questo prezzo abbiamo 4,50 € di guadagno', 'costs us'],
  ])('%s is refused', (_name, text, words) => expect(secretIn(text)).toContain(words))
  it.each([
    'We send it back at our cost.', 'La spedizione è a nostro costo.', 'La giacca ha un margine di 2 cm sul petto.', 'Le prix d’achat vous sera remboursé.', 'Il prezzo di acquisto Le verrà rimborsato.', 'Der Kaufpreis wird erstattet.',
    'Your password for the shop can be reset on the page.', 'La taglia 52 è disponibile, 99,90 € con spedizione.', 'Your parcel ships today.',
  ])('an ordinary sentence passes: %s', (text) => expect(secretIn(text)).toBeNull())
})

describe('the number of an order', () => {
  it('reads the numbers that may be one, and leaves sizes, years and prices alone', () => {
    expect(orderNumbersIn('Ordine 1202 del 2026, taglia 52, 1200 D, 99,90 €, #1203 e 11-22222-33333')).toEqual({ sure: ['11-22222-33333'], maybe: ['1202', '#1203'] })
  })
  it('their own order, and another order of the same buyer, may stand there', async () => {
    for (const text of ['Il suo ordine #1201 parte oggi.', 'Anche l’ordine 1202 parte oggi.', 'Ordine 900000000001.']) expect(await check(text), text).toBeNull()
    for (const text of ['Bestellung 11-22222-33333 ist da.', 'Auch 11-22222-44444 ist da.', 'Artikel 110000000001.']) expect(await check(text, { orderId: ids.ebay }), text).toBeNull()
    expect(await check('Auch 11-22222-44444 ist da.', { threadId: ids.chat })).toBeNull()
  })
  it('🔴 the order of another buyer is refused and named; "_" in an address does not make two buyers one', async () => {
    expect(await check('Il suo ordine #1203 parte oggi.')).toBe('Your words name the order #1203: it is not an order of this buyer. Read the chat again and take the number out. Nothing was queued.')
    expect(await check('Order number: 1203 is on its way')).toContain('the order #1203')
    expect(await check('Ordine 900000000003')).toContain('900000000003')
    expect(await check('Ihre Bestellung 11-22222-55555', { orderId: ids.ebay })).toContain('11-22222-55555')
    // A number of Amazon's shape that Nexus does not know is not this buyer's either.
    expect(await check('Ordine 405-0000000-0000009')).toContain('405-0000000-0000009')
  })
  it('a number of another business is not told apart: it says nothing about it', async () => {
    expect(await check('Il suo ordine #7777')).toBeNull()
  })
  it('one text for many holds no order at all', async () => {
    expect(await check('Il suo ordine #1201 parte domani.', {})).toContain('this text goes to many buyers')
    expect(await check('Il suo ordine {order number} parte domani.', {})).toBeNull()
  })
})

describe('an address, a phone number, a street', () => {
  it('their own and the shop’s own may stand there', async () => {
    for (const text of ['Scriva a help@shop.example.test', 'La sua e-mail è mine_one@example.test', 'Chiami +39 0400 111222', 'Il numero 333 0001111 è giusto?', 'Spediamo in via Prova, 12?', 'Il reso va a Via del Magazzino 8', 'oppure in Strada Prova 21']) expect(await check(text), text).toBeNull()
  })
  it('🔴 another buyer’s are refused, and the refusal never repeats them', async () => {
    const all = [
      ['Scriva a mineXone@example.test', 'e-mail address'], ['Scriva a xyz123@marketplace.amazon.it', 'e-mail address'], ['Il numero è 333.999.8888', 'phone number'], ['Il numero è +39 333 999 8888', 'phone number'],
      ['Spediamo in Corso Inventato 77', 'street'], ['Wir senden es an die Musterstraße 40.', 'street'], ['Das ist am alten Weg 5b', 'street'],
    ]
    for (const [text, kind] of all) {
      const words = await check(text)
      expect(words, text).toContain(`the ${kind} of another buyer`)
      expect(words).not.toMatch(/minexone|xyz123|999|Inventato|Muster|Alten/i)
    }
    expect(await check('Scriva a mine_one@example.test', {})).toContain('the e-mail address of a buyer')
  })
  it('a longer house number is another street', async () => {
    expect(await check('Spediamo in Corso Inventato 777')).toBeNull()
  })
})
