import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping } from '../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../core/app'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { startHarness, type Harness } from '../auth/sessions/testing/harness'

/**
 * A row that is drawn in the office menu opens its page: every ready-made role over its own menu (the web's own manifest and filter), and what
 * each page reads first (the web's shell/nav/page-reads.ts) asked of the real app on a throwaway PostgreSQL 17. A row whose page refuses that
 * role is a fault of the menu: one rule for both. Made-up data. Run with `node scripts/factory/run-pg-tests.mjs platform/shell`.
 */

// The menu's filter alone, without the design system's components (their JSX is the web's to read).
vi.mock('@nexus/ui/patterns/shell/index', () => vi.importActual('@nexus/ui/patterns/shell/area-nav'))

let h: Harness
let app: FastifyInstance

const NS = 'menu-opens'
const idOf = (key: string): string => seedUuid(NS, key)
const ROLES = ROLE_TEMPLATES.filter((role) => role.audience === 'office')
const rightsOf = (role: (typeof ROLES)[number]): Permission[] => [...role.permissions, ...role.grains.map((grain) => grainPermission(grain) as Permission)]
const SESSIONS: Record<string, SessionContext> = Object.fromEntries(
  ROLES.map((role) => [role.key, { audience: 'office', tenantId: idOf('tenant'), actorId: newId(), companyId: idOf('company:A'), grants: [{ permissions: rightsOf(role), companies: 'all', sites: 'all', parties: 'all' }] }]),
)

interface Row {
  readonly id: string
  readonly href?: string
  readonly children?: readonly Row[]
}
interface Menu {
  readonly areas: readonly { readonly sections?: readonly { readonly items: readonly Row[] }[] }[]
}
// Loaded by its address: the web is another program with its own types (its icons, its JSX).
const web = async (file: string) => import(/* @vite-ignore */ new URL(`../../../../factory-web/src/shell/nav/${file}`, import.meta.url).href)
let menuFor: (can: (permission: string) => boolean) => Menu
let reads: Readonly<Record<string, readonly string[]>>

beforeAll(async () => {
  h = await startHarness('menu_opens')
  await seedCore({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, officeAuth: h.auth, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
  menuFor = (await web('office-nav.ts')).officeNavFor
  reads = (await web('page-reads.ts')).PAGE_READS
}, 600_000)
afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

/** The page is there, or it opens and says what is not set up yet (409: the attendance of a site without its privacy papers). */
const OPENS: ReadonlySet<number> = new Set([200, 409])

/** What a page says of itself when it asks: the plant of the top bar, the company, the days it shows. */
const TODAY = businessDate(new Date())
const PLACE: Readonly<Record<string, string>> = { siteId: idOf('site:A1'), companyId: idOf('company:A'), from: TODAY, to: TODAY, date: TODAY, day: TODAY, month: TODAY.slice(0, 7), year: TODAY.slice(0, 4), week: TODAY }
/** The page's read, with what it says is missing. The right is asked with the place, so a read that still answers 400 proves nothing and is a fault here. */
async function ask(role: string, url: string): Promise<number> {
  const query = new URLSearchParams()
  for (;;) {
    const response = await app.inject({ method: 'GET', url: `${url}?${query}`, headers: { 'x-test-session': role } })
    if (response.statusCode !== 400) return response.statusCode
    const missing = ((response.json() as { error: { issues?: { path: string }[] } }).error.issues ?? []).flatMap(({ path }) => path.split('/').at(-1)!).filter((name) => PLACE[name] !== undefined && !query.has(name))
    if (missing.length === 0) return 400
    for (const name of missing) query.set(name, PLACE[name]!)
  }
}

const rowsOf = (menu: Menu): Row[] => {
  const all = (rows: readonly Row[]): Row[] => rows.flatMap((row) => [row, ...all(row.children ?? [])])
  return menu.areas.flatMap((area) => (area.sections ?? []).flatMap((section) => all(section.items)))
}

describe('a row that is drawn opens its page', () => {
  it.each(ROLES.map((role) => role.key))('%s', async (key) => {
    const rights = new Set<string>(rightsOf(ROLES.find((role) => role.key === key)!))
    const rows = rowsOf(menuFor((permission) => rights.has(permission))).filter((row) => row.href)
    const shut: string[] = []
    for (const row of rows) {
      const asked = reads[row.href!]
      expect(asked, `${row.href} says what it reads first (shell/nav/page-reads.ts)`).toBeDefined()
      const answers: string[] = []
      for (const url of asked!) {
        const status = await ask(key, url)
        answers.push(`${status} ${url}`)
        if (OPENS.has(status)) break
      }
      if (!OPENS.has(Number(answers.at(-1)!.split(' ')[0]))) shut.push(`${row.id}: ${answers.join(', ')}`)
    }
    expect(shut).toEqual([])
  }, 300_000)

  it('a row with another right than its page is found: Order structures asks for a right of its own', async () => {
    expect(await ask('warehouse', '/production/order-structures')).toBe(403)
    expect(await ask('sales', '/production/order-structures')).toBe(200)
  }, 60_000)
})
