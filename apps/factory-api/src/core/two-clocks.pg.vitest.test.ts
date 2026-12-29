import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { FastifyInstance, FastifyPluginAsync } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { addDays } from '@nexus/factory-domain/planning/buy'
import type { ListFilterSpec } from '@nexus/factory-domain/views/filters/spec'
// The factory-db seeds are no package export: a test reads them where they live.
import { seedUuid, type SeedContext } from '../../../../packages/factory-db/src/seeding'
import { startHarness, type Harness } from '../platform/auth/sessions/testing/harness'
import { LOCAL_COOKIE_SECRET } from '../env'
import { buildApp } from './app'
import { routesFiles } from './autoload'
import { testAuthenticator, type SessionContext } from './context'
import { useServerClock } from './time'
// This file fixes its clock on a night of its own, so it runs the seeds as written (seed-calendar).
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/**
 * Every list of the office with a filter bar, asked by every day it can be asked by, over one group on TWO clocks: company A and its plants in
 * Pakistan, company B in Italy, with everything the seeds make. A list that looks for a day on a column a row has not, or on a clock the row is not
 * on, answers well for one company and wrong for two; so nobody sees it before the second company is there. Here it is seen:
 *
 *   - a list that has a day filter answers, whatever the day: no error
 *   - no row is there twice
 *   - no row is lost: asked "up to a day" and "from the day after", together, it answers what it answers for both at once; and with days so far apart
 *     that everything is between them, two clocks find what one clock found
 *
 * A list added later is asked too, by itself. Run with `node scripts/factory/run-pg-tests.mjs core/two-clocks`.
 */

vi.setConfig({ testTimeout: 900_000 })

type Json = Record<string, any>
interface ListRoute {
  readonly url: string
  readonly asks: ReadonlySet<string>
}

const NS = 'two-clocks'
const key = (name: string) => seedUuid(NS, name)
const ids = { tenant: key('tenant'), pakistan: key('company:A'), italy: key('company:B') }
const SEEDS = fileURLToPath(new URL('../../../../packages/factory-db/seed/', import.meta.url))
const FILTERS = fileURLToPath(new URL('../../../../packages/factory-domain/src/views/filters/lists/', import.meta.url))
const SRC = fileURLToPath(new URL('..', import.meta.url))
/** 1 December 01:30 in Karachi, 30 November 21:30 in Italy. */
const NIGHT = new Date('2026-11-30T20:30:00.000Z')
/** Everything the seeds make is between these two. */
const FAR = ['2015-01-01', '2040-12-31'] as const
/** What a list may ask for beside its filter: a company and a plant of it in Pakistan, a week, a month, a word. */
const NEEDED: Readonly<Record<string, Record<string, string>>> = {
  companyId: { companyId: ids.pakistan },
  siteId: { siteId: key('site:A1') },
  from: { from: '2026-11-16' },
  to: { to: '2026-11-22' },
  month: { month: '2026-11' },
  q: { q: 'SEED' },
}
/** The days a list is cut at. */
const CUTS = ['2026-08-31', '2026-10-15', '2026-11-19', '2026-11-30', '2026-12-31'] as const

const role = templateOf('owner')!
const OWNER: SessionContext = {
  audience: 'office',
  tenantId: ids.tenant,
  actorId: key('user:owner'),
  grants: [{ permissions: [...role.permissions, ...role.grains.map((grain) => `money.${grain}`)] as Permission[], companies: 'all', sites: 'all', parties: 'all' }],
}

let h: Harness
let app: FastifyInstance
const lists: ListRoute[] = []
/** Every day field of every filter bar there is, with the words it knows. */
const dayFields = new Map<string, Set<string>>()

/** What cannot be asked here: the lists of a customer's or a supplier's own people (the Owner has no such session), and the presences, closed until their rules are set. */
const UNASKED: readonly string[] = [
  '/people/attendance/counts 409',
  '/people/attendance/days 409',
  '/people/overtime/counts 409',
  '/people/overtime/entries 409',
  '/people/timesheets 409',
  '/portal/brand-book 403',
  '/portal/brand-book/export 403',
  '/portal/customer-documents 403',
  '/portal/inquiries 403',
  '/portal/jobs 403',
  '/portal/payments/open-items 403',
  '/portal/pricing/agreed 403',
  '/portal/pricing/prices 403',
  '/portal/production 403',
  '/portal/production/board 403',
  '/portal/purchase-orders 403',
  '/portal/returns/grid 403',
  '/portal/sales-orders 403',
  '/portal/sales-orders/sheet 403',
  '/portal/sales-orders/sheet/download 403',
  '/portal/samples 403',
  '/portal/ship-notices 403',
]

const queryOf = (query: Readonly<Record<string, string>>): string => new URLSearchParams(query).toString()
async function read(list: ListRoute, f: string | null, more: Readonly<Record<string, string>>): Promise<{ readonly status: number; readonly body: Json }> {
  const answer = await app.inject({ method: 'GET', url: `${list.url}?${queryOf({ ...more, ...(list.asks.has('limit') ? { limit: '100' } : {}), ...(f === null ? {} : { f }) })}`, headers: { 'x-test-session': 'owner' } })
  return { status: answer.statusCode, body: answer.json() as Json }
}

/** The rows of an answer, by the name of the list they stand in: every array of records with an id at the top of it. */
const rowsOf = (body: Json): string[] =>
  Object.entries(body).flatMap(([name, value]) => (Array.isArray(value) ? value.flatMap((row: Json) => (row && typeof row === 'object' && typeof (row.id ?? row.key) === 'string' ? [`${name}:${row.kind ?? ''}:${row.id ?? row.key}`] : [])) : []))
const span = (field: string, from: string | null, to: string | null): string => [from === null ? null : `${field}>=${from}`, to === null ? null : `${field}<=${to}`].filter(Boolean).join(';')

beforeAll(async () => {
  h = await startHarness('two_clocks')
  h.clock.set(NIGHT)
  const context: SeedContext = { db: h.database, namespace: NS }
  for (const file of readdirSync(SEEDS).filter((name) => name.endsWith('.ts')).sort()) {
    await ((await import(pathToFileURL(join(SEEDS, file)).href)) as { seed: (context: SeedContext) => Promise<unknown> }).seed(context)
  }
  for (const file of readdirSync(FILTERS).filter((name) => name.endsWith('.ts'))) {
    for (const spec of Object.values((await import(pathToFileURL(join(FILTERS, file)).href)) as Record<string, ListFilterSpec>)) {
      for (const field of Array.isArray(spec?.fields) ? spec.fields : []) if (field.kind === 'day') dayFields.set(field.key, new Set([...(dayFields.get(field.key) ?? []), ...field.words]))
    }
  }
  useServerClock({ now: () => h.clock.now() })
  const spy: FastifyPluginAsync = async (instance) => {
    instance.addHook('onRoute', (route) => {
      const query = Object.keys(((route.schema?.querystring as Json | undefined)?.shape ?? {}) as Json)
      if (route.method === 'GET' && query.includes('f') && !route.url.includes(':')) lists.push({ url: route.url, asks: new Set(query) })
    })
  }
  // It must see the routes of the files after it: not encapsulated.
  Object.defineProperty(spy, Symbol.for('skip-override'), { value: true })
  const files = await Promise.all(routesFiles(SRC).map(async (file) => ((await import(pathToFileURL(file).href)) as { default: FastifyPluginAsync }).default))
  // One person asks thousands of lists here in a minute: this test's own app lets them.
  const wide = { max: 1_000_000, perAddressMax: 1_000_000, houseMax: 1_000_000, timeWindowMs: 60_000 }
  app = await buildApp({ environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET, rateLimit: wide }, { database: h.database, officeAuth: h.auth, clock: h.clock, routes: [spy, ...files], authenticate: testAuthenticator((request) => (request.headers['x-test-session'] === 'owner' ? OWNER : null)) })
}, 600_000)

afterAll(async () => {
  useServerClock(undefined)
  await app?.close()
  await h?.close()
}, 60_000)

describe('a group on two clocks', () => {
  it('finds every row once, in every list, by every day', async () => {
    const wrong: string[] = []
    /** What a list needs beside its filter, and the days it can be asked by. */
    const able: { readonly list: ListRoute; readonly more: Readonly<Record<string, string>>; readonly fields: readonly string[] }[] = []
    const unasked: string[] = []
    for (const list of lists) {
      const more: Record<string, string> = {}
      let first = await read(list, null, more)
      // What a list cannot be asked without (its company, its plant, its days) it names itself.
      if (first.status === 400) {
        for (const { path } of first.body.error.issues as { path: string }[]) Object.assign(more, NEEDED[path.replace('querystring/', '')] ?? {})
        first = await read(list, null, more)
      }
      if (first.status !== 200) {
        unasked.push(`${list.url} ${first.status}`)
        continue
      }
      const fields: string[] = []
      for (const field of dayFields.keys()) {
        const answer = await read(list, span(field, ...FAR), more)
        if (answer.status === 200) fields.push(field)
        else if (answer.status !== 400) wrong.push(`${list.url} ${field}: ${answer.status} on one clock`)
      }
      if (fields.length > 0) able.push({ list, more, fields })
    }
    const before = new Map<string, readonly string[]>()
    for (const { list, more, fields } of able) for (const field of fields) before.set(`${list.url} ${field}`, rowsOf((await read(list, span(field, ...FAR), more)).body))

    await h.db.admin.query(`UPDATE "Company" SET timezone = 'Asia/Karachi' WHERE id = $1`, [ids.pakistan])
    await h.db.admin.query(`UPDATE "Site" SET timezone = 'Asia/Karachi' WHERE "companyId" = $1`, [ids.pakistan])
    let withRows = 0
    for (const { list, more, fields } of able) {
      for (const field of fields) {
        const at = `${list.url} ${field}`
        const rows = async (f: string): Promise<string[]> => {
          const answer = await read(list, f, more)
          if (answer.status !== 200) wrong.push(`${at}: ${f} answers ${answer.status} ${JSON.stringify(answer.body).slice(0, 200)}`)
          const found = rowsOf(answer.body)
          if (new Set(found).size !== found.length) wrong.push(`${at}: ${f} has a row twice`)
          return found
        }
        const all = await rows(span(field, ...FAR))
        if (all.length > 0) withRows += 1
        const same = (left: readonly string[], right: readonly string[]) => JSON.stringify([...new Set(left)].sort()) === JSON.stringify([...new Set(right)].sort())
        if (!same(all, before.get(at)!)) wrong.push(`${at}: ${before.get(at)!.length} rows on one clock, ${all.length} on two`)
        for (const cut of CUTS) {
          const parts = [...(await rows(span(field, FAR[0], cut))), ...(await rows(span(field, addDays(cut, 1), FAR[1])))]
          if (all.length < 100 && !same(parts, all)) wrong.push(`${at}: cut after ${cut} it finds ${new Set(parts).size} of ${all.length} rows`)
        }
        for (const word of dayFields.get(field)!) {
          const answer = await read(list, `${field}:${word}`, more)
          if (answer.status !== 200 && answer.status !== 400) wrong.push(`${at}: ${word} answers ${answer.status}`)
          else if (answer.status === 200 && new Set(rowsOf(answer.body)).size !== rowsOf(answer.body).length) wrong.push(`${at}: ${word} has a row twice`)
        }
      }
    }
    const report = process.env.FACTORY_TWO_CLOCKS_REPORT // a file to write what was asked, and what could not be
    if (report) writeFileSync(report, JSON.stringify({ lists: lists.length, asked: Object.fromEntries(able.map(({ list, fields }) => [list.url, fields.map((field) => `${field} ${before.get(`${list.url} ${field}`)!.length}`)])), withRows, unasked, wrong }, null, 1))
    expect(wrong).toEqual([])
    // The test asks what it says: most lists have rows to lose, and the few that cannot be asked here are known.
    expect(withRows).toBeGreaterThan(80)
    expect(unasked.sort()).toEqual(UNASKED)
  })
})
