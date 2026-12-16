/**
 * ISR v2 harness — runs once before the @inbound / @stock / @replenishment specs (copy of the Outbound v2 one).
 *
 * 🔴 The fence: the base URL must be a lane port on localhost, the run must hold its page lock (stack.sh e2e), the page's
 * seed must be there, and the smoke seed's NONCE must come back through the UI. The web app falls back to the PRODUCTION
 * API without NEXT_PUBLIC_API_URL; a nonce only this stack's database holds proves which stack answered. No nonce → no
 * tests.
 *
 * Then two saved sessions:
 *   owner          the seeded owner (smoke.json), every permission
 *   no-permission  a member of the same business whose only permission is products.view: every Inbound, Stock and
 *                  Replenishment read and write is refused, so a spec can check its page's no-permission state. Made
 *                  here, idempotently, on the stack's admin database (loopback + "test" name, or refused); its password
 *                  is new on every run and lives only in this process.
 */
import { chromium, expect, type FullConfig } from '@playwright/test'
import { randomBytes, randomUUID } from 'node:crypto'
import pg from 'pg'
import { hashPassword } from '../../../api/src/lib/auth/password'
import { authenticatedStudioPage } from '../../../../scripts/studio-browser-auth.mjs'
import { smokeSeed } from '../seed'
import { adminDatabaseUrl, isr2BaseUrl, isr2Seed, ISR_PAGES, lockedPage, smokeJsonPath, storageStatePath, WORKSPACE } from './env'

export const NO_PERMISSION_EMAIL = 'isr2-no-permission@example.test'
export const NO_PERMISSION_ROLE = 'ISR2_NO_FULFILLMENT'
const NO_PERMISSION_GRANTS = ['products.view']

/** Makes (or refreshes) the no-permission member; returns a fresh password. */
async function ensureNoPermissionProfile(): Promise<string> {
  const password = `${randomBytes(18).toString('base64url')}-Aa9!`
  const client = new pg.Client({ connectionString: adminDatabaseUrl() })
  await client.connect()
  try {
    await client.query('BEGIN')
    await client.query(`INSERT INTO "Role" (id, key, name, description, permissions, "isSystem", "requireMfa", "createdAt", "updatedAt")
      VALUES ($1, $2, 'ISR v2 test: no fulfillment', 'Test only: may see products, nothing in Inbound, Stock or Replenishment.', $3, false, false, now(), now())
      ON CONFLICT (key) DO UPDATE SET permissions = EXCLUDED.permissions, "updatedAt" = now()`, [randomUUID(), NO_PERMISSION_ROLE, NO_PERMISSION_GRANTS])
    const role = (await client.query(`SELECT id FROM "Role" WHERE key = $1`, [NO_PERMISSION_ROLE])).rows[0].id as string
    const hash = await hashPassword(password)
    const user = (await client.query(`INSERT INTO "UserProfile" (id, email, "displayName", "passwordHash", status, "updatedAt")
      VALUES ($1, $2, 'No fulfillment tester', $3, 'active', now())
      ON CONFLICT (email) DO UPDATE SET "passwordHash" = EXCLUDED."passwordHash", status = 'active', "updatedAt" = now()
      RETURNING id`, [`isr2_noperm_${randomUUID()}`, NO_PERMISSION_EMAIL, hash])).rows[0].id as string
    await client.query(`DELETE FROM "UserRole" WHERE "userId" = $1`, [user])
    await client.query(`INSERT INTO "UserRole" (id, "userId", "roleId") VALUES ($1, $2, $3)`, [randomUUID(), user, role])
    let member = (await client.query(`SELECT id FROM "WorkspaceMembership" WHERE "workspaceId" = $1 AND "userId" = $2`, [WORKSPACE, user])).rows[0]?.id as string | undefined
    if (!member) {
      member = randomUUID()
      await client.query(`INSERT INTO "WorkspaceMembership" (id, "workspaceId", "userId", status, "updatedAt") VALUES ($1, $2, $3, 'active', now())`, [member, WORKSPACE, user])
    }
    await client.query(`DELETE FROM "WorkspaceMemberRole" WHERE "membershipId" = $1`, [member])
    await client.query(`INSERT INTO "WorkspaceMemberRole" ("membershipId", "roleId") VALUES ($1, $2)`, [member, role])
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    await client.end()
  }
  return password
}

async function saveSession(base: string, email: string, password: string, path: string) {
  process.env.STUDIO_TEST_EMAIL = email
  process.env.STUDIO_TEST_PASSWORD = password
  const browser = await chromium.launch()
  try {
    const page = await authenticatedStudioPage(browser, { base, viewport: { width: 1440, height: 900 }, colorScheme: undefined })
    await page.context().storageState({ path })
  } finally {
    await browser.close()
  }
}

export default async function globalSetup(_config: FullConfig) {
  const base = isr2BaseUrl()
  const page = lockedPage()
  if (!page || !(ISR_PAGES as readonly string[]).includes(page)) {
    throw new Error('Run ISR v2 specs through scripts/isr2/stack.sh e2e --tree <tree> --page <inbound|stock|replenishment>: it holds the page lock')
  }
  const seed = isr2Seed()
  if (seed.workspace !== WORKSPACE) throw new Error(`isr2-seed.json is for ${seed.workspace}, not ${WORKSPACE}`)
  if (!seed[page as 'inbound']) throw new Error(`isr2-seed.json holds no ${page} seed: run stack.sh reseed ${page}`)

  process.env.SMOKE_SEED ??= smokeJsonPath()
  const smoke = smokeSeed()

  // Owner: sign in, prove the stack by the nonce, save the session.
  process.env.STUDIO_TEST_EMAIL = smoke.email
  process.env.STUDIO_TEST_PASSWORD = smoke.password
  const browser = await chromium.launch()
  try {
    const page = await authenticatedStudioPage(browser, { base, viewport: { width: 1440, height: 900 }, colorScheme: undefined })
    const first = smoke.products[WORKSPACE]?.[0]
    if (!first) throw new Error(`smoke.json holds no product for ${WORKSPACE}`)
    await page.goto(`${base}/w/${WORKSPACE}/products`)
    await expect(page.getByText(first.name).first(), `the seeded nonce ${smoke.nonce} did not come back through the UI — refusing to run against an unknown stack`).toBeVisible({ timeout: 60_000 })
    await page.context().storageState({ path: storageStatePath('owner', base) })
  } finally {
    await browser.close()
  }

  // No-permission member of the same business.
  const password = await ensureNoPermissionProfile()
  await saveSession(base, NO_PERMISSION_EMAIL, password, storageStatePath('no-permission', base))
  delete process.env.STUDIO_TEST_EMAIL
  delete process.env.STUDIO_TEST_PASSWORD
}
