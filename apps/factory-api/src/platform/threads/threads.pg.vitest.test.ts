import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant } from '@nexus/factory-domain/core/permissions'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { buildApp } from '../../core/app'
import { callerFor, command } from '../../core/command'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { switchOnPerformance } from '../../modules/people/privacy/testing/performance-gate'
import { useThreadRecords, type RecordScope } from './records'
import { attachmentProblems, ensureThread, writeMessage } from './threads'

/**
 * Record threads and the record timeline on the local stack, with the app's real routes: a throwaway PostgreSQL 17
 * database from the migrations, the runtime login through the scoped clients (row-level security and the guard
 * triggers are real), sessions from the test authenticator. `Quote` is a made-up record type with a party (the sales
 * module brings the real one). Run with `node scripts/factory/run-pg-tests.mjs threads`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const tenantA = newId()
const tenantB = newId()
const companyOne = newId()
const companyTwo = newId()
const companyRace = newId()
const companyTimeline = newId()
const companyB = newId()
const siteOne = newId()
const partyOne = newId()
const partyTwo = newId()
const author = newId()
const colleague = newId()
const outsider = newId()
const suspended = newId()
const authorB = newId()
const store = newId()
const quote = newId()
const otherQuote = newId()
const lateQuote = newId()
const floorQuote = newId()

/** The made-up quotes: their company and party (a quote may get its party later). */
const quotes = new Map<string, { companyId: string; partyId: string | null }>([
  [quote, { companyId: companyOne, partyId: partyOne }],
  [otherQuote, { companyId: companyOne, partyId: partyOne }],
  [lateQuote, { companyId: companyOne, partyId: null }],
  [floorQuote, { companyId: companyOne, partyId: partyOne }],
])

const grant = (permissions: Grant['permissions'], companies: Grant['companies'] = 'all'): Grant => ({ permissions, companies, sites: 'all', parties: 'all' })
// Session 6 (N22): a quote's conversation asks quotes.view in the office and the price right on the portal (./records).
const OFFICE_ALL = ['threads.read', 'threads.post', 'threads.manage', 'files.read', 'audit.read', 'quotes.view'] as const
const PARTNER_READ = [grant(['threads.read', 'files.read'])]
const PORTAL_READ = [grant(['threads.read', 'files.read', 'money.price'])]
const SESSIONS: Record<string, SessionContext> = {
  author: { audience: 'office', tenantId: tenantA, actorId: author, grants: [grant(OFFICE_ALL)] },
  reader: { audience: 'office', tenantId: tenantA, actorId: colleague, grants: [grant(['threads.read', 'quotes.view'])] },
  pricey: { audience: 'office', tenantId: tenantA, actorId: colleague, grants: [grant(['threads.read', 'audit.read', 'money.price'])] },
  'company-two': { audience: 'office', tenantId: tenantA, actorId: outsider, grants: [grant(['threads.read', 'threads.post', 'files.read'], [companyTwo])] },
  'author-b': { audience: 'office', tenantId: tenantB, actorId: authorB, grants: [grant(OFFICE_ALL)] },
  'partner-one': { audience: 'partner', tenantId: tenantA, actorId: newId(), partyId: partyOne, grants: PORTAL_READ },
  'partner-two': { audience: 'partner', tenantId: tenantA, actorId: newId(), partyId: partyTwo, grants: PORTAL_READ },
  'link-one': { audience: 'link', tenantId: tenantA, linkId: newId(), partyId: partyOne, record: { type: 'Quote', id: quote }, grants: PARTNER_READ },
  floor: { audience: 'floor', tenantId: tenantA, actorId: newId(), siteId: siteOne, deviceId: newId(), grants: [grant(['threads.read'])] },
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const first = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await admin<T>(sql, values))[0]!
const call = (session: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...headers }, ...(payload === undefined ? {} : { payload: payload as object }) })
const office = (tenantId = tenantA, actorId = author) => callerFor(database, { audience: 'office', tenantId, actorId, grants: [grant(OFFICE_ALL)], requestId: newId() })

async function note(session: string, type: string, id: string, body: Json, headers: Record<string, string> = {}): Promise<Json> {
  const response = await call(session, 'POST', `/threads/${type}/${id}/notes`, body, headers)
  expect(response.statusCode, response.body).toBe(201)
  return response.json()
}
async function thread(session: string, type: string, id: string, query = ''): Promise<Json> {
  const response = await call(session, 'GET', `/threads/${type}/${id}${query}`)
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}
async function timeline(session: string, id: string, query = ''): Promise<Json> {
  const response = await call(session, 'GET', `/threads/Company/${id}/timeline${query}`)
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}

/** An AVAILABLE file of a record, written straight into the table (the files flow is tested in platform/files). */
async function file(recordType: string, recordId: string, sharing: { visibility?: string[]; partyId?: string } = {}, availableAt = new Date()): Promise<string> {
  const id = newId()
  await admin(
    `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256,
       "storeAccountId", "storageKey", status, visibility, "partyId", "availableAt")
     VALUES ($1, $2, $3, $4, $5, 'DOCUMENT', $6, 'application/pdf', 100, $7, $8, $9, 'AVAILABLE', $10::"FileAudience"[], $11, $12)`,
    [
      id,
      tenantA,
      companyOne,
      recordType,
      recordId,
      `Made-up ${id.slice(-4)}.pdf`,
      createHash('sha256').update(id).digest('hex'),
      store,
      `t/${tenantA}/c/${companyOne}/2026/${newId()}`,
      sharing.visibility ?? ['OFFICE'],
      sharing.partyId ?? null,
      availableAt,
    ],
  )
  return id
}

/** A message shared with the party, written through the email steps' seam (OUTBOUND, as the email-out step will). */
async function sendToParty(recordId: string, bodyText: string, attachments: string[] = []): Promise<{ id: string; problems: readonly Issue[] }> {
  try {
    const { result } = await command(office(), { name: 'email.send', input: { recordId, bodyText, attachments } }, async (tools) => {
      const { thread: row } = await ensureThread(tools, { type: 'Quote', id: recordId }, author)
      const problems = await attachmentProblems(tools.tx, tools.context, row, attachments, 'PARTNER')
      if (problems.length > 0) throw new ValidationError('Not sent.', problems)
      const message = await writeMessage(tools, row, { direction: 'OUTBOUND', channel: 'EMAIL', author: { kind: 'USER', id: author, name: 'Ada Author' }, bodyText, attachments })
      return { id: message.id }
    })
    return { id: result.id, problems: [] }
  } catch (error) {
    if (error instanceof ValidationError) return { id: '', problems: error.issues ?? [] }
    throw error
  }
}

beforeAll(async () => {
  db = await migratedDatabase('threads')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 12 } })
  for (const [tenantId, slug, companies] of [
    [tenantA, 'threads-a', [companyOne, companyTwo, companyRace, companyTimeline]],
    [tenantB, 'threads-b', [companyB]],
  ] as const) {
    await admin('INSERT INTO "Tenant" (id, slug, name) VALUES ($1, $2, $2)', [tenantId, slug])
    for (const [index, companyId] of companies.entries()) {
      await admin('INSERT INTO "Company" (id, "tenantId", code, "legalName") VALUES ($1, $2, $3, $3)', [companyId, tenantId, `${slug}-${index}`])
    }
  }
  await admin(`INSERT INTO "Site" (id, "tenantId", "companyId", code, name, kind) VALUES ($1, $2, $3, 'S1', 'Plant one', 'PLANT')`, [siteOne, tenantA, companyOne])
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode) VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE')`, [store, tenantA])
  for (const [id, tenantId, name, status] of [
    [author, tenantA, 'Ada Author', 'ACTIVE'],
    [colleague, tenantA, 'Carlo Colleague', 'ACTIVE'],
    [outsider, tenantA, 'Olga Outsider', 'ACTIVE'],
    [suspended, tenantA, 'Sara Suspended', 'SUSPENDED'],
    [authorB, tenantB, 'Bea Other', 'ACTIVE'],
  ] as const) {
    await admin('INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, $5)', [id, tenantId, `${id.slice(-8)}@example.com`, name, status])
  }
  // A role that reads threads: over every company (author, colleague, suspended), or only company two (outsider).
  const role = newId()
  await admin(`INSERT INTO "Role" (id, "tenantId", key, name, permissions) VALUES ($1, $2, 'custom.thread_reader', 'Thread reader', ARRAY['threads.read'])`, [role, tenantA])
  for (const [userId, all, companies] of [
    [author, true, []],
    [colleague, true, []],
    [suspended, true, []],
    [outsider, false, [companyTwo]],
  ] as const) {
    await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "validFrom") VALUES ($1, $2, $3, $4, $5, $6::uuid[], $7)`, [
      newId(),
      tenantA,
      userId,
      role,
      all,
      companies,
      new Date('2026-01-01T00:00:00Z'),
    ])
  }

  useThreadRecords({
    // A made-up quote is the tenant's when its company is (read in the caller's scope: row-level security decides).
    Quote: async (client, id): Promise<RecordScope | null> => {
      const found = quotes.get(id)
      if (!found || !(await client.company.findUnique({ where: { id: found.companyId }, select: { id: true } }))) return null
      return { companyId: found.companyId, siteId: null, partyId: found.partyId }
    },
  })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    {
      database,
      routesRoot: fileURLToPath(new URL('../..', import.meta.url)),
      authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null),
    },
  )
}, 180_000)

afterAll(async () => {
  useThreadRecords(undefined)
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('one thread per record (COL-001)', () => {
  it('makes one thread when first notes race, and every note lands in it', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, (_, index) => note('author', 'Company', companyRace, { body: `First note ${index}` })))
    expect(new Set(results.map((result) => result.thread.id)).size).toBe(1)
    const { n: threads } = await first<{ n: number }>('SELECT count(*)::int AS n FROM "Thread" WHERE "recordId" = $1', [companyRace])
    const { n: messages } = await first<{ n: number }>('SELECT count(*)::int AS n FROM "Message" WHERE "threadId" = $1', [results[0]!.thread.id])
    const { n: opened } = await first<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action = 'threads.open' AND "recordId" = $1`, [results[0]!.thread.id])
    expect({ threads, messages, opened }).toEqual({ threads: 1, messages: 6, opened: 1 })
    const [row] = await admin('SELECT "companyId", "siteId", "partyId", "replyToken", status FROM "Thread" WHERE "recordId" = $1', [companyRace])
    expect(row).toMatchObject({ companyId: companyRace, siteId: null, partyId: null, status: 'OPEN' })
    expect(row!.replyToken).toMatch(/^[a-z2-7]{26}$/)
  })

  it("takes the record's company and site from the record, and answers an empty panel before the first message", async () => {
    // B-TH-027 / B-TH-028: the office's empty panel also says the reader's reading (none yet) and the head (who answers, what waits).
    expect(await thread('author', 'Site', siteOne)).toEqual({ thread: null, messages: [], nextCursor: null, reading: null, head: { owner: null, waiting: null } })
    const { thread: made, message } = await note('author', 'Site', siteOne, { body: '  Check the press on line 2.\r\n  ' })
    expect(made).toMatchObject({ recordType: 'Site', recordId: siteOne, companyId: companyOne, siteId: siteOne, status: 'OPEN', version: 1 })
    expect(made.lastMessageAt).toBe(message.at)
    expect(message).toMatchObject({ direction: 'INTERNAL_NOTE', audience: 'OFFICE', channel: 'APP', body: 'Check the press on line 2.', author: { kind: 'USER', id: author, name: 'Ada Author' } })
  })

  it('refuses a record type without threads, a record that does not exist, and a note with nothing in it', async () => {
    expect((await call('author', 'GET', `/threads/Gadget/${newId()}`)).statusCode).toBe(404)
    expect((await call('author', 'POST', `/threads/Company/${newId()}/notes`, { body: 'x' })).statusCode).toBe(404)
    const empty = await call('author', 'POST', `/threads/Company/${companyOne}/notes`, { body: ' \n ' })
    expect(empty.statusCode).toBe(400)
    expect(empty.json().error.issues).toMatchObject([{ path: 'body/body', message: 'Write something, or attach a file.' }])
  })

  it('answers a repeated Idempotency-Key with the first note, written once', async () => {
    const headers = { 'idempotency-key': 'thread-note-key-0001' }
    const first = await note('author', 'Company', companyOne, { body: 'Only once' }, headers)
    const again = await note('author', 'Company', companyOne, { body: 'Only once' }, headers)
    expect(again.message.id).toBe(first.message.id)
    expect((await admin(`SELECT id FROM "Message" WHERE "bodyText" = 'Only once'`)).length).toBe(1)
  })
})

describe('internal notes never reach a party (COL-003)', () => {
  let shared: string
  let internal: string

  beforeAll(async () => {
    internal = (await note('author', 'Quote', quote, { body: 'Internal: margin is thin on this one.' })).message.id
    shared = (await sendToParty(quote, 'Here is your quote.')).id
  })

  it('shows the office both, the party only the shared one, through the API', async () => {
    const seenByOffice = await thread('author', 'Quote', quote)
    expect(seenByOffice.thread).toMatchObject({ partyId: partyOne, recordType: 'Quote' })
    expect(seenByOffice.messages.map((message: Json) => message.id)).toEqual([shared, internal])

    for (const session of ['partner-one', 'link-one']) {
      const seen = await thread(session, 'Quote', quote)
      expect(seen.messages.map((message: Json) => message.id), session).toEqual([shared])
      // F1 (end runs 1 and 2): THE face rule of owr-s1-1 step 4 (threads.ts readThread, "on every portal and link read, old messages
      // too"): a message of ours names its writer only when that person is GIVEN to the reader's customer; Ada is not, so the party
      // reads no name (`name: null, hidden: true` — the screen says "The factory"), and her name is nowhere in what it reads.
      expect(seen.messages[0]).toMatchObject({ direction: 'OUTBOUND', audience: 'PARTNER', author: { kind: 'USER', name: null, hidden: true } })
      expect(JSON.stringify(seen), session).not.toContain('Ada Author')
      // Who in the office wrote it, whom a note mentioned and the thread's last activity stay inside.
      expect(seen.messages[0].author).not.toHaveProperty('id')
      expect(seen.messages[0]).not.toHaveProperty('mentions')
      expect(seen.thread).not.toHaveProperty('lastMessageAt')
    }
  })

  it("gives another party, another record's link, the floor and a portal on the timeline nothing", async () => {
    expect(await thread('partner-two', 'Quote', quote)).toEqual({ thread: null, messages: [], nextCursor: null })
    expect((await call('link-one', 'GET', `/threads/Quote/${otherQuote}`)).statusCode).toBe(404)
    expect((await call('floor', 'GET', `/threads/Quote/${quote}`)).statusCode).toBe(403)
    expect((await call('partner-one', 'GET', `/threads/Quote/${quote}/timeline`)).statusCode).toBe(403)
    expect((await call('partner-one', 'POST', `/threads/Quote/${quote}/notes`, { body: 'x' })).statusCode).toBe(403)
  })

  it('holds in the database: the partner role reads no internal note, and a note cannot carry a party', async () => {
    const rows = await database.withScope({ audience: 'partner', tenantId: tenantA, actorId: newId(), partyId: partyOne }, (client) =>
      client.message.findMany({ select: { id: true, direction: true, audience: true } }),
    )
    expect(rows.map((row) => row.id)).toContain(shared)
    expect(rows.every((row) => row.direction !== 'INTERNAL_NOTE' && row.audience === 'PARTNER')).toBe(true)
    // Prisma's default select names the hidden columns (authorId, mentionedUserIds): refused.
    await expect(database.withScope({ audience: 'partner', tenantId: tenantA, actorId: newId(), partyId: partyOne }, (client) => client.message.findMany())).rejects.toThrow(/permission denied/)

    const { id: threadId } = await first<{ id: string }>('SELECT id FROM "Thread" WHERE "recordId" = $1', [quote])
    const insert = (direction: string, audience: string, partyId: string | null) =>
      admin(
        `INSERT INTO "Message" (id, "tenantId", "threadId", "partyId", direction, audience, channel, "authorKind", "bodyText", at)
         VALUES ($1, $2, $3, $4, $5::"MessageDirection", $6::"MessageAudience", 'APP', 'SYSTEM', 'x', now())`,
        [newId(), tenantA, threadId, partyId, direction, audience],
      )
    await expect(insert('INTERNAL_NOTE', 'OFFICE', partyOne)).rejects.toThrow(/names a party exactly when it is shared/)
    await expect(insert('INTERNAL_NOTE', 'PARTNER', partyOne)).rejects.toThrow(/internal notes, and only they, are for the office/)
    await expect(insert('OUTBOUND', 'PARTNER', partyTwo)).rejects.toThrow(/Message_tenantId_threadId_partyId_fkey/)
  })

  it("takes the record's party once it has one, and never another after", async () => {
    await note('author', 'Quote', lateQuote, { body: 'No customer yet.' })
    const refused = await sendToParty(lateQuote, 'Hello?').catch((error: Error) => error)
    expect(refused).toBeInstanceOf(Error)
    expect((refused as Error).message).toMatch(/no customer or supplier/)

    quotes.set(lateQuote, { companyId: companyOne, partyId: partyTwo })
    await sendToParty(lateQuote, 'Now we know you.')
    quotes.set(lateQuote, { companyId: companyOne, partyId: partyOne })
    await sendToParty(lateQuote, 'Still you.')
    const [row] = await admin('SELECT id, "partyId" FROM "Thread" WHERE "recordId" = $1', [lateQuote])
    expect(row!.partyId).toBe(partyTwo)
    expect((await thread('partner-two', 'Quote', lateQuote)).messages.map((message: Json) => message.body)).toEqual(['Still you.', 'Now we know you.'])
    await expect(admin('UPDATE "Thread" SET "partyId" = $1 WHERE id = $2', [partyOne, row!.id])).rejects.toThrow(/set once and never changes/)
  })
})

describe('a note for the floor (B-W2b-F5): the tick belongs to a work order', () => {
  it('refuses the tick on any other record in words, writes nothing, and takes the same note without it', async () => {
    const refused = await call('author', 'POST', `/threads/Quote/${floorQuote}/notes`, { body: 'For the floor, please.', forFloor: true })
    expect(refused.statusCode, refused.body).toBe(400)
    expect(refused.json().error.issues).toMatchObject([{ path: 'body/forFloor', message: 'Only a note on a work order can go to the floor.' }])
    expect((await thread('author', 'Quote', floorQuote)).messages).toEqual([])
    const { message } = await note('author', 'Quote', floorQuote, { body: 'For the office.', forFloor: false })
    expect(message.forFloor).toBe(false)
  })

  it('answers a person who may not write as before, whatever the tick says', async () => {
    expect((await call('reader', 'POST', `/threads/Quote/${floorQuote}/notes`, { body: 'Not mine to write.', forFloor: true })).statusCode).toBe(403)
  })

  it('tells the office, and no party, whether a note went to the floor', async () => {
    await sendToParty(floorQuote, 'Here is your quote.')
    const seen = await thread('author', 'Quote', floorQuote)
    expect(seen.messages.map((message: Json) => message.forFloor)).toEqual([false, false])
    expect((await thread('partner-one', 'Quote', floorQuote)).messages.map((message: Json) => 'forFloor' in message)).toEqual([false])
  })

  it('holds in the seam too: nothing but an internal note of a work order goes to the floor', async () => {
    await expect(
      command(office(), { name: 'threads.postNote', input: { seam: floorQuote } }, async (tools) => {
        const { thread: row } = await ensureThread(tools, { type: 'Quote', id: floorQuote }, author)
        return writeMessage(tools, row, { direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'SYSTEM', id: null, name: null }, bodyText: 'Not for a tablet.', forFloor: true })
      }),
    ).rejects.toThrow(/Only a note on a work order/)
  })
})

describe('attachments (COL-045, COL-050)', () => {
  it('attaches only available files of the same record that the writer may read', async () => {
    const own = await file('Quote', otherQuote)
    const elsewhere = await file('Quote', quote)
    const ok = await note('author', 'Quote', otherQuote, { body: 'See the drawing.', attachments: [own, own] })
    expect(ok.message.attachments.map((attachment: Json) => attachment.id)).toEqual([own])

    const refused = await call('author', 'POST', `/threads/Quote/${otherQuote}/notes`, { body: 'Wrong file', attachments: [elsewhere, newId()] })
    expect(refused.statusCode).toBe(400)
    expect(refused.json().error.issues).toMatchObject([
      { path: 'body/attachments/0', message: 'Only a file of this record can be attached.' },
      { path: 'body/attachments/1', message: 'File not found.' },
    ])
  })

  it('shows each reader only the files it may see', async () => {
    const officeOnly = await file('Quote', quote)
    const portal = await file('Quote', quote, { visibility: ['OFFICE', 'PARTNER'], partyId: partyOne })
    const link = await file('Quote', quote, { visibility: ['OFFICE', 'LINK'], partyId: partyOne })

    // A file the party may not see never goes out with a shared message.
    expect((await sendToParty(quote, 'With the internal file', [officeOnly])).problems).toEqual([{ path: 'body/attachments/0', message: "Share the file with the record's party first.", words: { en: "Share the file with the record's party first.", it: 'Prima condividi il file con il cliente o il fornitore della scheda.' } }])
    const { id } = await sendToParty(quote, 'Your documents.', [portal, link])
    const attachmentsOf = async (session: string) => ((await thread(session, 'Quote', quote)).messages as Json[]).find((message) => message.id === id)!.attachments.map((attachment: Json) => attachment.id)
    expect(await attachmentsOf('author')).toEqual([portal, link])
    expect(await attachmentsOf('partner-one')).toEqual([portal])
    expect(await attachmentsOf('link-one')).toEqual([link])
    // An office reader without files.read sees the message, not its files.
    expect(await attachmentsOf('reader')).toEqual([])
  })

  // ---- tw-s S.3 (the thread rebuild; B5): "One file you cannot open" is the office's word only.
  it("a link or portal read of GET /threads never says how many files it cannot open; the office's read does", async () => {
    const portal = await file('Quote', quote, { visibility: ['OFFICE', 'PARTNER'], partyId: partyOne })
    const link = await file('Quote', quote, { visibility: ['OFFICE', 'LINK'], partyId: partyOne })
    const sent = await sendToParty(quote, 'Made-up: one file for the portal, one for the link.', [portal, link])
    expect(sent.problems).toEqual([])
    const seen = async (session: string): Promise<Json> => ((await thread(session, 'Quote', quote)).messages as Json[]).find((message) => message.id === sent.id)!
    // Each outside reader sees its own file, and nothing says another one is there.
    const asPortal = await seen('partner-one')
    expect(asPortal.attachments.map((attachment: Json) => attachment.id)).toEqual([portal])
    expect(asPortal).not.toHaveProperty('hiddenAttachments')
    const asLink = await seen('link-one')
    expect(asLink.attachments.map((attachment: Json) => attachment.id)).toEqual([link])
    expect(asLink).not.toHaveProperty('hiddenAttachments')
    // The office: a reader without files.read is told how many it cannot open; the author sees both and is told nothing.
    expect(await seen('reader')).toMatchObject({ attachments: [], hiddenAttachments: 2 })
    expect(await seen('author')).not.toHaveProperty('hiddenAttachments')
  })
  // ---- end tw-s S.3
})

describe('mentions (COL-006) and events', () => {
  it('tells a colleague who can read the thread, with the live event of the panel', async () => {
    const { message, thread: row } = await note('author', 'Company', companyOne, { body: 'Can you check this?', mentions: [colleague, author] })
    expect(message.mentions).toEqual([colleague, author])
    const events = await admin<{ type: string; payload: Json; companyId: string; subject: string }>(
      `SELECT type, payload, "companyId", subject FROM "OutboxEvent" WHERE payload->>'messageId' = $1 ORDER BY type`,
      [message.id],
    )
    // The author mentioning themself is not told.
    expect(events).toEqual([
      // B-SA-002: a company's thread names no customer (every-customer viewers only).
      { type: 'thread.message_posted', companyId: companyOne, subject: companyOne, payload: { threadId: row.id, messageId: message.id, recordType: 'Company', recordId: companyOne, direction: 'INTERNAL_NOTE', audience: 'OFFICE', partyId: null } },
      { type: 'thread.user_mentioned', companyId: companyOne, subject: companyOne, payload: { threadId: row.id, messageId: message.id, recordType: 'Company', recordId: companyOne, userId: colleague, authorId: author } },
    ])
  })

  it('refuses someone who cannot read the thread, who is not active, or who is not a person of the tenant', async () => {
    const response = await call('author', 'POST', `/threads/Company/${companyOne}/notes`, { body: 'Hello', mentions: [outsider, suspended, authorB] })
    expect(response.statusCode).toBe(400)
    expect(response.json().error.issues).toMatchObject([
      { path: 'body/mentions/0', message: "This person cannot read this record's thread." },
      { path: 'body/mentions/1', message: 'Not an active person of this tenant.' },
      { path: 'body/mentions/2', message: 'Not an active person of this tenant.' },
    ])
  })
})

describe('who a note may mention (COL-006; the record panel composer)', () => {
  const people = async (session: string, companyId: string) => call(session, 'GET', `/threads/Company/${companyId}/people`)

  it('lists the active people whose roles read the record, by name, and no address', async () => {
    const one = await people('author', companyOne)
    expect(one.statusCode, one.body).toBe(200)
    // Olga reads company two only, Sara is suspended, Bea is another tenant's.
    expect(one.json()).toEqual({ people: [{ id: author, name: 'Ada Author' }, { id: colleague, name: 'Carlo Colleague' }] })
    const two = await people('author', companyTwo)
    expect(two.json().people.map((person: Json) => person.name)).toEqual(['Ada Author', 'Carlo Colleague', 'Olga Outsider'])
  })

  it('is for people who may write a note on the record', async () => {
    expect((await people('reader', companyOne)).statusCode).toBe(403)
    expect((await people('company-two', companyOne)).statusCode).toBe(404)
    expect((await people('partner-one', companyOne)).statusCode).toBe(403)
    expect((await call('author', 'GET', `/threads/Nothing/${companyOne}/people`)).statusCode).toBe(404)
  })
})

describe('scope, tenant wall and status', () => {
  it("keeps a company-limited person to their company's records", async () => {
    expect((await call('company-two', 'GET', `/threads/Company/${companyOne}`)).statusCode).toBe(404)
    expect((await call('company-two', 'POST', `/threads/Company/${companyOne}/notes`, { body: 'x' })).statusCode).toBe(404)
    expect((await note('company-two', 'Company', companyTwo, { body: 'My own company' })).thread.companyId).toBe(companyTwo)
  })

  it("never shows or writes another tenant's thread", async () => {
    expect((await call('author-b', 'GET', `/threads/Company/${companyOne}`)).statusCode).toBe(404)
    expect((await call('author-b', 'GET', `/threads/Quote/${quote}`)).statusCode).toBe(404)
    expect((await call('author-b', 'POST', `/threads/Company/${companyOne}/notes`, { body: 'x' })).statusCode).toBe(404)
    expect((await call('author-b', 'GET', `/threads/Company/${companyOne}/timeline`)).statusCode).toBe(404)
    const seen = await database.withScope({ audience: 'office', tenantId: tenantB, actorId: authorB }, async (client) => ({
      threads: await client.thread.count(),
      messages: await client.message.count(),
    }))
    expect(seen).toEqual({ threads: 0, messages: 0 })
    // B's own thread is B's: same record id space, its own row.
    expect((await note('author-b', 'Company', companyB, { body: 'Tenant B' })).thread.companyId).toBe(companyB)
  })

  it('closes a thread to new notes and reopens it, with the edit-conflict guard', async () => {
    const { thread: row } = await note('author', 'Company', companyTwo, { body: 'Before closing' })
    const closed = await call('author', 'PUT', `/threads/Company/${companyTwo}/status`, { status: 'CLOSED', version: row.version, reason: 'Order done' })
    expect(closed.statusCode, closed.body).toBe(200)
    expect(closed.json().thread).toMatchObject({ status: 'CLOSED', version: row.version + 1 })
    expect((await call('author', 'POST', `/threads/Company/${companyTwo}/notes`, { body: 'Late' })).json().error.code).toBe('invalid_state')
    expect((await call('author', 'PUT', `/threads/Company/${companyTwo}/status`, { status: 'OPEN', version: row.version })).statusCode).toBe(409)
    expect((await call('reader', 'PUT', `/threads/Company/${companyTwo}/status`, { status: 'OPEN', version: row.version + 1 })).statusCode).toBe(403)
    expect((await call('author', 'PUT', `/threads/Company/${companyTwo}/status`, { status: 'OPEN', version: row.version + 1 })).json().thread.status).toBe('OPEN')
  })
})

describe('append-only messages', () => {
  it('refuses to change or remove a message for the runtime role and for the owner alike', async () => {
    const { id } = await first<{ id: string }>('SELECT id FROM "Message" LIMIT 1')
    await expect(database.withScope({ audience: 'office', tenantId: tenantA, actorId: author }, (client) => client.$executeRawUnsafe('UPDATE "Message" SET "bodyText" = $1 WHERE id = $2::uuid', 'changed', id))).rejects.toThrow(/permission denied/)
    await expect(database.withScope({ audience: 'office', tenantId: tenantA, actorId: author }, (client) => client.$executeRawUnsafe('DELETE FROM "Message" WHERE id = $1::uuid', id))).rejects.toThrow(/permission denied/)
    await expect(admin('UPDATE "Message" SET "bodyText" = $1 WHERE id = $2', ['changed', id])).rejects.toThrow(/append-only/)
    await expect(admin('DELETE FROM "Message" WHERE id = $1', [id])).rejects.toThrow(/append-only/)
    await expect(admin('TRUNCATE "Message" CASCADE')).rejects.toThrow(/append-only/)
  })

  it('keeps a thread: never deleted, its record and reply address never changed', async () => {
    const { id } = await first<{ id: string }>('SELECT id FROM "Thread" WHERE "tenantId" = $1 LIMIT 1', [tenantA])
    await expect(admin('DELETE FROM "Thread" WHERE id = $1', [id])).rejects.toThrow(/never deleted/)
    await expect(
      database.withScope({ audience: 'office', tenantId: tenantA, actorId: author }, (client) =>
        client.$executeRawUnsafe('UPDATE "Thread" SET "recordId" = $1::uuid WHERE id = $2::uuid', newId(), id),
      ),
    ).rejects.toThrow(/never change/)
    await expect(admin(`UPDATE "Thread" SET "replyToken" = 'abcdefghijklmnopqrstuvwxyz' WHERE id = $1`, [id])).rejects.toThrow(/never change/)
  })
})

describe('the record timeline (COL-002)', () => {
  const ids: Record<string, string> = {}
  const audit = (before: unknown, after: unknown) =>
    command(office(), { name: 'companies.update', input: { before, after } }, async ({ audit: record }) => {
      record({ recordType: 'Company', recordId: companyTimeline, companyId: companyTimeline, before, after })
      return null
    })
  const changeIds = async () => (await admin<{ id: string }>(`SELECT id FROM "AuditLog" WHERE "recordId" = $1 ORDER BY id`, [companyTimeline])).map((row) => row.id)

  beforeAll(async () => {
    await audit({ status: 'DRAFT', name: 'Old name' }, { status: 'ACTIVE', name: 'New name' })
    ids.change1 = (await changeIds())[0]!
    ids.note1 = (await note('author', 'Company', companyTimeline, { body: 'First note on the timeline.' })).message.id
    await audit({ unitPrice: markMoney('price', '10.00'), note: 'a' }, { unitPrice: markMoney('price', '12.00'), note: 'b' })
    ids.change2 = (await changeIds())[1]!
    ids.note2 = (await note('author', 'Company', companyTimeline, { body: 'Second note.' })).message.id
    ids.file = await file('Company', companyTimeline, {}, new Date(Date.now() + 3_600_000))
  })

  it('merges changes, messages and files newest first, without the thread\'s own audit rows', async () => {
    const { entries, nextCursor } = await timeline('author', companyTimeline)
    expect(entries.map((entry: Json) => [entry.kind, entry.id])).toEqual([
      ['file', ids.file],
      ['message', ids.note2],
      ['change', ids.change2],
      ['message', ids.note1],
      ['change', ids.change1],
    ])
    expect(nextCursor).toBeNull()
    expect(entries[1]).toMatchObject({ excerpt: 'Second note.', author: { kind: 'USER', id: author, name: 'Ada Author' }, attachmentCount: 0 })
    expect(entries[4]).toMatchObject({ action: 'companies.update', actor: { audience: 'OFFICE', id: author }, status: { from: 'DRAFT', to: 'ACTIVE' }, fields: ['name', 'status'] })
  })

  it('pages with the cursor, nothing lost or shown twice, and filters by kind', async () => {
    const all = (await timeline('author', companyTimeline)).entries.map((entry: Json) => entry.id)
    const paged: string[] = []
    let cursor: string | null = null
    do {
      const page: Json = await timeline('author', companyTimeline, `?limit=2${cursor ? `&cursor=${cursor}` : ''}`)
      paged.push(...page.entries.map((entry: Json) => entry.id))
      cursor = page.nextCursor
    } while (cursor)
    expect(paged).toEqual(all)
    expect((await timeline('author', companyTimeline, '?kinds=message')).entries.map((entry: Json) => entry.id)).toEqual([ids.note2, ids.note1])
    expect((await timeline('author', companyTimeline, '?kinds=change,file')).entries.map((entry: Json) => entry.kind)).toEqual(['file', 'change', 'change'])
    expect((await call('author', 'GET', `/threads/Company/${companyTimeline}/timeline?kinds=gossip`)).statusCode).toBe(400)
    expect((await call('author', 'GET', `/threads/Company/${companyTimeline}/timeline?cursor=nonsense`)).statusCode).toBe(400)
  })

  it('never shows a price to a reader without the price grain, nor values without audit.read', async () => {
    const change = async (session: string) => ((await timeline(session, companyTimeline)).entries as Json[]).find((entry) => entry.id === ids.change2)!
    // audit.read, no grain: the price is neither named nor shown.
    expect(await change('author')).toMatchObject({ fields: ['note'], before: { note: 'a' }, after: { note: 'b' } })
    expect((await change('author')).before).not.toHaveProperty('unitPrice')
    // audit.read and the price grain: named and shown.
    expect(await change('pricey')).toMatchObject({ fields: ['note', 'unitPrice'], before: { unitPrice: '10.00', note: 'a' }, after: { unitPrice: '12.00', note: 'b' } })
    // No audit.read: what changed, never the values; no files.read: no file entry.
    const reader = (await timeline('reader', companyTimeline)).entries as Json[]
    expect(reader.find((entry) => entry.id === ids.change2)).toMatchObject({ fields: ['note'], before: null, after: null, reason: null })
    expect(reader.find((entry) => entry.id === ids.change1)).toMatchObject({ status: { from: 'DRAFT', to: 'ACTIVE' }, before: null })
    expect(reader.some((entry) => entry.kind === 'file')).toBe(false)
  })
})

describe('a floor worker on the timeline stays behind the PERFORMANCE gate (B-W2b-F4)', () => {
  const worker = newId()
  const WORKER_NAME = 'Made-up Floor Person'
  const ids: Record<string, string> = {}
  const change = async (name: string, audience: string, actorId: string, after: unknown) => {
    ids[name] = newId()
    await admin(
      `INSERT INTO "AuditLog" (id, "tenantId", "companyId", "siteId", audience, "actorId", action, "recordType", "recordId", after, "requestId")
       VALUES ($1, $2, $3, $4, $5::"AuditAudience", $6, 'production.madeUp', 'Site', $4, $7::jsonb, $8)`,
      [ids[name], tenantA, companyOne, siteOne, audience, actorId, JSON.stringify(after), newId()],
    )
  }
  const read = async (session: string) => {
    const response = await call(session, 'GET', `/threads/Site/${siteOne}/timeline`)
    expect(response.statusCode, response.body).toBe(200)
    const entries = response.json().entries as Json[]
    return { raw: response.body, entry: (id: string) => entries.find((row) => row.id === id)! }
  }

  beforeAll(async () => {
    await admin(`INSERT INTO "Worker" (id, "tenantId", "companyId", "siteId", "displayName") VALUES ($1, $2, $3, $4, $5)`, [worker, tenantA, companyOne, siteOne, WORKER_NAME])
    await change('floor', 'FLOOR', worker, { workerId: worker, pieces: 3 })
    // A floor note's row is written as the system: only its values say who.
    await change('system', 'SYSTEM', newId(), { nested: [{ workerIds: [worker] }] })
    await change('office', 'OFFICE', author, { note: 'Nobody on the floor.' })
    await change('assigned', 'OFFICE', author, { workerId: worker })
    const { result } = await command(office(), { name: 'production.postFloorNote', input: { siteOne } }, async (tools) => {
      const { thread: row } = await ensureThread(tools, { type: 'Site', id: siteOne }, null)
      const message = await writeMessage(tools, row, { direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'WORKER', id: worker, name: WORKER_NAME }, bodyText: 'Hide marked at the table.', attachments: [] })
      return { id: message.id }
    })
    ids.message = result.id
    ids.officeNote = (await note('author', 'Site', siteOne, { body: 'From the office.' })).message.id
  })

  const closed = async (session: string, values: boolean) => {
    const { raw, entry } = await read(session)
    expect(raw).not.toContain(worker)
    expect(raw).not.toContain(WORKER_NAME)
    expect(entry(ids.floor!)).toMatchObject({ actor: { audience: 'FLOOR', id: null }, actorHidden: true, before: null, after: null, fields: ['pieces', 'workerId'] })
    expect(entry(ids.message!)).toMatchObject({ author: { kind: 'WORKER', id: null, name: null }, authorHidden: true, excerpt: 'Hide marked at the table.' })
    expect(entry(ids.system!)).toMatchObject({ actor: { audience: 'SYSTEM' }, actorHidden: false, after: null })
    expect(entry(ids.assigned!)).toMatchObject({ actor: { audience: 'OFFICE', id: author }, actorHidden: false, after: null })
    // An office user stays as they are: the actor, the note, and the values of a row that names no worker.
    expect(entry(ids.office!)).toMatchObject({ actor: { audience: 'OFFICE', id: author }, actorHidden: false, after: values ? { note: 'Nobody on the floor.' } : null })
    expect(entry(ids.officeNote!)).toMatchObject({ author: { kind: 'USER', id: author, name: 'Ada Author' }, authorHidden: false })
  }

  const threadRead = async (session: string) => {
    const response = await call(session, 'GET', `/threads/Site/${siteOne}`)
    expect(response.statusCode, response.body).toBe(200)
    const messages = response.json().messages as Json[]
    return { raw: response.body, message: (id: string) => messages.find((row) => row.id === id)! }
  }
  const threadClosed = async (session: string) => {
    const { raw, message } = await threadRead(session)
    expect(raw).not.toContain(worker)
    expect(raw).not.toContain(WORKER_NAME)
    expect(message(ids.message!)).toMatchObject({ author: { kind: 'WORKER', id: null, name: null }, authorHidden: true, body: 'Hide marked at the table.' })
    expect(message(ids.officeNote!)).toMatchObject({ author: { kind: 'USER', id: author, name: 'Ada Author' }, authorHidden: false })
  }

  it('the thread read, gate off: a floor note has no id and no name, and says a person wrote it; an office user stays', async () => {
    await threadClosed('reader')
    await threadClosed('author')
  })

  it('the thread read, gate on: the author as it was; gate off again: nothing again', async () => {
    const gateOff = await switchOnPerformance(admin, { tenantId: tenantA, companyId: companyOne, siteId: siteOne, byId: author })
    const { raw, message } = await threadRead('reader')
    expect(raw).toContain(WORKER_NAME)
    expect(message(ids.message!)).toMatchObject({ author: { kind: 'WORKER', id: worker, name: WORKER_NAME }, authorHidden: false })
    await gateOff()
    await threadClosed('reader')
  })

  it('a portal reads no floor note and no flag: the gate is the office\'s', async () => {
    const { messages } = await thread('partner-one', 'Quote', quote)
    expect(messages.length).toBeGreaterThan(0)
    expect(messages.every((row: Json) => !('authorHidden' in row) && !('id' in row.author))).toBe(true)
  })

  it('gate off: no id and no name in the raw answer, with threads.read alone or with audit.read, and the row says a person did it', async () => {
    await closed('reader', false)
    await closed('author', true)
  })

  it('gate on: the read as it was; gate off again: nothing again', async () => {
    const gateOff = await switchOnPerformance(admin, { tenantId: tenantA, companyId: companyOne, siteId: siteOne, byId: author })
    const { raw, entry } = await read('author')
    expect(raw).toContain(WORKER_NAME)
    expect(entry(ids.floor!)).toMatchObject({ actor: { audience: 'FLOOR', id: worker }, actorHidden: false, after: { workerId: worker, pieces: 3 } })
    expect(entry(ids.system!)).toMatchObject({ after: { nested: [{ workerIds: [worker] }] } })
    expect(entry(ids.assigned!)).toMatchObject({ after: { workerId: worker } })
    expect(entry(ids.message!)).toMatchObject({ author: { kind: 'WORKER', id: worker, name: WORKER_NAME }, authorHidden: false })
    // threads.read alone: the actor, never the values (audit.read's).
    const plain = await read('reader')
    expect(plain.entry(ids.floor!)).toMatchObject({ actor: { audience: 'FLOOR', id: worker }, actorHidden: false, after: null })
    await gateOff()
    await closed('author', true)
  })
})

// ---- tw-s S.5 (the thread rebuild; Z2 "Email details"): an inbound mail's details on its message, the office's only.
describe('tw-s S.5: an inbound mail’s details', () => {
  it("an inbound mail's From, To, Cc, Subject and checks reach the office's read only; a portal or link read never carries mail", async () => {
    const SUBJECT = 'Made-up: the sizes for the quote'
    const { result } = await command(office(), { name: 'email.receive', input: { quote, tws: 'S.5' } }, async (tools) => {
      const { thread: row } = await ensureThread(tools, { type: 'Quote', id: quote }, author)
      const inbound = await writeMessage(tools, row, { direction: 'INBOUND', channel: 'EMAIL', author: { kind: 'PARTY', id: null, name: 'Bea Esempio' }, bodyText: 'Made-up: here are the sizes we need.' })
      return { message: inbound.id, threadId: row.id }
    })
    const ours = await sendToParty(quote, 'Made-up: thanks, the quote follows.')
    expect(ours.problems).toEqual([])
    // The mail SES received, matched to the thread as that INBOUND message (written past the guards: the email steps are platform/email-in's).
    await admin('SET session_replication_role = replica')
    try {
      await admin(
        `INSERT INTO "InboundEmail" (id, "tenantId", "companyId", "accountId", "receiptId", "sesMessageId", "s3Bucket", "s3Key", "receivedAt",
           "fromAddress", "fromName", "to", "cc", "subject", "spfVerdict", "dkimVerdict", "dmarcVerdict", "spamVerdict", "virusVerdict", status, "threadId", "messageId")
         VALUES ($1, $2, $3, $4, $5, $6, 'made-up-bucket', $7, now(), 'bea.esempio@example.com', 'Bea Esempio', '{orders@example.com}', '{desk@example.com,lia.modello@example.com}', $8,
           'PASS', 'PASS', 'FAIL', 'PASS', 'PASS', 'MATCHED', $9, $10)`,
        [newId(), tenantA, companyOne, newId(), newId(), `tws-${newId()}`, `inbound/${newId()}`, SUBJECT, result.threadId, result.message],
      )
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
    const mail = { from: { address: 'bea.esempio@example.com', name: 'Bea Esempio' }, to: ['orders@example.com'], cc: ['desk@example.com', 'lia.modello@example.com'], subject: SUBJECT, verdicts: { spf: 'PASS', dkim: 'PASS', dmarc: 'FAIL' } }
    const messageOf = async (session: string, id: string): Promise<Json> => ((await thread(session, 'Quote', quote)).messages as Json[]).find((message) => message.id === id)!
    // The office: the inbound mail with its details, for any reader of the thread; our own mail carries none.
    expect((await messageOf('author', result.message)).mail).toEqual(mail)
    expect((await messageOf('reader', result.message)).mail).toEqual(mail)
    expect(await messageOf('author', ours.id)).not.toHaveProperty('mail')
    // A portal or link reader reads the same message, never its mail: not its subject, not whom else it went to.
    for (const session of ['partner-one', 'link-one']) {
      const response = await call(session, 'GET', `/threads/Quote/${quote}`)
      expect(response.statusCode, response.body).toBe(200)
      const seen = (response.json().messages as Json[]).find((message) => message.id === result.message)
      expect(seen, session).toMatchObject({ direction: 'INBOUND', body: 'Made-up: here are the sizes we need.' })
      expect(seen, session).not.toHaveProperty('mail')
      expect(response.body, session).not.toContain(SUBJECT)
      expect(response.body, session).not.toContain('desk@example.com')
    }
  })
})
// ---- end tw-s S.5
