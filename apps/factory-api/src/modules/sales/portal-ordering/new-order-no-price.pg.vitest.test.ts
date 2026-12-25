import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { MONEY_KEY, officeWorld, type Json, type OfficeKey, type OfficeWorld } from '../orders/testing/office-world'

/**
 * "New order" as people use it, by a person who reads no prices: the draft is started, its lines are typed, the page reads itself, the order is
 * confirmed. In no answer on that way stands a price, a sum, or a key that would hold one: not in what is written, not in what is refused (a price
 * typed, a version that is over, a question before the Confirm), not in the list and not in the history. The same way by who reads prices shows
 * them, so the proof is no empty one. Made-up prices on the seeded products of a seeded customer.
 */
vi.setConfig({ testTimeout: 180_000 })

let w: OfficeWorld
let style: { id: string; colour: string; size: string }
/** The list price of the style for this customer; three pieces of it are ordered (1260). */
const PRICE = '420.00'
const NET_CENTS = 126_000
/** Keys that only sound like money, and all that they may hold: a yes or no, how many lines, or with or without VAT. */
const NO_MONEY: Readonly<Record<string, (value: unknown) => boolean>> = {
  seesPrices: (value) => value === false,
  priceToFollow: (value) => typeof value === 'boolean',
  pricesChanged: (value) => value === 0,
  priceBasis: (value) => value === 'NET' || value === 'GROSS',
}
/** What of an answer is money: a key that holds a price or a sum, and the list price or its sum anywhere in it, however it is written. */
function moneyIn(body: unknown): string[] {
  const keys: string[] = []
  const look = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(look)
    if (value === null || typeof value !== 'object') return
    for (const [key, inner] of Object.entries(value)) {
      if (MONEY_KEY.test(key) && !NO_MONEY[key]?.(inner)) keys.push(key)
      look(inner)
    }
  }
  look(body)
  const text = JSON.stringify(body).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '').replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, '')
  return [...new Set([...keys, ...[...text.matchAll(/(?<![\d.,])(?:420|1[.,]?260)(?:[.,]\d+)?(?!\d)|(?<![\d.,])(?:42000|126000)(?!\d)/g)].map((match) => match[0])])]
}

const walked: { who: OfficeKey; what: string; body: Json }[] = []
let serial = 0
async function send(who: OfficeKey, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown): Promise<{ status: number; body: Json }> {
  const answer = await w.app.inject({ method, url, headers: { 'x-test-session': who, ...(method === 'GET' ? {} : { 'idempotency-key': `new-order-${++serial}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
  const body = answer.body === '' ? {} : (answer.json() as Json)
  walked.push({ who, what: `${method} ${url.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id')} ${answer.statusCode}`, body })
  return { status: answer.statusCode, body }
}
const ok = async (...[who, method, url, payload]: Parameters<typeof send>): Promise<Json> => {
  const { status, body } = await send(who, method, url, payload)
  expect(status, `${method} ${url} ${JSON.stringify(body).slice(0, 400)}`).toBeLessThan(300)
  return body
}

/** Start, lines, the reads of the page, what is refused, Confirm, the order and its history. */
async function walk(who: OfficeKey): Promise<void> {
  const url = '/sales/order-requests'
  let draft = (await ok(who, 'POST', url, { companyId: w.ids.company, partyId: w.ids.p1 })).request as Json
  const its = `${url}/${draft.id}`
  const rows = (pieces: number) => [{ key: 'row-1', styleId: style.id, colourwayId: style.colour, size: style.size, pieces }]
  const taken = await ok(who, 'PUT', `${its}/rows`, { version: draft.version, rows: rows(2) })
  expect(taken.rows, JSON.stringify(taken.rows)).toMatchObject([{ key: 'row-1', ok: true }])
  draft = taken.request
  const old = draft.version
  draft = (await ok(who, 'PUT', `${its}/rows`, { version: draft.version, rows: rows(3) })).request
  draft = (await ok(who, 'PATCH', its, { version: draft.version, subject: `Made-up order of ${who}` })).request
  // Refused: another version, and a price typed by who may not (nothing is changed by it).
  expect((await send(who, 'PUT', `${its}/rows`, { version: old, rows: rows(9) })).status).toBe(409)
  expect((await send(who, 'PATCH', its, { version: old, subject: 'Made-up' })).status).toBe(409)
  for (const read of [its, `${its}/draft`, `${its}/other-rows`, `/sales/orders/requests/${draft.id}/band`, `/sales/orders/requests/${draft.id}/before-work`, `${url}?status=DRAFT&partyId=${w.ids.p1}`, `${its}/log`]) await ok(who, 'GET', read)
  const line = [...(draft.lines as Json[]), ...(draft.customLines as Json[])][0]!
  // The Confirm: a price typed by who may not, then as it stands (what it asks, answered), then the order.
  if (who === 'sales') {
    const typed = await send(who, 'POST', `${its}/confirm`, { version: draft.version, as: 'ORDER', lines: [{ lineId: line.id, unitPrice: '399.00' }] })
    expect([typed.status, JSON.stringify(typed.body).includes('399')]).toEqual([403, false])
  }
  let made = await send(who, 'POST', `${its}/confirm`, { version: draft.version, as: 'ORDER' })
  if (made.status === 409) {
    const codes = (made.body.error.issues as Json[]).filter((issue) => String(issue.path).startsWith('override/')).map((issue) => String(issue.path).slice('override/'.length))
    expect(codes.length, JSON.stringify(made.body)).toBeGreaterThan(0)
    made = await send(who, 'POST', `${its}/confirm`, { version: draft.version, as: 'ORDER', override: { reason: 'Made-up: agreed on the phone', codes: [...new Set(codes)] } })
  }
  expect(made.status, JSON.stringify(made.body).slice(0, 600)).toBeLessThan(300)
  for (const read of [its, `${its}/draft`, `${its}/log`]) await ok(who, 'GET', read)
  const [order] = await w.admin<{ id: string; net: number }>('SELECT o.id, o."netAmount" AS net FROM "SalesOrder" o JOIN "PortalOrderRequest" r ON r."salesOrderId" = o.id WHERE r.id = $1', [draft.id])
  // The order holds its price, whoever confirmed it.
  expect(order!.net).toBe(NET_CENTS)
  for (const read of [`/sales/orders/${order!.id}`, `/sales/orders/${order!.id}/log`]) await ok(who, 'GET', read)
}

beforeAll(async () => {
  w = await officeWorld('newnoprice')
  const seeded = (await w.get('priced', `/sales/order-requests/${w.ids.rq1}/draft`)).json().request.lines.find((line: Json) => line.kind === 'CATALOGUE' && line.sizes.length > 0) as Json
  expect(seeded.priceNow).toBe(PRICE)
  style = { id: seeded.style.id, colour: seeded.colourway.id, size: seeded.sizes[0].size }
}, 900_000)
afterAll(async () => {
  await w?.close()
}, 60_000)

describe('"New order" by who reads no prices', () => {
  it('who reads prices: the list price and the sum stand on the way (so the next test looks for something that is there)', async () => {
    await walk('priced')
    const money = walked.filter((step) => step.who === 'priced').map((step) => ({ what: step.what, money: moneyIn(step.body) }))
    const where = (part: string) => money.find((step) => step.what.includes(part))?.money ?? []
    expect(where('PUT /sales/order-requests/:id/rows')).toEqual(expect.arrayContaining(['priceNow', '420.00']))
    expect(where('GET /sales/orders/:id 200')).toEqual(expect.arrayContaining(['unitPrice', 'netAmount', String(NET_CENTS)]))
  })

  it('who does not: no price, no sum and no key for one, in no answer, no refusal and no history', async () => {
    await walk('sales')
    const steps = walked.filter((step) => step.who === 'sales')
    expect(steps.length).toBeGreaterThan(16)
    const told = steps.flatMap(({ what, body }) => (moneyIn(body).length > 0 ? [`${what}: ${moneyIn(body).join(', ')}`] : []))
    expect(told).toEqual([])
  })
})
