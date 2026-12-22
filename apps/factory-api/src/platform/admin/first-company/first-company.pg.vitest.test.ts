import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { OWNER_TEMPLATE } from '@nexus/factory-domain/auth/roles/custom'
import { SYSTEM_ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import { START_FISCAL_KINDS, START_KINDS } from '@nexus/factory-domain/numbering/start'
import { STARTER_CLASSES } from '@nexus/factory-domain/plant/starter'
import { REASON_CODE_LISTS, REASON_LISTS, SCAN_REASON_LISTS, type ReasonList } from '@nexus/factory-domain/reasons/lists'
import { standardReasonsOf } from '@nexus/factory-domain/reasons/standard'
import { COMMAND_SETTINGS } from '../../../core/command'
import { Browser, codeAt, enrolTotp, startHarness, WEB_ORIGIN, type Harness } from '../../auth/sessions/testing/harness'
import { standardReasonsForNewTenants } from '../../reasons/standard'
import { FirstCompanyError, makeFirstCompany, type FirstCompany, type FirstCompanyInput } from './first-company'

/**
 * GOLIVE step 2: on an EMPTY database the command makes one business, and its Owner signs in with two-factor
 * (plan go-live-server-2026-12-01, step 2 "done when"). Made-up names and example.com only.
 * Run with `node scripts/factory/run-pg-tests.mjs platform/admin/first-company`.
 */

type Row = Record<string, any>
const PASSWORD = 'steady-lantern-orchard-47'
const INPUT: FirstCompanyInput = {
  slug: 'acme-tailoring',
  name: 'Acme Tailoring',
  companyCode: 'acme',
  legalName: 'Acme Tailoring S.r.l.',
  vatNumber: 'IT00000000000',
  ownerEmail: ' Owner@Example.com ',
  ownerName: 'Ada Owner',
  // gh-b-6 (B13): not the default, so the company's own language is seen to follow it.
  locale: 'en',
  webOrigin: WEB_ORIGIN,
}

let h: Harness
let made: FirstCompany
let leftTenantId = ''
const admin = async (text: string, values: unknown[] = []): Promise<Row[]> => (await h.db.admin.query(text, values)).rows as Row[]

beforeAll(async () => {
  h = await startHarness('first_company')
  // An earlier run that stopped after the tenant was written (the platform login may not delete one): no person in it.
  leftTenantId = newId()
  await h.database.withScope({ audience: 'platform' }, (client) => client.tenant.create({ data: { id: leftTenantId, slug: INPUT.slug, name: 'Left by a failed run' } }))
  made = await makeFirstCompany(h.database, INPUT, { ...COMMAND_SETTINGS, clock: h.clock })
}, 120_000)

afterAll(async () => {
  await h?.close()
})

describe('the first business of an empty database', () => {
  it('uses the tenant a failed run left, and makes one company, the system roles, the Owner and the files account', async () => {
    expect(made.tenantId).toBe(leftTenantId)
    expect(await admin(`SELECT slug, status::text FROM "Tenant"`)).toEqual([{ slug: 'acme-tailoring', status: 'ACTIVE' }])
    expect(await admin(`SELECT id, code, "legalName", "vatNumber", country, locale FROM "Company"`)).toEqual([
      { id: made.companyId, code: 'ACME', legalName: 'Acme Tailoring S.r.l.', vatNumber: 'IT00000000000', country: 'IT', locale: 'en' },
    ])
    expect(await admin(`SELECT id, email, status::text, "requireMfa", "passwordHash", locale FROM "User"`)).toEqual([
      { id: made.ownerId, email: 'owner@example.com', status: 'INVITED', requireMfa: true, passwordHash: null, locale: 'en' },
    ])
    const systemRoles = await admin(`SELECT key FROM "Role" WHERE system ORDER BY key`)
    expect(systemRoles.map((row) => row.key)).toEqual(SYSTEM_ROLE_TEMPLATES.map((template) => template.key).sort())
    expect(made.rolesCreated).toBe(SYSTEM_ROLE_TEMPLATES.length)
    expect(await admin(`SELECT a."userId", r.key, a."allCompanies", a."validTo" FROM "RoleAssignment" a JOIN "Role" r ON r.id = a."roleId"`)).toEqual([
      { userId: made.ownerId, key: OWNER_TEMPLATE, allCompanies: true, validTo: null },
    ])
    expect(await admin(`SELECT provider::text, code, mode::text, status::text, "companyId" FROM "IntegrationAccount"`)).toEqual([
      { provider: 'R2', code: 'files', mode: 'FAKE', status: 'ACTIVE', companyId: null },
    ])
    expect(await admin(`SELECT "userId", email, "acceptedAt", "revokedAt" FROM "Invitation"`)).toEqual([
      { userId: made.ownerId, email: 'owner@example.com', acceptedAt: null, revokedAt: null },
    ])
  })

  it('gives every reason list its standard reasons at once (gh-b-6, B12); the nightly job then has nothing left to add', async () => {
    const count = (lists: readonly ReasonList[]) => lists.reduce((sum, list) => sum + standardReasonsOf(list).length, 0)
    expect(count(REASON_LISTS)).toBeGreaterThan(0)
    expect(made.reasonsAdded).toBe(count(REASON_LISTS))
    expect(await admin(`SELECT count(*)::int AS n FROM "ReasonCode"`)).toEqual([{ n: count(REASON_CODE_LISTS) }])
    expect(await admin(`SELECT count(*)::int AS n FROM "ScrapReason"`)).toEqual([{ n: count(SCAN_REASON_LISTS) }])
    const silent = { info() {}, warn() {}, error() {} }
    expect(await standardReasonsForNewTenants({ database: h.database, log: silent, clock: h.clock })).toMatchObject({ seeded: 0, added: 0, failed: 0 })
  })

  it('makes the number series of an order but the DDT’s and the invoice’s, and the machine types; no department, size list or site', async () => {
    const kinds = (await admin(`SELECT kind::text AS kind FROM "NumberSeries" WHERE "companyId" = $1`, [made.companyId])).map((row) => row.kind)
    expect(kinds.sort()).toEqual(START_KINDS.filter((kind) => !START_FISCAL_KINDS.includes(kind)).sort())
    expect(made.seriesMade).toBe(kinds.length)
    expect(await admin(`SELECT count(*)::int AS n FROM "MachineClass"`)).toEqual([{ n: STARTER_CLASSES.length }])
    for (const table of ['Department', 'SizeScale', 'Site']) expect(await admin(`SELECT count(*)::int AS n FROM "${table}"`), table).toEqual([{ n: 0 }])
  })

  it('audits every row it made, as one command of the new Owner', async () => {
    const rows = await admin(`SELECT action, "recordType", "actorId", "requestId" FROM "AuditLog" ORDER BY "recordType"`)
    expect(new Set(rows.map((row) => row.action))).toEqual(new Set(['numbering.createSeries', 'org.firstCompany', 'plant.addStarter', 'reasons.addStandard']))
    expect(new Set(rows.map((row) => row.actorId))).toEqual(new Set([made.ownerId]))
    expect(new Set(rows.map((row) => row.requestId)).size).toBe(1)
    expect(rows.map((row) => row.recordType)).toEqual(expect.arrayContaining(['Company', 'Invitation', 'IntegrationAccount', 'ReasonCode', 'Role', 'RoleAssignment', 'ScrapReason', 'User']))
  })

  it('gives a one-time link to the web, which keeps the token out of the server logs (after #)', () => {
    expect(made.link).toMatch(new RegExp(`^${WEB_ORIGIN}/accept-invitation#token=${made.tenantId}\\.${made.ownerId}\\.[A-Za-z0-9_-]+$`))
  })

  it('the Owner opens the link, sets a password, holds nothing until two-factor is set up, then signs in with the code', async () => {
    const token = decodeURIComponent(made.link.split('#token=')[1]!)
    const guest = new Browser(h.app)
    await guest.get('/auth/csrf')
    const accepted = await guest.post('/auth/invitations/accept', { token, password: PASSWORD })
    expect(accepted.status).toBe(200)
    expect(accepted.body).toMatchObject({ status: 'signed_in', mfa: { required: true, satisfied: false } })
    expect((await guest.get('/auth/office/me')).body.permissions).toEqual([])

    const secret = await enrolTotp(h, guest)
    const me = await guest.get('/auth/office/me')
    expect(me.body.mfa).toMatchObject({ enabled: true, required: true, satisfied: true })
    expect(me.body.permissions).toContain('users.invite')
    expect((await guest.get('/auth/users')).status).toBe(200)

    const again = new Browser(h.app)
    expect((await again.signIn(INPUT.slug, 'owner@example.com', PASSWORD)).body.status).toBe('totp_required')
    expect((await again.signIn(INPUT.slug, 'owner@example.com', PASSWORD, codeAt(h.clock, secret))).body.status).toBe('signed_in')

    const reused = new Browser(h.app)
    await reused.get('/auth/csrf')
    expect((await reused.post('/auth/invitations/accept', { token, password: 'another-long-pass-phrase-12' })).status).toBe(404)
  })
})

describe('refusals', () => {
  it('makes the first business only, and never a second Owner in it', async () => {
    const settings = { ...COMMAND_SETTINGS, clock: h.clock }
    await expect(makeFirstCompany(h.database, { ...INPUT, slug: 'second-business' }, settings)).rejects.toThrow(
      new FirstCompanyError('This database already has a business (acme-tailoring): this command makes the first one only.'),
    )
    await expect(makeFirstCompany(h.database, { ...INPUT, ownerEmail: 'other.owner@example.com' }, settings)).rejects.toThrow(/exists already and has people: nothing was changed/)
    expect(await admin(`SELECT count(*)::int AS n FROM "Tenant"`)).toEqual([{ n: 1 }])
    expect(await admin(`SELECT count(*)::int AS n FROM "User"`)).toEqual([{ n: 1 }])
  })

  it('names every bad field at once, before it reads the database', async () => {
    const bad = { slug: 'Not A Slug', name: '', companyCode: 'bad code!', legalName: '', country: 'Italy', ownerEmail: 'nobody', ownerName: '', webOrigin: 'https://factory.example.com/path' }
    await expect(makeFirstCompany(h.database, bad)).rejects.toThrow(
      /slug: .*; name: .*; company code: .*; legal name: .*; country: .*; owner e-mail: .*; owner name: .*; web origin: /,
    )
  })
})
