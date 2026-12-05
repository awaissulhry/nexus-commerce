import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedOwrChat } from '../../../../../../packages/factory-db/seed/owr-chat-rest'
import { seed as seedPortalAuth } from '../../../../../../packages/factory-db/seed/portal-auth'
import { seed as seedPortalSales } from '../../../../../../packages/factory-db/seed/portal-sales'
import { seed as seedProduct } from '../../../../../../packages/factory-db/seed/product'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * owr-s1-l48b (FINISH PORTAL L48; prototype chat.js:227 "The group and its messages go away for everyone"): the rows written BEFORE a
 * chat group was deleted leave every list that shows them without asking the group wall again — the office bell (list and counts), the
 * reminders, the drafts, the tasks (list and by id), Home's Following, Today and Coming up. Real routes on a throwaway PostgreSQL 17
 * database from the migrations (the runtime login: row-level security is real), the factory-db seeds up to owr-b-1's chat rows: customer
 * P1's groups "Sizes and fit" (live: the control, its rows stay listed) and "Logos 2027" (deleted here). The rows stay in the database.
 * The portal inbox: groups.pg (a real portal sign-in). Every name is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs platform/threads/chat/gone-group-rows`.
 */

vi.setConfig({ testTimeout: 120_000 })

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'owr-s1-gone-rows'
const tenant = seedUuid(NS, 'tenant')
const OFFICE: Permission[] = ['home.view', 'files.read', 'threads.read', 'threads.post', 'parties.view', 'threads.groups.manage', 'threads.groups.manageOwn'] as Permission[]
const grant = (permissions: readonly Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
let SESSIONS: Record<string, () => SessionContext> = {}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const get = (who: string, url: string) => app.inject({ method: 'GET', url, headers: { 'x-test-session': who } })

/** Rows written with the database's rules off (replica): what the reads read. */
async function planted(rows: readonly { readonly sql: string; readonly values: unknown[] }[]): Promise<void> {
  await db.admin.query('BEGIN')
  try {
    await db.admin.query("SET LOCAL session_replication_role = 'replica'")
    for (const row of rows) await db.admin.query(row.sql, row.values)
    await db.admin.query('COMMIT')
  } catch (error) {
    await db.admin.query('ROLLBACK')
    throw error
  }
}

const seeded = { live: '', gone: '', owner: '' }
const tasks = { live: newId(), gone: newId() }

beforeAll(async () => {
  db = await migratedDatabase('owr_s1_gone_rows')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  const core = await seedCore({ db: database, namespace: NS })
  await seedFiles({ db: database, namespace: NS })
  await seedProduct({ db: database, namespace: NS })
  await seedPortalSales({ db: database, namespace: NS })
  await seedPortalAuth({ db: database, namespace: NS })
  const chat = await seedOwrChat({ db: database, namespace: NS })
  seeded.live = chat.groupIds.sizes
  seeded.gone = chat.groupIds.logos
  seeded.owner = core.actorId
  const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`)
  const rowsOf = (group: string, task: string, label: string) => [
    {
      sql: `INSERT INTO "Notification" (id, "tenantId", "userId", category, "eventType", "eventId", "recordType", "recordId", "recordLabel", "messageKey", params, "createdAt", "updatedAt")
            VALUES ($1, $2, $3, 'FOLLOWING', 'thread.message.posted', $4, 'ChatGroup', $5, $6, 'notifications.following.note', '{}', now(), now())`,
      values: [newId(), tenant, seeded.owner, newId(), group, label],
    },
    {
      sql: `INSERT INTO "Reminder" (id, "tenantId", "userId", "recordType", "recordId", "recordLabel", kind, since, "cameBackAt", "createdAt", "updatedAt")
            VALUES ($1, $2, $3, 'ChatGroup', $4, $5, 'ON_CHANGE', now() - interval '1 day', now(), now(), now())`,
      values: [newId(), tenant, seeded.owner, group, label],
    },
    {
      sql: `INSERT INTO "ComposerDraft" (id, "tenantId", "userId", "recordType", "recordId", key, "bodyText", "createdAt", "updatedAt")
            VALUES ($1, $2, $3, 'ChatGroup', $4, $5, $6, now(), now())`,
      values: [newId(), tenant, seeded.owner, group, `owr-s1-gone-rows-${newId()}`, `Made-up draft for ${label}`],
    },
    {
      sql: `INSERT INTO "Task" (id, "tenantId", title, "recordType", "recordId", "recordLabel", "assigneeId", "assignedAt", "dueDate", status, "createdById", "createdAt", "updatedAt")
            VALUES ($1, $2, $3, 'ChatGroup', $4, $5, $6, now(), $7, 'OPEN', $6, now(), now())`,
      values: [task, tenant, `Made-up task of ${label}`, group, label, seeded.owner, today],
    },
  ]
  await planted([...rowsOf(seeded.live, tasks.live, 'Made-up Sizes'), ...rowsOf(seeded.gone, tasks.gone, 'Made-up Logos')])
  // "Logos 2027" deleted by the owner, after its rows were written (a mark: the rows stay).
  await planted([{ sql: `UPDATE "ChatGroup" SET "deletedAt" = now(), "deletedById" = $2 WHERE id = $1`, values: [seeded.gone, seeded.owner] }])
  SESSIONS = { owner: (): SessionContext => ({ audience: 'office', tenantId: tenant, actorId: seeded.owner, grants: [grant(OFFICE)] }) }
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 900_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('owr-s1-l48b: a deleted group\'s rows leave every list; the live group\'s stay', () => {
  /** A list answers 200 and names the live group, never the deleted one. */
  const listed = async (url: string, control = true) => {
    const answer = await get('owner', url)
    expect(answer.statusCode, `${url}: ${answer.body}`).toBe(200)
    if (control) expect(answer.body, `${url}: the live group's row`).toContain(seeded.live)
    expect(answer.body, `${url}: the deleted group's row`).not.toContain(seeded.gone)
    expect(answer.body).not.toContain('Made-up Logos')
    return answer.json()
  }

  it('the office bell: its list and its counts', async () => {
    const bell = await listed('/notifications?tab=ALL&state=OPEN&limit=50')
    // The counts leave it out too: the person's unread open items in the database, less the deleted group's one.
    const stored = (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Notification" WHERE "userId" = $1 AND "readAt" IS NULL AND "doneAt" IS NULL AND "snoozedAt" IS NULL`, [seeded.owner]))[0]!.n
    expect(bell.counts.unread).toBe(stored - 1)
  })

  it('reminders (and their counts), drafts', async () => {
    const reminders = await listed('/reminders?view=OPEN')
    const open = (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Reminder" WHERE "userId" = $1 AND "doneAt" IS NULL`, [seeded.owner]))[0]!.n
    expect(reminders.counts.cameBack + reminders.counts.waiting).toBe(open - 1)
    await listed('/threads/drafts')
  })

  it('tasks: the list; by its id the deleted group\'s task answers as a task that is not there', async () => {
    await listed('/tasks?scope=MINE&status=ALL')
    expect((await get('owner', `/tasks/${tasks.live}`)).statusCode).toBe(200)
    const gone = await get('owner', `/tasks/${tasks.gone}`)
    const never = await get('owner', `/tasks/${newId()}`)
    expect(gone.statusCode).toBe(404)
    expect({ status: gone.statusCode, error: gone.json().error?.message }).toEqual({ status: never.statusCode, error: never.json().error?.message })
  })

  it('Home: Following, Today, Coming up', async () => {
    await listed('/home/following')
    await listed('/home/today', false)
    await listed('/home/coming-up', false)
  })

  it('nothing is erased: the deleted group\'s rows stay in the database', async () => {
    for (const table of ['Notification', 'Reminder', 'ComposerDraft', 'Task']) {
      const rows = await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}" WHERE "recordType" = 'ChatGroup' AND "recordId" = $1`, [seeded.gone])
      expect(rows[0]!.n, table).toBe(1)
    }
  })
})
