import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import { routesFiles } from '../../core/autoload'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { useAbuseGuard } from '../abuse/guard'
import { usePortalOptions } from '../auth/portal/service'
import { freshGuard } from '../auth/portal/testing/portal'
import { addUser, Browser, enrolTotp, startHarness, type Answer, type Harness } from '../auth/sessions/testing/harness'
import { adminOf, fileOf, groupOf, idOf, onOrder, planted, pooled, portalAs, postedByPortal, s3World, written, type S3World } from './chat/testing/s3-world'

/**
 * THE DESIGNER'S WALL through the real app, the real sign-ins and row-level security (factory-domain threads/designer/contact): a factory
 * designer works for the office and has no contact with a customer — by no door — while the office, the floor's asks and the pictures of
 * their orders stay as they were. The designer here holds the ready-made role, signed in with a password; they were put on ONE order of
 * customer A by the office, given to the customer ("Factory people"), named its Factory designer, and added to one of its groups: none of
 * that opens a word.
 *
 *   WAYS     each door between a designer and a customer, tried from the designer's side and from the customer's
 *   KEEPS    what stays: the order, its pictures, the office's notes; the office itself is never locked out
 *   SWEEP    EVERY route a designer may call and read (all manifests; an address or a query filled with customer A's own records): no answer
 *            holds an e-mail address or a phone number of the customer's people, a word the customer and the office share, or a sum the
 *            office typed on the order (they hold no price right). A route added later is swept by itself.
 *
 * The other doors have their own tests: the approval and its link (platform/approvals-out), the ask of the customer and the named slot
 * (modules/sales/portal-orders/designer-help, ./partner/designer-ask, platform/auth/partners/designer, modules/sales/orders/on-the-order,
 * designer-scope, modules/sales/design-desk), a question of the floor (modules/sales/orders/owr-walk-gaps), a file the customer asked for
 * (modules/sales/customer-file-asks), @ (./chat/mentions). Every name is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs platform/threads/designer-wall`.
 */

type Json = Record<string, any>
const NS = 'desw'
/** Words the customer and the office share: a designer never reads one of them. */
const SHARED = { order: 'WALLWORDS-ORDER the logo is 8 cm', reply: 'WALLWORDS-REPLY we send it tomorrow', general: 'WALLWORDS-GENERAL call me about the new season', group: 'WALLWORDS-GROUP sizes for the team', sent: 'WALLWORDS-SENT please hurry' }
const OFFICE_NOTE = 'OFFICEWORDS draw the back like last year'
/** A sum typed on an office note (its own field): a designer holds no price right, so no card, search hit, list line or answer holds it. */
const SUM = { value: 987_654, shown: /987[.,  ]?654|9[.,  ]?876[.,]54/ }
/** A way to reach a person of the customer, planted where the seeds hold none. */
const REACH = { email: 'reach.me.personally@brand-a.example', phone: '+39 347 000 1122' }

let h: Harness
let world: S3World
let designer: Browser
let designerId = ''
let buyer: Browser
const R = { order: '', other: '', sent: '', group: '', photo: '', voice: '', secret: '', note: '' }
let serial = 0

const admin = <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => adminOf(h)<T>(sql, values)
const key = () => ({ headers: { 'idempotency-key': `${NS}-${++serial}-${newId()}` } })
const refusal = (answer: Answer): string[] => ((answer.body as Json)?.error?.issues ?? []).map((issue: Json) => issue.path)
const text = (value: unknown): string => JSON.stringify(value)
const messagesOn = async (recordId: string) => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1`, [recordId]))[0]!.n

beforeAll(async () => {
  h = await startHarness('designer_wall')
  h.clock.set(new Date())
  freshGuard(h)
  world = await s3World(h, NS)
  buyer = await portalAs(h, world, world.people.buyer)
  R.order = await idOf(h, world, 'SalesOrder', 'SEED-SO-0001')
  R.other = await idOf(h, world, 'SalesOrder', 'SEED-SO-0003')
  R.sent = await idOf(h, world, 'PortalOrderRequest', 'SEED-RQ-0001')
  // The designer: the ready-made role, a real password.
  const user = await addUser(h, { id: world.tenantId, slug: NS, companies: [{ id: world.companyA, code: world.companyCode }] }, { email: `dora.designer.${NS}@seed-a.example.com`, role: 'designer' })
  designerId = user.id
  designer = new Browser(h.app)
  expect((await designer.signIn(NS, user.email, user.password)).status).toBe(200)
  // On ONE order by the office; given to the customer; its named designer; in one of its groups.
  await onOrder(h, world, 'SalesOrder', R.order, designerId)
  await pooled(h, world, world.p1, designerId)
  await planted(h, [{ sql: `INSERT INTO "PortalSettings" (id, "tenantId", "partyId", "portalOn", "factoryDesignerId", "createdAt", "updatedAt") VALUES ($1, $2, $1, true, $3, now(), now()) ON CONFLICT (id) DO UPDATE SET "factoryDesignerId" = $3`, values: [world.p1, world.tenantId, designerId] }])
  R.group = await groupOf(h, world, world.p1, 'Team 2027', world.office.owner, [designerId, world.people.buyer.id])
  // The office's note, then what the customer and the office say to each other — on the order, in the general chat, in the group, on a sent order.
  R.note = (await written(h, world, { type: 'SalesOrder', id: R.order }, { bodyText: OFFICE_NOTE })).messageId
  await written(h, world, { type: 'SalesOrder', id: R.order }, { bodyText: 'OFFICEWORDS the price we agreed is on this note', amount: { value: SUM.value, currency: 'EUR' } })
  const reply = await written(h, world, { type: 'SalesOrder', id: R.order }, { bodyText: SHARED.reply, direction: 'OUTBOUND', channel: 'PORTAL' })
  R.secret = await postedByPortal(h, world, reply.threadId, world.p1, world.people.buyer, SHARED.order)
  for (const [type, id, words] of [['Party', world.p1, SHARED.general], ['ChatGroup', R.group, SHARED.group], ['PortalOrderRequest', R.sent, SHARED.sent]] as const) {
    const thread = await written(h, world, { type, id }, { bodyText: `${words} (the office)`, direction: 'OUTBOUND', channel: 'PORTAL' })
    await postedByPortal(h, world, thread.threadId, world.p1, world.people.buyer, words)
  }
  R.photo = await fileOf(h, world, { type: 'SalesOrder', id: R.order }, { kind: 'PHOTO', name: 'Made-up mockup.jpg', partyId: world.p1 })
  R.voice = await fileOf(h, world, { type: 'SalesOrder', id: R.order }, { kind: 'AUDIO', name: 'Made-up voice.webm', partyId: world.p1 })
  await planted(h, [
    { sql: `UPDATE "PartyContact" SET email = $2, phone = $3 WHERE id = (SELECT id FROM "PartyContact" WHERE "partyId" = $1 ORDER BY id LIMIT 1)`, values: [world.p1, REACH.email, REACH.phone] },
  ])
}, 900_000)

beforeEach(() => freshGuard(h))

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('WAYS: from the designer to the customer', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the general chat of a customer: not in the list, not opened, not answered — of any customer', async () => {
    const list = await designer.get('/chat/conversations?tab=ALL&limit=50')
    expect(list.status, text(list.body)).toBe(200)
    expect((list.body.rows as Json[]).filter((row) => row.key.recordType === 'Party')).toEqual([])
    for (const partyId of [world.p1, world.p3]) {
      const before = await messagesOn(partyId)
      expect((await designer.get(`/threads/Party/${partyId}`)).status).toBe(404)
      expect((await designer.get(`/chat/threads/Party/${partyId}/people`)).status).toBe(404)
      expect((await designer.get(`/chat/threads/Party/${partyId}/media?kind=PHOTO`)).status).toBe(404)
      for (const door of ['replies', 'notes']) expect((await designer.post(`/threads/Party/${partyId}/${door}`, { body: 'Made-up: hello from the designer' }, key())).status, door).toBe(404)
      expect(await messagesOn(partyId)).toBe(before)
    }
  })

  it("the order's chat: the office's words alone; a word to the customer is refused before anything is written, a note to the office is not", async () => {
    const read = await designer.get(`/threads/SalesOrder/${R.order}?limit=200`)
    expect(read.status, text(read.body)).toBe(200)
    expect(read.body.contact).toBe('NONE')
    expect(text(read.body)).toContain(OFFICE_NOTE)
    expect(text(read.body)).not.toContain('WALLWORDS')
    expect((read.body.messages as Json[]).map((message) => message.id)).not.toContain(R.secret)
    const before = await messagesOn(R.order)
    const refused = await designer.post(`/threads/SalesOrder/${R.order}/replies`, { body: 'Made-up: write to me directly' }, key())
    expect(refused.status, text(refused.body)).toBe(403)
    expect(refusal(refused)).toEqual(['refusal/DESIGNER_ONLY_OFFICE'])
    // A quote of the customer's words is as unknown as a wrong id: a note never carries them to who may not read them.
    expect((await designer.post(`/threads/SalesOrder/${R.order}/notes`, { body: 'Made-up: see above', replyToMessageId: R.secret }, key())).status).toBe(400)
    expect(await messagesOn(R.order)).toBe(before)
    const note = await designer.post(`/threads/SalesOrder/${R.order}/notes`, { body: 'Made-up: the back is ready' }, key())
    expect(note.status, text(note.body)).toBe(201)
    expect(text((await buyer.get(`/portal/threads/SalesOrder/${R.order}?limit=200`)).body)).not.toContain('the back is ready')
  })

  it('a voice message, a group, a sent order, any other conversation of the customer: nothing goes out, nothing shared is read', async () => {
    const voice = await designer.post(`/chat/threads/SalesOrder/${R.order}/voice`, { originalName: 'voice.webm', contentType: 'audio/webm', sizeBytes: 100, sha256: 'a'.repeat(64), durationSeconds: 3, audience: 'PARTNER' }, key())
    expect(voice.status, text(voice.body)).toBe(403)
    expect(refusal(voice)).toEqual(['refusal/DESIGNER_ONLY_OFFICE'])
    const group = await designer.get(`/threads/ChatGroup/${R.group}?limit=200`)
    expect(text(group.body)).not.toContain('WALLWORDS')
    const others: [string, string][] = [['ChatGroup', R.group], ['PortalOrderRequest', R.sent], ['SalesOrder', R.other]]
    for (const [type, table] of [['Inquiry', 'Inquiry'], ['SampleRound', 'SampleRound'], ['Project', 'Project'], ['Complaint', 'Complaint'], ['ReturnAuthorisation', 'ReturnAuthorisation']] as const) {
      const row = (await admin<{ id: string }>(`SELECT id FROM "${table}" WHERE "partyId" = $1 ORDER BY id LIMIT 1`, [world.p1]))[0]
      if (row) others.push([type, row.id])
    }
    for (const [type, id] of others) {
      const words = `WALLWORDS-OTHER on ${type}`
      if (type !== 'ChatGroup' && type !== 'PortalOrderRequest') await written(h, world, { type, id }, { bodyText: words, direction: 'OUTBOUND', channel: 'PORTAL' })
      const before = await messagesOn(id)
      expect([403, 404], type).toContain((await designer.post(`/threads/${type}/${id}/replies`, { body: 'Made-up: hello' }, key())).status)
      expect(await messagesOn(id), type).toBe(before)
      expect(text((await designer.get(`/threads/${type}/${id}?limit=200`)).body), type).not.toContain('WALLWORDS')
    }
  })

  it('what the customer asks for in words — a file, and why it asks again — is a word to the office, not a fact of the order', async () => {
    const thread = (await admin<{ id: string }>(`SELECT id FROM "Thread" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1`, [R.order]))[0]!.id
    const [again, fact] = [newId(), newId()]
    const quiet = (id: string, eventKey: string, args: Json) => ({
      sql: `INSERT INTO "Message" (id, "tenantId", "threadId", "partyId", direction, audience, channel, "authorKind", "bodyText", "eventKey", "eventArgs", at, "createdAt")
            VALUES ($1, $2, $3, $4, 'OUTBOUND', 'PARTNER', 'PORTAL', 'SYSTEM', 'Made-up line.', $5, $6::jsonb, now(), now())`,
      values: [id, world.tenantId, thread, world.p1, eventKey, JSON.stringify(args)],
    })
    await planted(h, [quiet(again, 'quiet.fileAskedAgain', { by: 'CUSTOMER', what: 'WALLWORDS-ASK the back', why: 'WALLWORDS-WHY too dark' }), quiet(fact, 'quiet.promiseSet', { by: 'FACTORY', day: '2027-02-01' })])
    const read = await designer.get(`/threads/SalesOrder/${R.order}?limit=200`)
    const ids = (read.body.messages as Json[]).map((message) => message.id)
    expect(ids).toContain(fact)
    expect(ids).not.toContain(again)
    expect(text(read.body)).not.toContain('WALLWORDS')
  })

  it('a sum on an office note: the note is read, the sum is not — in the chat, the search, the list, the timeline', async () => {
    for (const url of [`/threads/SalesOrder/${R.order}?limit=200`, '/chat/search?q=OFFICEWORDS&kind=ALL&limit=50', '/search?q=OFFICEWORDS', '/chat/conversations?tab=ALL&limit=50', `/threads/SalesOrder/${R.order}/timeline`]) {
      const answer = await designer.get(url)
      expect(answer.status, `${url} ${text(answer.body)}`).toBe(200)
      expect(text(answer.body), url).not.toMatch(SUM.shown)
    }
    expect(text((await designer.get(`/threads/SalesOrder/${R.order}?limit=200`)).body)).toContain('the price we agreed is on this note')
  })

  it('search, the chat list, the counts, the media and the pins say nothing of what the customer wrote', async () => {
    const pinned = await (async () => {
      const thread = (await admin<{ id: string }>(`SELECT id FROM "Thread" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1`, [R.order]))[0]!.id
      await planted(h, [{ sql: `INSERT INTO "ThreadPin" (id, "tenantId", "threadId", "messageId", "partyId", key, "pinnedById", "pinnedAt") VALUES ($1, $2, $3, $4, $6, $7, $5, now())`, values: [newId(), world.tenantId, thread, R.secret, world.office.owner, world.p1, `pin:${thread}:${R.secret}`] }])
      return thread
    })()
    expect(pinned).toBeTruthy()
    for (const url of ['/chat/search?q=WALLWORDS&kind=ALL&limit=50', '/search?q=WALLWORDS', '/chat/conversations?tab=ALL&limit=50', '/chat/count', `/threads/SalesOrder/${R.order}/pins`, `/chat/threads/SalesOrder/${R.order}/media?kind=PHOTO`, `/threads/SalesOrder/${R.order}/timeline`, `/threads/SalesOrder/${R.order}/emails`, '/threads/waiting']) {
      const answer = await designer.get(url)
      expect(answer.status, `${url} ${text(answer.body)}`).toBeLessThan(500)
      expect(text(answer.body), url).not.toContain('WALLWORDS')
      expect(text(answer.body), url).not.toContain(R.secret)
    }
    const unread = await designer.post('/threads/unread', { records: [{ recordType: 'SalesOrder', recordId: R.order }, { recordType: 'Party', recordId: world.p1 }] })
    expect(text(unread.body)).not.toContain(R.secret)
    // The voice of the customer is its words: as unknown as a wrong id. The picture of the order is the work.
    expect((await designer.get(`/files/${R.voice}`)).status).toBe(404)
    const files = await designer.get(`/files?recordType=SalesOrder&recordId=${R.order}`)
    expect(text(files.body)).not.toContain(R.voice)
    expect(text(files.body)).toContain(R.photo)
  })
})

describe('WAYS: from the customer to the designer', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the customer finds no designer: not by name, not to pick, not to add, not to take out', async () => {
    const name = (await admin<{ displayName: string }>('SELECT "displayName" FROM "User" WHERE id = $1', [designerId]))[0]!.displayName
    for (const url of ['/portal/factory-designer', '/portal/factory-people', '/portal/chat/pick-list', `/portal/chat/threads/SalesOrder/${R.order}/people`, `/portal/chat/threads/Party/${world.p1}/people`, `/portal/threads/SalesOrder/${R.order}?limit=200`, `/portal/chat/threads/ChatGroup/${R.group}/people`]) {
      const answer = await buyer.get(url)
      expect(answer.status, `${url} ${text(answer.body)}`).toBeLessThan(500)
      expect(text(answer.body), url).not.toContain(name)
      expect(text(answer.body), url).not.toContain(designerId)
    }
    const people = `/portal/chat/threads/SalesOrder/${R.order}/people`
    const before = await admin(`SELECT "userId" FROM "RecordFollower" WHERE "recordId" = ANY($1::uuid[]) ORDER BY "userId"`, [[R.order, R.other]])
    for (const answer of [await buyer.post(people, { userId: designerId }, key()), await buyer.send('DELETE', `${people}/${designerId}`, undefined, key()), await buyer.post(`/portal/chat/threads/SalesOrder/${R.other}/people`, { userId: designerId }, key()), await buyer.post('/portal/chat/groups', { name: 'Only us two', people: [designerId] }, key())]) {
      expect(answer.status, text(answer.body)).toBeGreaterThanOrEqual(400)
      expect(answer.status, text(answer.body)).toBeLessThan(500)
      expect(text(answer.body)).not.toContain(name)
    }
    expect(await admin(`SELECT "userId" FROM "RecordFollower" WHERE "recordId" = ANY($1::uuid[]) ORDER BY "userId"`, [[R.order, R.other]])).toEqual(before)
    expect(await admin(`SELECT 1 FROM "ChatGroup" WHERE name = 'Only us two'`)).toEqual([])
  })
})

describe('KEEPS: the work, and the office', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the designer opens the order they were given and no other, though they are the customer’s named designer; the desk lists it', async () => {
    expect((await designer.get(`/sales/orders/${R.order}`)).status).toBe(200)
    expect((await designer.get(`/sales/orders/${R.other}`)).status).toBe(403)
    const desk = await designer.get('/design-desk')
    expect(desk.status, text(desk.body)).toBe(200)
    expect((desk.body.asked as Json[]).map((row) => row.id)).toEqual([R.order])
    expect(text(desk.body)).not.toContain('SEED-SO-0003')
  })

  it('the office reads and answers all of it, and learns who of its people has no contact', async () => {
    const thread = await buyer.get(`/portal/threads/SalesOrder/${R.order}?limit=200`)
    expect(text(thread.body)).toContain(SHARED.reply)
    const owner = await addUser(h, { id: world.tenantId, slug: NS, companies: [{ id: world.companyA, code: world.companyCode }] }, { email: `sam.sales.${NS}@seed-a.example.com`, role: 'sales' })
    const sales = new Browser(h.app)
    expect((await sales.signIn(NS, owner.email, owner.password)).status).toBe(200)
    await enrolTotp(h, sales) // a role that asks for two-factor holds nothing without it
    const read = await sales.get(`/threads/SalesOrder/${R.order}?limit=200`)
    expect(read.body.contact).toBeUndefined()
    for (const words of [SHARED.order, SHARED.reply, OFFICE_NOTE]) expect(text(read.body)).toContain(words)
    expect((await sales.post(`/threads/Party/${world.p1}/replies`, { body: 'Made-up: the office answers as always' }, key())).status).toBe(201)
    const people = await sales.get(`/chat/threads/SalesOrder/${R.order}/people`)
    expect((people.body.people as Json[]).find((person) => person.userId === designerId)).toMatchObject({ contact: 'NONE', mentionable: false })
  })
})

// ---- the sweep ------------------------------------------------------------------------------------------------------------------------
interface Swept {
  readonly route: string
  readonly url: string
  readonly status: number
}

/** Every GET an office person with the designer's role may call: the manifests of every routes file of the app. */
async function designerReads(): Promise<string[]> {
  const held = new Set<string>(templateOf('designer')!.permissions as readonly string[])
  const root = fileURLToPath(new URL('../..', import.meta.url))
  const out: string[] = []
  for (const file of routesFiles(root)) {
    const manifestFile = join(dirname(file), 'manifest.ts')
    if (!existsSync(manifestFile)) continue
    const { manifest } = (await import(pathToFileURL(manifestFile).href)) as { manifest?: Record<string, Json> }
    for (const [route, entry] of Object.entries(manifest ?? {})) {
      if (!route.startsWith('GET ') || !Array.isArray(entry.audiences) || !entry.audiences.includes('office')) continue
      const needs = [entry.permission, ...(entry.permissions ?? []), ...(entry.anyOf ?? [])].flat().filter(Boolean) as string[]
      if (needs.some((permission) => held.has(permission) || permission === 'signed-in' || permission === 'none')) out.push(route.slice(4))
    }
  }
  return out.sort()
}

describe('SWEEP: no way to a person of the customer in any answer', { timeout: 30 * 60_000 }, () => {
  /** The records a `recordType` / `recordId` pair names, all of customer A. */
  const RECORDS = (): [string, string][] => [['SalesOrder', R.order], ['Party', world.p1], ['PortalOrderRequest', R.sent], ['ChatGroup', R.group]]
  /** Parameters whose table is not their name. */
  const TABLES: Readonly<Record<string, string>> = { orderId: 'SalesOrder', salesOrderId: 'SalesOrder', customerId: 'Party', partyId: 'Party', requestId: 'PortalOrderRequest', fileId: 'StoredFile', contactId: 'PartyContact', addressId: 'PartyAddress', lineId: 'SalesOrderLine', roundId: 'SampleRound', companyId: 'Company', siteId: 'Site', userId: 'User', styleId: 'Style', revisionId: 'StyleRevision' }
  let tables = new Map<string, Set<string>>()
  const found = new Map<string, string[]>()

  /** Up to two ids of customer A's own rows for a parameter (`xxxId`): the table of its name, else the shortest table that ends with it. */
  async function idsFor(param: string): Promise<string[]> {
    if (param === 'orderId' || param === 'salesOrderId') return [R.order]
    if (param === 'partyId' || param === 'customerId') return [world.p1]
    if (param === 'personKey') return [`u:${world.people.buyer.id}`]
    const known = found.get(param)
    if (known) return known
    const word = param.replace(/Id$/, '')
    const pascal = word.charAt(0).toUpperCase() + word.slice(1)
    const table = TABLES[param] ?? (tables.has(pascal) ? pascal : [...tables.keys()].filter((name) => name.endsWith(pascal)).sort((a, b) => a.length - b.length)[0])
    let ids: string[] = []
    if (table && tables.get(table)?.has('id')) {
      const columns = tables.get(table)!
      const where = columns.has('partyId') ? ` ORDER BY ("partyId" = '${world.p1}') DESC NULLS LAST, id` : ' ORDER BY id'
      ids = (await admin<{ id: string }>(`SELECT id::text AS id FROM "${table}"${columns.has('tenantId') ? ` WHERE "tenantId" = '${world.tenantId}'` : ''}${where} LIMIT 2`)).map((row) => row.id)
    }
    if (ids.length === 0) ids = [newId()]
    found.set(param, ids)
    return ids
  }

  /** The address with its parameters filled, every pick on its own. */
  async function addresses(route: string): Promise<string[]> {
    const params = [...route.matchAll(/:([A-Za-z]+)/g)].map((match) => match[1]!)
    let urls = [route]
    if (params.includes('recordType') && params.includes('recordId')) urls = RECORDS().map(([type, id]) => route.replace(':recordType', type).replace(':recordId', id))
    for (const param of params) {
      const next: string[] = []
      for (const url of urls) {
        if (!url.includes(`:${param}`)) next.push(url)
        else for (const id of await idsFor(param)) next.push(url.replace(`:${param}`, encodeURIComponent(id)))
      }
      urls = [...new Set(next)]
    }
    return urls.slice(0, 6)
  }

  /** GET, and when the answer says which query it needs, once more with it (customer A's records; the first word an enumeration offers). */
  async function read(url: string): Promise<{ readonly url: string; readonly answer: Answer }> {
    let at = url
    let answer = await designer.get(at)
    for (let turn = 0; turn < 3 && answer.status === 400; turn += 1) {
      const issues = ((answer.body as Json)?.error?.issues ?? []) as { path: string; message: string }[]
      const missing = issues.filter((issue) => /^querystring[./]/.test(issue.path))
      if (missing.length === 0) break
      const query = new URLSearchParams(at.split('?')[1] ?? '')
      for (const issue of missing) {
        const name = issue.path.replace(/^querystring[./]/, '').split(/[./]/)[0]!
        const offered = /"([^"]+)"/.exec(issue.message)?.[1]
        query.set(name, name === 'recordType' ? 'SalesOrder' : name === 'recordId' ? R.order : /Ids?$/.test(name) ? (await idsFor(name.replace(/Ids$/, 'Id')))[0]! : offered ?? (/^(q|query)$/.test(name) ? 'Seed' : /from|to|day|date|on$/i.test(name) ? new Date().toISOString().slice(0, 10) : '10'))
      }
      at = `${url.split('?')[0]}?${query.toString()}`
      answer = await designer.get(at)
    }
    return { url: at, answer }
  }

  it('every read of a designer: no e-mail, no phone of the customer’s people, no shared word, no sum', async () => {
    for (const row of await admin<{ table: string; column: string }>(`SELECT table_name AS "table", column_name AS "column" FROM information_schema.columns WHERE table_schema = 'public'`)) {
      if (!tables.has(row.table)) tables.set(row.table, new Set())
      tables.get(row.table)!.add(row.column)
    }
    // What reaches a person of customer A: every e-mail, phone, certified mail and web address the database keeps of it and of its people.
    const reach = new Set<string>([REACH.email, REACH.phone])
    for (const [table, columns] of tables) {
      if (!/^(Party|User$|Portal)/.test(table) || !(columns.has('partyId') || table === 'Party')) continue
      for (const column of [...columns].filter((name) => /email|phone|^pec$|website/i.test(name))) {
        const rows = await admin<{ value: unknown }>(`SELECT DISTINCT "${column}" AS value FROM "${table}" WHERE "${table === 'Party' ? 'id' : 'partyId'}" = $1 AND "${column}" IS NOT NULL`, [world.p1])
        for (const { value } of rows) if (typeof value === 'string' && value.trim().length > 6) reach.add(value.trim())
      }
    }
    expect(reach.size).toBeGreaterThan(2)
    const swept: Swept[] = []
    const leaks: string[] = []
    for (const route of await designerReads()) {
      if (route === '/live' || route.startsWith('/live/')) continue // a stream, never one answer
      for (const url of await addresses(route)) {
        freshGuard(h)
        const { url: called, answer } = await read(url)
        swept.push({ route, url: called, status: answer.status })
        if (answer.status >= 300) continue
        const body = (typeof answer.body === 'string' ? answer.body : text(answer.body)).toLowerCase()
        for (const word of reach) if (body.includes(word.toLowerCase())) leaks.push(`GET ${called}: ${word}`)
        if (body.includes('wallwords')) leaks.push(`GET ${called}: a word the customer and the office share`)
        if (SUM.shown.test(body)) leaks.push(`GET ${called}: a sum`)
      }
    }
    expect(leaks).toEqual([])
    // The sweep reached real answers, the customer's own card and its order among them (an empty sweep proves nothing).
    const reached = new Set(swept.filter((row) => row.status < 300).map((row) => row.route))
    for (const route of ['/parties/:id', '/parties/:partyId', '/sales/orders/:orderId', '/sales/orders/:id', '/threads/:recordType/:recordId', '/chat/conversations', '/design-desk']) {
      if (swept.some((row) => row.route === route)) expect([...reached], route).toContain(route)
    }
    expect(reached.size, `of ${new Set(swept.map((row) => row.route)).size} routes`).toBeGreaterThan(60)
  })
})
