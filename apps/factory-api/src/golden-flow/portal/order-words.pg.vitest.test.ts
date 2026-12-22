import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SYSTEM_ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import type { ErrorReport } from '@nexus/factory-domain/observability/report'
import { callerFor, command } from '../../core/command'
import { createErrorTracker, useErrorTracker } from '../../observability/tracker'
import { ORDER_THREAD_TYPES } from '../../platform/threads/order-wall'
import { ensureThread, writeMessage } from '../../platform/threads/threads'
import type { EventHandler } from '../../platform/outbox/dispatch'
import { systemContext } from '../../platform/outbox/system'
import type { SearchIndexer } from '../../platform/search/indexer'
import { indexNewTenants } from '../../platform/search/indexing'
import { everyHandler, searchIndexers, settler } from '../daily/testing/day'
import { admin, call, ok, person, QUIET, startWorld, type Person, type World } from '../testing/world'

/**
 * THE WORDS OF AN ORDER, over every office read (platform/threads/order-wall): who may not see an order reads no word of its conversation —
 * not in the conversation, a list, the search, a preview line, a count's excerpt, nor anywhere a later route puts them.
 *
 *   W1  made-up words, each with one word nobody else uses, are written into the conversations of two orders and a request of one customer:
 *       an office note (pinned), a mail (also in its subject), an answer of the customer.
 *   W2  the owner calls every GET of the office audience, found BY AUDIENCE in the app's route registry (a later route is in the sweep by
 *       itself), its ids taken from the records of those orders and from what the owner's own lists answer. The addresses whose answer holds
 *       the word are the reads that carry an order's words.
 *   W3  every ready-made office role that reads conversations and no orders, and a factory designer who is not on the orders, calls each of
 *       those addresses: refused, or without the word. The designer has the widest contact with the customer the office can give.
 *   W4  the control: on one of the orders, that designer reads its words, and none of the other order.
 *   Z   no route answered 500.
 *
 * Every name and word is made up. Run with `node scripts/factory/golden-flow.mjs portal`.
 */

type Json = Record<string, any>

/** The one word no seed, route or other test holds. */
const WORD = 'zqvorderword'

/** A GET the sweep does not call, and why. */
const NOT_SWEPT: Readonly<Record<string, string>> = {
  'GET /live': 'a live stream (SSE) that never ends; what it lets through is platform/threads/live-wall, with its own tests',
  'GET /shipping/pickups/draft': 'reads the carrier of the running API from its environment, which this world does not set; it answers addresses and counts, no conversation',
}

/** Reads that must be among the carriers: without them the sweep found nothing and proves nothing. */
const MUST_CARRY = [
  'GET /threads/:recordType/:recordId',
  'GET /threads/:recordType/:recordId/timeline',
  'GET /threads/:recordType/:recordId/pins',
  'GET /threads/:recordType/:recordId/emails',
  'GET /chat/conversations',
  'GET /chat/search',
  'GET /search',
  'GET /sales/customers/:partyId/feed',
] as const

let w: World
let owner: Person
let designer: Person
let settle: () => Promise<string[]>
let handlers: readonly EventHandler[]
let indexers: readonly SearchIndexer[]
const unexpected: ErrorReport[] = []
const orders: string[] = []
const requests: string[] = []
/** The reads that carry an order's words: route → the addresses whose answer held the word when the owner asked. */
const carriers = new Map<string, string[]>()
const notReached: string[] = []

/** Ids by parameter name, most telling first (the two orders' own records), then what the owner's lists answered. */
const known = new Map<string, Set<string>>()
const keep = (name: string, id: unknown): void => {
  if (typeof id !== 'string' || !isUuid(id)) return
  const set = known.get(name) ?? new Set<string>()
  if (set.size < 6) set.add(id)
  known.set(name, set)
}
/** Every id an answer names: `xId` under its own name, a record's `id` under the list it came from. */
function harvest(value: unknown, path: string, depth = 0): void {
  if (depth > 5 || value === null || typeof value !== 'object') return
  if (Array.isArray(value)) return value.slice(0, 5).forEach((entry) => harvest(entry, path, depth + 1))
  for (const [key, entry] of Object.entries(value)) {
    if (key === 'id') keep(path, entry)
    else if (/Id$/.test(key)) keep(key, entry)
    else harvest(entry, path, depth + 1)
  }
}

/** The addresses of a route: each parameter filled with at most `most` ids; null when an id is not known (yet). */
function addressesOf(path: string, most = 2): string[] | null {
  let urls = [path]
  if (path.includes(':recordType')) {
    const records: readonly (readonly [string, string])[] = [...orders.map((order) => ['SalesOrder', order] as const), ...requests.map((request) => ['PortalOrderRequest', request] as const), ['Party', w.id('party:P1')]]
    urls = records.map(([type, id]) => path.replace(':recordType', type).replace(':recordId', id))
  }
  for (const [, name] of path.matchAll(/:(\w+)/g)) {
    if (name === 'recordType' || (name === 'recordId' && path.includes(':recordType'))) continue
    const list = path.slice(0, path.indexOf(`/:${name}`))
    const ids = [...(known.get(name!) ?? []), ...(known.get(list) ?? [])].slice(0, name === 'orderId' || name === 'salesOrderId' ? orders.length : most)
    if (ids.length === 0) return null
    urls = urls.flatMap((url) => ids.map((id) => url.replace(`:${name}`, id)))
  }
  return [...new Set(urls)]
}

/** The questions a read may ask for: called bare, else with the place, the record or the word it wants. */
const questions = (): string[] => {
  const company = `companyId=${w.id('company:A')}`
  const site = `siteId=${w.id('site:A1')}`
  const record = `recordType=SalesOrder&recordId=${orders[0]}`
  return ['', company, site, `${company}&${site}`, record, `${company}&${record}`, `q=${WORD}`, `q=${WORD}&type=Message&limit=50`, 'side=CUSTOMER', `partyId=${w.id('party:P1')}`, `${company}&partyId=${w.id('party:P1')}`]
}

async function read(who: Person, url: string): Promise<{ status: number; text: string; body: unknown }> {
  const answer = await call(who.browser, 'GET', url)
  return { status: answer.status, text: JSON.stringify(answer.body ?? null), body: answer.body }
}
/** Runs a few at a time: the order of the answers does not matter. */
async function each<T>(items: readonly T[], run: (item: T) => Promise<void>, atOnce = 6): Promise<void> {
  const queue = [...items]
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item)
  }))
}
const said = (url: string, text: string): boolean => {
  // A search says back what was asked: the reader's own typing is no word of the order.
  if (!url.includes(`q=${WORD}`)) return text.includes(WORD)
  return text.replaceAll(`"${WORD}"`, '""').includes(WORD)
}

beforeAll(async () => {
  useErrorTracker(createErrorTracker({ sink: { kind: 'fake', send: (report) => void unexpected.push(report) }, source: 'api' }))
  w = await startWorld()
  w.h.clock.set(new Date())
  indexers = await searchIndexers()
  handlers = everyHandler(indexers)
  settle = settler(w, handlers)
  owner = await person(w, 'owner', 'owner')
  await indexNewTenants({ database: w.h.database, indexers, log: QUIET })
  await settle()
}, 1_200_000)

afterAll(async () => {
  useErrorTracker(undefined)
  await w?.close()
}, 60_000)

describe('the words of an order, over every office read', { timeout: 900_000 }, () => {
  it('W1 the owner writes into the conversations of two orders of one customer', async () => {
    orders.push(w.id('sales:SO1'), w.id('production:sales-order:SO-0002'))
    for (const [index, order] of orders.entries()) {
      const note = await ok(owner, 'POST', `/threads/SalesOrder/${order}/notes`, { body: `${WORD} note ${index}: made-up words about the lining.` }, 201)
      await ok(owner, 'PUT', `/threads/SalesOrder/${order}/pins/${note.message.id}`)
      await ok(owner, 'POST', `/threads/SalesOrder/${order}/emails`, { to: ['buyer.p1@example.com'], subject: `${WORD} subject ${index}`, body: `${WORD} mail ${index}: made-up words about the date.` }, 201)
      // What the customer wrote last (the lists of what waits for an answer show it).
      await command(callerFor(w.h.database, systemContext(w.tenant.id, `order-words-${index}`)), { name: 'test.customerWrites', input: { order } }, async (tools) => {
        const { thread } = await ensureThread(tools, { type: 'SalesOrder', id: order }, null)
        return { id: (await writeMessage(tools, thread, { direction: 'INBOUND', channel: 'PORTAL', author: { kind: 'PARTY', id: null, name: 'Made-up Buyer' }, bodyText: `${WORD} answer ${index}: made-up words of the customer.` })).id }
      })
    }
    // A request of the same customer that is no order yet.
    const [request] = await admin<{ id: string }>(w, `SELECT id::text AS id FROM "PortalOrderRequest" WHERE "partyId" = $1 AND status <> 'DRAFT' ORDER BY id LIMIT 1`, [w.id('party:P1')])
    expect(request, 'the seeds hold a sent request of this customer').toBeDefined()
    requests.push(request!.id)
    await ok(owner, 'POST', `/threads/PortalOrderRequest/${request!.id}/notes`, { body: `${WORD} request: made-up words about the first idea.` }, 201)
    keep('requestId', request!.id)
    await settle()
    keep('partyId', w.id('party:P1'))
    keep('companyId', w.id('company:A'))
    keep('siteId', w.id('site:A1'))
    for (const order of orders) for (const name of ['orderId', 'salesOrderId']) keep(name, order)
    const of = async (name: string, sql: string) => (await admin<{ id: string }>(w, sql, [orders])).forEach((row) => keep(name, row.id))
    await of('workOrderId', `SELECT DISTINCT c."workOrderId"::text AS id FROM "WorkOrderSize" c JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE l."orderId" = ANY($1::uuid[]) LIMIT 2`)
    await of('shipmentId', `SELECT id::text AS id FROM "Shipment" WHERE "salesOrderId" = ANY($1::uuid[]) LIMIT 2`)
    await of('quoteId', `SELECT v."quoteId"::text AS id FROM "SalesOrder" o JOIN "QuoteVersion" v ON v.id = o."quoteVersionId" WHERE o.id = ANY($1::uuid[]) LIMIT 2`)
    await of('invoiceId', `SELECT DISTINCT i."invoiceId"::text AS id FROM "InvoiceLine" i JOIN "SalesOrderLine" l ON l.id = i."salesOrderLineId" WHERE l."orderId" = ANY($1::uuid[]) LIMIT 2`)
  })

  it('W2 every office read is called as the owner: these carry an order’s words', async () => {
    const routes = w.h.app.factoryRouteManifest
      .routes()
      .filter(([key, entry]) => key.startsWith('GET ') && entry.audiences !== 'public' && (entry.audiences as readonly string[]).includes('office') && !NOT_SWEPT[key])
      .map(([key]) => key)
    const seen = async (key: string, url: string): Promise<number> => {
      const answer = await read(owner, url)
      if (answer.status === 200) harvest(answer.body, key.slice(4))
      if (said(url, answer.text)) carriers.set(key, [...(carriers.get(key) ?? []), url])
      return answer.status
    }
    const visit = async (key: string): Promise<void> => {
      const paths = addressesOf(key.slice(4))
      if (!paths) return void notReached.push(key)
      let answered = 0
      for (const path of paths) {
        for (const question of questions()) {
          const status = await seen(key, question === '' ? path : `${path}?${question}`)
          if (status === 200) answered += 1
          // A read that answers bare needs no other question, but the search and the lists that take a record or a word.
          if (status === 200 && question === '' && !/search|files|threads|tasks|audit|exports|inbox|mail/.test(key)) break
          if (status === 403 || status === 404) break
        }
      }
      if (answered === 0) notReached.push(key)
    }
    // The lists first (they name the ids the rest needs), then what is under them, one level deeper each time.
    const depth = (key: string) => (key.match(/:/g) ?? []).length
    for (const level of [...new Set(routes.map(depth))].sort((a, b) => a - b)) await each(routes.filter((key) => depth(key) === level), visit)
    console.log(`office reads: ${routes.length}; carry an order's words: ${carriers.size}; no answer for the owner in this world: ${notReached.length}`)
    console.log([...carriers].map(([key, urls]) => `  ${key} (${urls.length})`).sort().join('\n'))
    // Said, not failed: what the owner got no answer from in this world. A read of messages among them needs its record above.
    console.log(`no answer in this world, so not proven here:\n  ${notReached.sort().join('\n  ')}`)
    // Most reads answer: a sweep that reaches ever fewer proves ever less.
    expect(notReached.length).toBeLessThan(routes.length / 3)
    for (const key of MUST_CARRY) expect([...carriers.keys()], key).toContain(key)
  })

  it('W3 whoever may not see the orders reads none of their words there', async () => {
    // Every ready-made office role that reads conversations and sees no orders, and a designer nobody put on these orders.
    const roles = SYSTEM_ROLE_TEMPLATES.filter((template) => template.audience === 'office' && template.permissions.includes('threads.read') && !template.permissions.includes('orders.view')).map((template) => template.key)
    expect(roles).toEqual(expect.arrayContaining(['quality_inspector', 'buyer', 'designer']))
    const leaks: string[] = []
    const asked: Record<string, number> = {}
    for (const role of roles) {
      const reader = await person(w, `reader${role.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase())}`, role)
      // The designer has the widest contact with this customer there is (writes, every order, no end) and is on none of these orders.
      if (role === 'designer') {
        await admin(w, `INSERT INTO "DesignerContact" (id, "tenantId", "partyId", "userId", step, until, "actId", "createdById") VALUES ($1, $2, $3, $4, 'WRITE', 'NO_END', $5, $6)`, [newId(), w.tenant.id, w.id('party:P1'), reader.id, newId(), owner.id])
        designer = reader
      }
      await each([...carriers].flatMap(([key, urls]) => urls.map((url) => [key, url] as const)), async ([key, url]) => {
        const answer = await read(reader, url)
        asked[`${role} ${answer.status}`] = (asked[`${role} ${answer.status}`] ?? 0) + 1
        if (said(url, answer.text)) leaks.push(`${role} reads an order's words at ${key}: ${url} (${answer.status})`)
      })
      // Their own reads too: a list may hold for them what the owner's does not.
      for (const type of ORDER_THREAD_TYPES) expect((await read(reader, `/threads/${type}/${orders[0]}`)).text, `${role} ${type}`).not.toContain(WORD)
    }
    console.log(JSON.stringify(asked))
    expect(leaks).toEqual([])
  })

  it('W4 the control: once the designer is on one of the orders, they read the words there, and still none of the other order', async () => {
    await admin(w, `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, "createdById") VALUES ($1, $2, 'SalesOrder', $3, $4, 'ADDED', $5)`, [newId(), w.tenant.id, orders[0], designer.id, owner.id])
    const [on, off] = [await read(designer, `/threads/SalesOrder/${orders[0]}`), await read(designer, `/threads/SalesOrder/${orders[1]}`)]
    expect([on.status, on.text.includes(`${WORD} note 0`), off.status, off.text.includes(WORD)]).toEqual([200, true, 404, false])
    for (const url of new Set([...carriers.values()].flat())) expect((await read(designer, url)).text, url).not.toMatch(new RegExp(`${WORD} (note|answer|mail|subject) 1`))
  })

  it('Z no route answered 500 during the sweep', async () => {
    expect(unexpected.map((report) => `${report.context.method} ${report.context.route}: ${report.name}: ${report.message}`)).toEqual([])
  })
})
