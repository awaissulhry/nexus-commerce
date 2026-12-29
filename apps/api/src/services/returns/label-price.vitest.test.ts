/**
 * Labels for the way back without a line on the server: a press that names the price may buy one, everything from before buys none. Real SQL
 * (PGlite, production schema), the real doors of Returns; the carrier is a stand-in and no parcel is ever made. "Live" here = the line for
 * real labels of the carrier is on, and nobody ever set NEXUS_ENABLE_RETURN_LABELS.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { inside, noQueue, PERSON, returnsApp, returnsShop } from '../../test-support/returns-app.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../lib/queue.js', () => noQueue(() => vi.fn()))
const carrier = vi.hoisted(() => ({ bought: [] as number[], price: 4.9, asked: 0, ways: null as null | object[] }))
vi.mock('../sendcloud/index.js', async (original) => ({ ...(await original<object>()),
  resolveCredentials: async () => ({}), listShippingMethods: async () => { carrier.asked++; return carrier.ways ?? [{ id: 8, price: carrier.price + 3, carrier: 'dear' }, { id: 7, price: carrier.price, carrier: 'gls' }] },
  createParcel: async (_creds: unknown, parcel: { shipment?: { id: number } }) => { carrier.bought.push(parcel.shipment?.id ?? 0); return { id: 100 + carrier.bought.length, tracking_number: `TEST${carrier.bought.length}`, label: { normal_printer: [`https://labels.example.test/${carrier.bought.length}.pdf`] } } },
}))
vi.mock('./desk/address.js', () => ({ returnAddressFor: async () => ({ name: 'Test shop', address: 'Test street 1', address2: null, city: 'Testville', postalCode: '00000', country: 'IT' }), addressList: async () => [] }))
const { deliverStep } = await import('./desk/channel-steps.js')
const { autoAnswers, runBulk, bulkQuestion } = await import('./desk/bulk.js')
const { ruleBook } = await import('./desk/rules.js')
const { saveCell } = await import('./desk/rules-page.js')
const { labelYesOf } = await import('./desk/decide.js')

let shop: Awaited<ReturnType<typeof returnsShop>>, desk: Awaited<ReturnType<typeof returnsApp>>
const quiet = { warn: () => undefined, error: () => undefined } as never
const who = { userId: PERSON.id, ip: null }, viewer = { can: () => true, seesMoney: true, userId: PERSON.id, isOwner: true }
let n = 0
const asked = async (data: Record<string, unknown> = {}) => shop.ret(await shop.order({ channel: 'SHOPIFY' }), { status: 'REQUESTED', receivedAt: null, ...data })
const D = '/returns/desk'
const step = async (id: string) => inside(async () => shop.db.returnChannelStep.findFirst({ where: { returnId: id }, orderBy: { createdAt: 'desc' } }))
const goes = async (id: string) => { const one = (await step(id))!; await inside(() => shop.db.returnChannelStep.update({ where: { id: one.id }, data: { sendAfter: new Date(Date.now() - 1000) } })); await inside(() => deliverStep(one.id)); return (await step(id))! }

beforeAll(async () => { database = await formulaDatabase(); shop = await returnsShop(database); desk = await returnsApp({ desk: true }) }, 240_000)
afterAll(async () => { vi.unstubAllEnvs(); await desk?.app.close(); await database?.close() }, 60_000)
beforeEach(async () => {
  vi.unstubAllEnvs(); vi.stubEnv('NEXUS_ENABLE_SENDCLOUD_REAL', 'true'); vi.stubEnv('NEXUS_ENABLE_RETURN_LABELS', '')
  Object.assign(carrier, { bought: [], price: 4.9, asked: 0, ways: null })
  await inside(() => shop.db.returnPolicy.deleteMany())
})

describe('one label, one named price', () => {
  it('🔴 the window names the price of the carrier, the press sends it back, and the cheapest way is bought once', async () => {
    const id = await asked({ status: 'AUTHORIZED' })
    expect((await desk.get(`${D}/${id}/label-price`)).body).toEqual({ held: null, test: false, cents: 490, carrier: 'gls' })
    expect(carrier.bought).toEqual([])
    expect(await desk.send('POST', `/fulfillment/returns/${id}/generate-label`, { cents: 490 })).toMatchObject({ status: 200, body: { dryRun: false } })
    expect([carrier.bought, (await shop.row(id)).labelCostCents]).toEqual([[7], 490])
  })
  it('🔴 without a price (an old page that is still open), at a price that is no price, or when it became dearer: nothing is bought, in words', async () => {
    const id = await asked({ status: 'AUTHORIZED' }), press = (body: object) => desk.send('POST', `/fulfillment/returns/${id}/generate-label`, body)
    for (const body of [{}, { cents: 0 }, { cents: -5 }, { cents: 'free' }, { cents: 4.5 }]) expect(await press(body)).toMatchObject({ status: 409, body: { code: 'PRICE_FIRST' } })
    carrier.price = 6.2
    expect(await press({ cents: 490 })).toMatchObject({ status: 409, body: { code: 'PRICE_CHANGED', error: 'The label costs €6.20 now, not €4.90. Look again. No label was made.' } })
    expect([carrier.bought, (await shop.row(id)).returnLabelGeneratedAt]).toEqual([[], null])
    // It became cheaper: that is no reason to ask again.
    carrier.price = 4.1
    expect((await press({ cents: 490 })).status).toBe(200)
  })
  it('🔴 a line on the server stops it (=0), and the old way to open it (=true) lets everything through as before', async () => {
    vi.stubEnv('NEXUS_ENABLE_RETURN_LABELS', '0')
    const id = await asked({ status: 'AUTHORIZED' })
    expect((await desk.get(`${D}/${id}/label-price`)).body).toMatchObject({ held: expect.stringContaining('does not let Nexus buy labels'), cents: null })
    expect(await desk.send('POST', `/fulfillment/returns/${id}/generate-label`, { cents: 490 })).toMatchObject({ status: 409, body: { code: 'RETURN_LABELS_OFF' } })
    expect([carrier.bought, carrier.asked]).toEqual([[], 0])
    vi.stubEnv('NEXUS_ENABLE_RETURN_LABELS', 'true')
    expect((await desk.send('POST', `/fulfillment/returns/${id}/generate-label`)).status).toBe(200)
  })
  it('the carrier gives no price, or has no way: said before the press, and a way without a price is never the cheapest', async () => {
    const id = await asked({ status: 'AUTHORIZED' })
    carrier.ways = [{ id: 1, price: 0, carrier: 'x' }]
    expect((await desk.get(`${D}/${id}/label-price`)).body.held).toContain('gives no price')
    carrier.ways = []
    expect((await desk.get(`${D}/${id}/label-price`)).body.held).toContain('no way back')
    carrier.ways = [{ id: 1, price: 0, carrier: 'x' }, { id: 2, price: 5, carrier: 'y' }]
    expect((await desk.get(`${D}/${id}/label-price`)).body).toMatchObject({ held: null, cents: 500, carrier: 'y' })
  })
})

describe('a yes with a label', () => {
  const yes = (id: string, body: object) => desk.send('POST', `${D}/${id}/approve`, body, { 'idempotency-key': `k-${++n}` })
  it('🔴 the question names the price, the yes sends it back, the step carries it, and one label goes', async () => {
    const id = await asked()
    const question = (await desk.get(`${D}/${id}/approve`)).body
    expect([question.label, question.happens.find((h: { icon: string }) => h.icon === 'label').sub]).toEqual([{ held: null, test: false, cents: 490 }, expect.stringContaining('it costs €4.90')])
    expect((await yes(id, { label: true, labelCents: 490 })).status).toBe(200)
    expect(carrier.bought).toEqual([])
    expect([(await goes(id)).state, carrier.bought]).toEqual(['DONE', [7]])
  })
  it('🔴 a page from before the release: "with a label" without a price is refused and nothing is done; no word about a label = no label', async () => {
    const id = await asked()
    expect(await yes(id, { label: true })).toMatchObject({ status: 409, body: { code: 'PRICE_FIRST' } })
    expect((await shop.row(id)).status).toBe('REQUESTED')
    expect((await yes(id, {})).status).toBe(200)
    const one = await step(id)
    expect((one?.payload as { label?: boolean } | null)?.label ?? false).toBe(false)
  })
  it('🔴 a step that was written before the release and still waits names no price: it buys none', async () => {
    const id = await asked({ status: 'AUTHORIZED', authorizedAt: new Date() })
    await inside(() => shop.db.returnChannelStep.create({ data: { returnId: id, channel: 'SHOPIFY', kind: 'YES', state: 'WAITS', sendAfter: new Date(Date.now() - 1000), payload: { label: true, labelPaidBy: 'US', tell: false } } }))
    const done = await goes(id)
    expect([carrier.bought, done.state, done.channelWords]).toEqual([[], 'DONE', expect.stringContaining('No label')])
  })
  it('🔴 several at once: each line has its own price; one without a price gets its yes and no label', async () => {
    const ids = [await asked(), await asked()]
    vi.stubEnv('NEXUS_ENABLE_SHOPIFY_RETURN_ACTIONS', 'true')
    const lines = (await inside(() => bulkQuestion('approve', ids, viewer as never))).lines
    expect(lines.map((l) => l.label?.cents)).toEqual([490, 490])
    // Same weight, same country: the carrier was asked once.
    expect(carrier.asked).toBe(1)
    const { ok } = await inside(() => runBulk('approve', [{ id: ids[0], labelCents: 490 }, { id: ids[1] }], { label: true }, who, quiet))
    expect(ok).toBe(2)
    expect(await Promise.all(ids.map(async (id) => !!((await step(id))?.payload as { label?: boolean } | null)?.label))).toEqual([true, false])
  })
})

describe('the rule "Label by itself"', () => {
  it('🔴 a rule that was saved before sleeps: it reads as off, says why, and buys nothing', async () => {
    await inside(() => shop.db.returnPolicy.create({ data: { channel: 'SHOPIFY', windowDays: 14, autoYes: true, autoLabel: true } }))
    const book = await inside(() => ruleBook())
    expect([book.base('SHOPIFY').autoLabel, book.sleeping]).toEqual([false, ['SHOPIFY']])
    const cell = (await desk.get(`${D}/rules`)).body.lines.find((l: { id: string }) => l.id === 'autoLabel').cells.SHOPIFY
    expect(cell).toMatchObject({ value: false, note: expect.stringContaining('It sleeps'), asks: expect.stringContaining('at most €20.00') })
    vi.stubEnv('NEXUS_ENABLE_RETURN_LABELS', 'true')
    expect((await inside(() => ruleBook())).base('SHOPIFY').autoLabel).toBe(true)
  })
  it('🔴 only an owner wakes it, by saving it again; off is for everybody; an Undo of "on" does not wake the old one', async () => {
    await inside(() => shop.db.returnPolicy.create({ data: { channel: 'SHOPIFY', windowDays: 14, autoLabel: true } }))
    const set = (value: boolean, isOwner: boolean) => inside(() => saveCell({ column: 'SHOPIFY', line: 'autoLabel', value }, who, { isOwner }))
    expect(await set(true, false)).toMatchObject({ ok: false, status: 403, code: 'OWNER_ONLY' })
    expect((await inside(() => ruleBook())).base('SHOPIFY').autoLabel).toBe(false)
    expect(await set(true, true)).toMatchObject({ ok: true, body: { undo: { value: false } } })
    expect((await inside(() => ruleBook())).base('SHOPIFY').autoLabel).toBe(true)
    expect(await set(false, false)).toMatchObject({ ok: true })
    expect((await inside(() => ruleBook())).base('SHOPIFY').autoLabel).toBe(false)
  })
  it('🔴 awake, it buys with the yes of the rules, never above its limit; a dearer one waits for a person', async () => {
    vi.stubEnv('NEXUS_ENABLE_SHOPIFY_RETURN_ACTIONS', 'true')
    await inside(() => shop.db.returnPolicy.create({ data: { channel: 'SHOPIFY', windowDays: 60, autoYes: true, autoLabel: true, autoLabelAt: new Date() } }))
    expect(labelYesOf({}, 'RULE')).toEqual({ byRule: true })
    const make = async () => shop.ret(await shop.order({ channel: 'SHOPIFY', deliveredAt: new Date(Date.now() - 3 * 86_400_000) }), { status: 'REQUESTED', receivedAt: null, channelReturnId: `gid://shopify/Return/${++n}`, reason: 'Too small', reasonId: 'small' })
    const cheap = await make()
    await inside(() => autoAnswers())
    const one = await step(cheap)
    if (!one) throw new Error('the rule said no yes: the test does not reach the label')
    expect((one.payload as { label?: boolean; labelYes?: object })).toMatchObject({ label: true, labelYes: { byRule: true } })
    carrier.price = 21
    await inside(() => shop.db.returnChannelStep.update({ where: { id: one.id }, data: { payload: { ...(one.payload as object), tell: false } } }))
    expect([(await goes(cheap)).channelWords, carrier.bought]).toEqual([expect.stringContaining('buys none over €20.00 by itself'), []])
  })
})
