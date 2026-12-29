import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { buildApp } from '../../../../core/app'
import { routesFiles } from '../../../../core/autoload'
import { testAuthenticator, type SessionContext } from '../../../../core/context'
import { manifestOfRoutes } from '../../../../core/manifest'
import { LOCAL_COOKIE_SECRET } from '../../../../env'
import { recordMarkers } from '../../../../golden-flow/portal/testing/two-brands'
import { admin, startWorld, type World } from '../../../../golden-flow/testing/world'

/**
 * EVERY READING ROUTE, asked by itself: a person of the office with every right, who works for one customer, reads what that customer's work
 * needs and nothing that names another one. The routes come from the app's own manifests, so a new one is asked from the day it is written.
 *
 *   1. The world of the golden flows: every seed of packages/factory-db/seed in one tenant, the app on its real routes.
 *   2. Each GET route of the office is called for the records the seeds hold (a path's `:invoiceId` is the ids of the table Invoice, …; what a
 *      query asks for is filled in from the refusal's own issues), first by a person who works for everybody. A route nothing answers is passed
 *      over: the seeds hold no such record.
 *   3. Where that answer names another customer (its names, codes, addresses, the numbers and ids of its records), the person of one customer
 *      asks the same: their answer names none.
 *   4. In the areas of money a person of a customer with no papers yet asks as well: they read no sum.
 *
 * What a route may say all the same stands in NAMES and SUMS, with why. The routes are dealt over the files reads-1 … reads-4, by turns.
 * Run one with `node scripts/factory/run-pg-tests.mjs platform/auth/reads/reads-1`.
 */

export const PARTS = 4

/** Words of a route that another customer's record happens to have too, and they are ours: which, and why. */
const NAMES: Readonly<Record<string, readonly [words: RegExp, why: string]>> = {
  '/invoicing/settings': [/^ft-/, 'the next number of a series, not yet a paper'],
  '/numbering/series': [/^ft-|^\d+\/\d{4}$/, 'the next number of a series, not yet a paper'],
  '/people/employees/:employeeId/rate-publications': [/^seed-jkt-/, 'the factory’s own list of times, called like the product it was first made for'],
  '/quality/capa/:capaId': [/^seed-wo-/, 'what a person typed in a step about our own leather'],
  '/quality/ncr/:ncrId': [/^seed-wo-/, 'what a person typed in a step about our own leather'],
}
/** Sums that are no customer's. */
const SUMS: Readonly<Record<string, string>> = {
  '/invoicing/settings/topics': 'the limit of a small difference',
  '/invoicing/stamp-duty/quarters': 'the duty our company pays for a quarter',
  '/payables/money-controls': 'the sum from which two persons say yes',
  '/payables/settings': 'the limit of a small difference',
  '/payments/write-offs/tolerance': 'the limit of a small difference',
  '/sales/returns/fee-rules': 'our own rules for what a return costs',
  '/shipping/sites/:siteId/freight-rule': 'our own rule for the freight',
}
const MONEY = /^\/(invoicing|payables|payments|receivables|pricing|quotes|sales|shipping)\b/
const A_SUM = /(amount|total|net|gross|sum|balance|paid|due)$/i

/** A path's or a query's name whose table is called otherwise. */
const TABLES: Readonly<Record<string, string>> = {
  batchId: 'RibaBatch', brandId: 'Party', brandPartyId: 'Party', caseId: 'ServiceCase', claimId: 'SupplierClaim', customerId: 'Party', exportId: 'AccountingExport', fileId: 'StoredFile', lineId: 'SalesOrderLine', listId: 'PriceList',
  ncrId: 'Nonconformance', orderId: 'SalesOrder', planId: 'PlanVersion', proposalId: 'PaymentProposal', receiptId: 'GoodsReceipt', reminderId: 'PaymentReminder', repairId: 'RepairOrder', returnId: 'ReturnAuthorisation', runId: 'InvoiceRun',
  serialId: 'GarmentSerial', sheetId: 'CostSheet', supplierId: 'Party', transferId: 'TransferOrder', userId: 'User',
}
/** The records a route that takes any record is asked for. */
const RECORDS = ['SalesOrder', 'Invoice', 'Payment', 'WorkOrder', 'Shipment', 'Quote', 'Style', 'RibaBatch', 'BankLine', 'BankStatement', 'PaymentProposal', 'AccountingExport', 'TransferOrder', 'DispatchManifest', 'StoredFile', 'Lot', 'SupplierInvoice', 'InboundEmail', 'Party', 'Inquiry', 'Project', 'ReturnAuthorisation']
/** The sign-in's own, with its own session; and the live stream, which has no end (what it may carry has its own tests). */
const ANOTHER_ROUTE = /^\/(auth|admin\/security|live)\b/

type Json = Record<string, any>
type Answer = { readonly status: number; readonly text: string; readonly body: Json }

export function readsByTurns(part: number): void {
  let w: World
  let app: FastifyInstance
  const sessions: Record<string, SessionContext> = {}
  const columns = new Map<string, readonly string[]>()
  const kept = new Map<string, readonly string[]>()
  const rows = <T = Json>(sql: string, values: unknown[] = []) => admin<T>(w, sql, values)
  const ask = async (session: string, url: string): Promise<Answer> => {
    const response = await app.inject({ method: 'GET', url, headers: { 'x-test-session': session } })
    return { status: response.statusCode, text: response.body, body: String(response.headers['content-type']).includes('json') ? (response.json() as Json) : {} }
  }

  beforeAll(async () => {
    w = await startWorld()
    const root = fileURLToPath(new URL('../../../..', import.meta.url))
    const rights = new Set<string>(['money.price', 'money.cost', 'money.pay', 'files.read', 'threads.read'])
    for (const file of routesFiles(root)) for (const entry of Object.values(manifestOfRoutes(((await import(file)) as { default: never }).default))) if (typeof entry.permission === 'string') rights.add(entry.permission)
    const actorId = newId()
    await rows(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, 'Made-up reader', 'ACTIVE')`, [actorId, w.tenant.id, `reader-${actorId}@example.test`])
    for (const [name, parties] of [['everybody', 'all'], ['one', [w.id('party:P3')]], ['new', [newId()]]] as const) sessions[name] = { audience: 'office', tenantId: w.tenant.id, actorId, grants: [{ permissions: [...rights], companies: 'all', sites: 'all', parties }] } as SessionContext
    const budget = { max: 1_000_000, timeWindowMs: 60_000, perAddressMax: 9_000_000, houseMax: 9_000_000 }
    app = await buildApp({ environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET, rateLimit: budget }, { database: w.h.database, routesRoot: root, authenticate: testAuthenticator((request) => sessions[String(request.headers['x-test-session'])] ?? null), logger: false })
    for (const row of await rows<{ name: string; columns: string[] }>(`SELECT c.table_name AS name, array_agg(c.column_name::text) AS columns FROM information_schema.columns c JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' GROUP BY 1`)) columns.set(row.name, row.columns)
  }, 600_000)

  afterAll(async () => {
    await app?.close()
    await w?.close()
  }, 60_000)

  /** What names another customer than the reader's: words, numbers and ids, whole words only. */
  async function otherNames(): Promise<(text: string) => string[]> {
    const P3 = w.id('party:P3')
    const parties = await rows<{ id: string; code: string }>(`SELECT id::text, code FROM "Party" WHERE "tenantId" = $1 AND roles::text ~ 'CUSTOMER|BRAND'`, [w.tenant.id])
    const names = new Map<string, string>()
    const wordsOf = async (partyId: string): Promise<string[]> => {
      const out = [partyId, ...(await recordMarkers(w, partyId)).map((marker) => marker.text)]
      for (const [table, has] of columns) {
        if (!['id', 'tenantId', 'partyId'].every((column) => has.includes(column))) continue
        for (const row of await rows<{ id: string; number: string | null }>(`SELECT id::text, ${has.includes('number') ? 'number::text' : 'NULL'} AS number FROM "${table}" WHERE "tenantId" = $1 AND "partyId" = $2 LIMIT 200`, [w.tenant.id, partyId])) out.push(row.id, row.number ?? '')
      }
      return out.map((word) => word.trim().toLowerCase()).filter((word) => word.length >= 6)
    }
    for (const party of parties) if (party.id !== P3) for (const word of await wordsOf(party.id)) names.set(word, party.code)
    // Not what the reader's own customer has too, and not our own addresses.
    for (const word of await wordsOf(P3)) names.delete(word)
    for (const row of await rows<{ line: string | null }>(`SELECT address->>'line1' AS line FROM "Site" WHERE "tenantId" = $1`, [w.tenant.id])) names.delete((row.line ?? '').toLowerCase())
    const people = (await rows<{ name: string }>(`SELECT "displayName" AS name FROM "User" WHERE "tenantId" = $1 AND audience = 'OFFICE'`, [w.tenant.id])).map((row) => row.name.toLowerCase())
    const whole = (text: string, word: string) => {
      for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) if (!/[a-z0-9]/.test(text[at - 1] ?? ' ') && !/[a-z0-9]/.test(text[at + word.length] ?? ' ')) return true
      return false
    }
    return (answer) => {
      let text = answer.toLowerCase()
      for (const name of people) text = text.replaceAll(name, '')
      return [...names].filter(([word]) => whole(text, word)).map(([word, code]) => `${code}: ${word}`)
    }
  }

  async function idsOf(table: string): Promise<readonly string[]> {
    const has = columns.get(table)
    if (!has?.includes('id')) return []
    const known = kept.get(table)
    if (known) return known
    const where = has.includes('tenantId') ? '"tenantId" = $1' : '$1::text IS NOT NULL'
    // The customer with the most papers first.
    const order = has.includes('partyId') ? '"partyId"::text = $2' : '$2::text IS NULL'
    const found = (await rows<{ id: string }>(`SELECT id::text FROM "${table}" WHERE ${where} ORDER BY (${order}) DESC NULLS LAST, id DESC LIMIT 6`, [w.tenant.id, w.id('party:P1')])).map((row) => row.id)
    kept.set(table, found)
    return found
  }
  const oneOf = (segment: string) => segment.replace(/ies$/, 'y').replace(/s$/, '').replaceAll('-', '').toLowerCase()
  /** The tables a path's or a query's name can mean: those called like the segment before it, its own, those called like it. */
  function tablesOf(name: string, before: string): string[] {
    const own = name.replace(/Ids?$/, '')
    const called = (word: string, how: (table: string) => boolean) => (word.length > 2 ? [...columns.keys()].filter((table) => how(table.toLowerCase())) : [])
    const [mine, segment] = [own.toLowerCase(), oneOf(before)]
    return [
      ...new Set([
        ...called(segment, (table) => table === segment),
        ...[own.replace(/^./, (letter) => letter.toUpperCase()), TABLES[`${own}Id`] ?? ''].filter((table) => columns.has(table)),
        ...called(segment, (table) => table.endsWith(segment)),
        ...called(mine, (table) => table.endsWith(mine)),
      ]),
    ].slice(0, 8)
  }
  async function idsFor(name: string, before: string): Promise<readonly string[]> {
    if (name === 'companyId') return [w.id('company:A')]
    return (await Promise.all(tablesOf(name, before).map(idsOf))).flat()
  }
  const today = new Date().toISOString().slice(0, 10)
  async function valueFor(name: string, before: string): Promise<string | null> {
    if (name === 'recordType') return 'SalesOrder'
    if (name === 'recordId') return (await idsOf('SalesOrder'))[0] ?? null
    if (/Ids?$/.test(name)) return (await idsFor(name, before))[0] ?? null
    if (/month/i.test(name)) return today.slice(0, 7)
    if (/year/i.test(name)) return today.slice(0, 4)
    if (/^(from|after|start|dueFrom|since|periodStart)/.test(name)) return `${today.slice(0, 4)}-01-01`
    if (/^(to|until|end|dueTo|day|date|on|at|periodEnd|weekOf)/.test(name)) return today
    if (/^(q|search|term|text)$/.test(name)) return 'seed'
    return /currency|quote/i.test(name) ? 'USD' : null
  }

  /** The address with what its query asks for, and what the person who works for everybody reads there; null: nothing answers. */
  async function answered(path: string, before: string): Promise<{ url: string; answer: Answer } | null> {
    let url = path
    for (let turn = 0; turn < 5; turn += 1) {
      const answer = await ask('everybody', url)
      if (answer.status === 200) return { url, answer }
      if (answer.status !== 400) return null
      const asked = url
      for (const issue of (answer.body.error?.issues ?? []) as { path?: string; message?: string }[]) {
        const name = /^querystring\/([A-Za-z]+)/.exec(String(issue.path))?.[1]
        if (!name || url.includes(`${name}=`)) continue
        const value = /expected one of "([^"]+)"/.exec(String(issue.message))?.[1] ?? (await valueFor(name, before))
        if (value !== null) url += `${url.includes('?') ? '&' : '?'}${name}=${encodeURIComponent(value)}`
      }
      if (url === asked) return null
    }
    return null
  }

  async function addressesOf(route: string): Promise<string[]> {
    const segments = route.split('/')
    const names = segments.flatMap((segment, index) => (segment.startsWith(':') ? [{ name: segment.slice(1), before: segments[index - 1] ?? '' }] : []))
    if (names.length === 0) return [route, `${route}?companyId=${w.id('company:A')}`]
    if (route.includes(':recordType')) return (await Promise.all(RECORDS.map(async (table) => (await idsOf(table)).slice(0, 2).map((id) => route.replace(':recordType', table).replace(/:[A-Za-z]+/g, id))))).flat()
    let urls = [route]
    for (const { name, before } of names) {
      const ids = await idsFor(name, before)
      urls = urls.flatMap((url) => ids.slice(0, names.length === 1 ? 48 : 12).map((id) => url.replace(`:${name}`, id)))
    }
    return urls.slice(0, 144)
  }

  /** The figures of an answer that are a sum of money. */
  function sumsOf(value: unknown, path = ''): string[] {
    if (Array.isArray(value)) return value.flatMap((entry, index) => sumsOf(entry, `${path}[${index}]`))
    if (value !== null && typeof value === 'object') return Object.entries(value).flatMap(([key, entry]) => sumsOf(entry, `${path}.${key}`))
    return typeof value === 'number' && value !== 0 && A_SUM.test(path) ? [`${path.slice(1)} = ${value}`] : []
  }

  describe(`every reading route, part ${part} of ${PARTS}`, () => {
    it('names no other customer to who works for one, and tells no sum to who works for one without papers', async () => {
      const routes = [...new Set((await Promise.all(routesFiles(fileURLToPath(new URL('../../../..', import.meta.url))).map(async (file) => Object.entries(manifestOfRoutes(((await import(file)) as { default: never }).default))))).flat().flatMap(([key, entry]) => (key.startsWith('GET ') && (entry.audiences as readonly string[] | undefined)?.includes('office') ? [key.slice(4)] : [])))]
        .filter((route) => !ANOTHER_ROUTE.test(route))
        .sort()
        .filter((_, index) => index % PARTS === part - 1)
      const namesIn = await otherNames()
      const wrong: string[] = []
      let named = 0
      for (const route of routes) {
        let seen = false
        for (const path of await addressesOf(route)) {
          const found = await answered(path, route.split('/').findLast((segment) => segment !== '' && !segment.startsWith(':')) ?? '')
          if (!found) continue
          if (namesIn(found.answer.text).length > 0) {
            seen = true
            const answer = await ask('one', found.url)
            const names = answer.status === 200 ? namesIn(answer.text).filter((name) => !NAMES[route]?.[0].test(name.split(': ')[1]!)) : []
            if (names.length > 0) wrong.push(`${route} names ${names.slice(0, 3).join(', ')} (${found.url})`)
          }
          if (MONEY.test(route) && !(route in SUMS)) {
            const answer = await ask('new', found.url)
            const sums = answer.status === 200 ? sumsOf(answer.body) : []
            if (sums.length > 0) wrong.push(`${route} tells ${sums.slice(0, 3).join(', ')} (${found.url})`)
          }
        }
        if (seen) named += 1
      }
      expect([...new Set(wrong)]).toEqual([])
      // The walk itself works: so many routes do name the others to who works for everybody.
      expect(named).toBeGreaterThan(60)
    }, 600_000)
  })
}
