import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { seedReturnsGrid, type ReturnsGridFixture } from '../../../../../../packages/factory-db/src/testing/returns-grid'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * N33 (session 7 of the Owner round 2026-12-17): the filter bar of Sales › Returns on the local stack. The page reads its rows, its tiles,
 * the returns a view names, the late ones and the repairs apart, each under the ONE term `f`: a filter only narrows, the tiles count
 * the rows the filter shows, and a person limited to one customer never finds another one's case, count or name. The tenant and the
 * returns are the seeds' and the returns grid's fixture (testing/returns-grid.ts); every name and number is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/sales/returns`.
 */

let h: Harness
let app: FastifyInstance
let grid: ReturnsGridFixture

const NS = 's7-returns-bar'
const T = seedUuid(NS, 'tenant')
const P1 = seedUuid(NS, 'party:P1')
const OTHER_PARTY = newId()

type Json = Record<string, any>
const grant = (permissions: Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions, companies: 'all', sites: 'all', parties })
const office = (permissions: Permission[], parties: Grant['parties'] = 'all', actorId = newId()): (() => SessionContext) => () => ({ audience: 'office', tenantId: T, actorId, grants: [grant(permissions, parties)] })
const OWNER = templateOf('owner')!
const SESSIONS: Record<string, () => SessionContext> = {
  owner: office([...OWNER.permissions, ...OWNER.grains.map((grain) => `money.${grain}` as Permission)]),
  /** Reads returns, not repairs: a kind of repair is not its filter. */
  returnsOnly: office(['sales.returns.view', 'files.read']),
  /** Returns and repairs of another customer only (party-limited). */
  otherDesk: office(['sales.returns.view', 'sales.repairs.view', 'parties.view', 'files.read'], [OTHER_PARTY]),
}

async function call(session: string, url: string) {
  const response = await app.inject({ method: 'GET', url, headers: { 'x-test-session': session } })
  return { status: response.statusCode, body: response.json() as Json }
}
async function ok(session: string, url: string): Promise<Json> {
  const answer = await call(session, url)
  expect(answer.status, `GET ${url}: ${JSON.stringify(answer.body)}`).toBe(200)
  return answer.body
}
const f = (term: string) => `f=${encodeURIComponent(term)}`
const gridOf = (session: string, tab: string, term = '') => ok(session, `/sales/returns/grid?tab=${tab}&${f(term)}`)
const countsOf = async (session: string, term = '') => (await ok(session, `/sales/returns/counts?${f(term)}`)).counts as Record<string, number>
const ids = (answer: Json): string[] => (answer.cases as Json[]).map((item) => item.id as string).sort()

beforeAll(async () => {
  h = await startHarness('sales_returns_bar')
  h.clock.set(new Date())
  await seedCore({ db: h.database, namespace: NS })
  grid = await seedReturnsGrid({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 300_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('N33 the filter bar of Sales › Returns', () => {
  it('one customer: the cases of that customer; another customer: no case, no count, no late one, no repair', async () => {
    const all = await gridOf('owner', 'ALL')
    const found = await gridOf('owner', 'ALL', `customer:${P1}`)
    expect(found.cases.length).toBeGreaterThan(0)
    expect(ids(found)).toEqual(ids({ cases: (all.cases as Json[]).filter((item) => item.party?.id === P1) }))
    const nobody = `customer:${OTHER_PARTY}`
    expect((await gridOf('owner', 'ALL', nobody)).cases).toEqual([])
    expect(Object.values(await countsOf('owner', nobody)).every((count) => count === 0)).toBe(true)
    expect((await ok('owner', `/sales/returns/arrived-late?view=all&${f(nobody)}`)).count).toBe(0)
    expect((await ok('owner', `/sales/repairs?view=all&${f(nobody)}`)).repairs).toEqual([])
    expect(Object.values((await ok('owner', `/sales/repairs/counts?${f(nobody)}`)).counts as Record<string, number>).every((count) => count === 0)).toBe(true)
  })

  it('a state and where it came from are the rows of their tab: "Asked by the customer" is REQUESTED from the portal or a link', async () => {
    const asked = await gridOf('owner', 'ALL', 'status:REQUESTED;source:PORTAL,LINK')
    expect(ids(asked)).toEqual(ids(await gridOf('owner', 'ASKED')))
    expect(asked.cases.length).toBe((await countsOf('owner')).asked)
    expect(asked.cases.map((item: Json) => item.id)).toContain(grid.freeReturnId)
  })

  it('the tiles follow the bar: under each term a view names as many returns as its tile counts', async () => {
    for (const term of ['', `customer:${P1}`, 'source:PORTAL', 'due:late', 'decision:NONE', 'wish:REPAIR']) {
      const counts = await countsOf('owner', term)
      for (const view of ['waiting', 'late', 'toInspect', 'toDecide', 'replacement'] as const) {
        const list = await ok('owner', `/sales/returns?view=${view}&${f(term)}`)
        expect(list.returns.length, `${view} under "${term}"`).toBe(counts[view])
      }
    }
  })

  it('a filter only narrows: every case it finds is a case of the same tab without it', async () => {
    for (const term of [`customer:${P1}`, 'wish:REPAIR,NONE', 'decision:NONE', 'opened:this-month', `received:none`, 'source:OFFICE']) {
      const narrowed = ids(await gridOf('owner', 'ALL', term))
      const all = ids(await gridOf('owner', 'ALL'))
      expect(narrowed.every((id) => all.includes(id)), term).toBe(true)
    }
  })

  it('kinds: a kind of repair keeps no return; Return keeps no repair', async () => {
    expect((await gridOf('owner', 'ALL', 'kind:REPAIR,ALTERATION')).cases).toEqual([])
    expect((await ok('owner', `/sales/repairs?view=all&${f('kind:RETURN')}`)).repairs).toEqual([])
    expect(ids(await gridOf('owner', 'ALL', 'kind:RETURN'))).toEqual(ids(await gridOf('owner', 'ALL')))
  })

  it('BRAND WALL: a person of another customer who asks for P1 finds no case and no count, and P1 is not among the choices', async () => {
    const term = `customer:${P1}`
    expect((await gridOf('otherDesk', 'ALL', term)).cases).toEqual([])
    expect(Object.values(await countsOf('otherDesk', term)).every((count) => count === 0)).toBe(true)
    expect((await ok('otherDesk', `/sales/returns/arrived-late?view=all&${f(term)}`)).count).toBe(0)
    expect((await ok('otherDesk', `/sales/repairs?view=all&${f(term)}`)).repairs).toEqual([])
    const choices = (await ok('otherDesk', '/list-filters/sales.returns/customer')).choices as Json[]
    expect(choices.map((choice) => choice.value)).not.toContain(P1)
    expect((await ok('owner', '/list-filters/sales.returns/customer')).choices.map((choice: Json) => choice.value)).toContain(P1)
  })

  it('refused in words: a field the list does not know (400); a kind of repair without the repairs right (403)', async () => {
    expect((await call('owner', `/sales/returns/grid?tab=ALL&${f('price<=100')}`)).status).toBe(400)
    expect((await call('returnsOnly', `/sales/returns/grid?tab=ALL&${f('kind:RETURN')}`)).status).toBe(403)
    expect((await call('returnsOnly', `/sales/returns/grid?tab=ALL&${f('status:RECEIVED')}`)).status).toBe(200)
  })
})
