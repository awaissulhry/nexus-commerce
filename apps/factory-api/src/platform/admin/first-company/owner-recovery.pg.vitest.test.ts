import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { COMMAND_SETTINGS } from '../../../core/command'
import { addUser, Browser, enrolTotp, startHarness, WEB_ORIGIN, type Harness, type TestTenant } from '../../auth/sessions/testing/harness'
import { SIGN_IN_LINK_TTL_MS } from '../../auth/users/sign-in-link'
import { FirstCompanyError, makeFirstCompany, ownerResetTwoFactor, ownerSignInLink, type FirstCompany, type FirstCompanyInput } from './first-company'

/**
 * gh-b-4 (glitch hunt 12-07, BASE B3): the Owner alone on the own server (mail off) forgot the password, or lost the phone
 * and the recovery codes. From the server machine: `first-company --owner-sign-in-link` and `--owner-reset-two-factor`.
 * Only for an ACTIVE office person who holds the Owner role. Made-up names and example.com only.
 * Run with `node scripts/factory/run-pg-tests.mjs platform/admin/first-company`.
 */

type Row = Record<string, any>
const PASSWORD = 'amber-meadow-compass-38'
const INPUT: FirstCompanyInput = {
  slug: 'calm-thread',
  name: 'Calm Thread',
  companyCode: 'calm',
  legalName: 'Calm Thread S.r.l.',
  ownerEmail: 'owner@example.com',
  ownerName: 'Bea Owner',
  webOrigin: WEB_ORIGIN,
}

let h: Harness
let made: FirstCompany
const admin = async (text: string, values: unknown[] = []): Promise<Row[]> => (await h.db.admin.query(text, values)).rows as Row[]
const settings = () => ({ ...COMMAND_SETTINGS, clock: h.clock })
const tokenOf = (link: string) => decodeURIComponent(link.split('#token=')[1]!)
async function guestPost(path: string, body: unknown) {
  const guest = new Browser(h.app)
  await guest.get('/auth/csrf')
  return guest.post(path, body)
}
const refusal = async (run: Promise<unknown>) => {
  try {
    await run
    return 'no refusal'
  } catch (error) {
    expect(error).toBeInstanceOf(FirstCompanyError)
    return (error as Error).message
  }
}

beforeAll(async () => {
  h = await startHarness('owner_recovery')
  made = await makeFirstCompany(h.database, INPUT, settings())
}, 120_000)

afterAll(async () => {
  await h?.close()
})

describe('refusals', () => {
  it('refuses an Owner who never signed in (that is --new-owner-link), an unknown business or address, a bad input', async () => {
    expect(await refusal(ownerSignInLink(h.database, { slug: INPUT.slug, email: INPUT.ownerEmail, webOrigin: WEB_ORIGIN }, settings()))).toContain('is invited in calm-thread: this command is for an active Owner (an Owner who never signed in: --new-owner-link)')
    expect(await refusal(ownerResetTwoFactor(h.database, { slug: 'no-such-business', email: INPUT.ownerEmail }, settings()))).toBe('No business no-such-business on this database. Nothing was changed.')
    expect(await refusal(ownerResetTwoFactor(h.database, { slug: INPUT.slug, email: 'nobody@example.com' }, settings()))).toBe('Nobody in calm-thread signs in as nobody@example.com. Nothing was changed.')
    expect(await refusal(ownerSignInLink(h.database, { slug: 'X', email: 'not-an-address', webOrigin: WEB_ORIGIN }, settings()))).toContain('No Owner sign-in link: slug:')
    expect(await refusal(ownerSignInLink(h.database, { slug: INPUT.slug, email: INPUT.ownerEmail, webOrigin: 'factory.example.com' }, settings()))).toContain('web origin')
    // the Owner joins (the first link), for the rest of the file
    expect((await guestPost('/auth/invitations/accept', { token: tokenOf(made.link), password: PASSWORD })).status).toBe(200)
  })

  it('refuses an active person who is not an Owner', async () => {
    const tenant: TestTenant = { id: made.tenantId, slug: INPUT.slug, companies: [{ id: made.companyId, code: INPUT.companyCode }] }
    await addUser(h, tenant, { email: 'clerk@example.com', role: 'sales' })
    expect(await refusal(ownerSignInLink(h.database, { slug: INPUT.slug, email: 'clerk@example.com', webOrigin: WEB_ORIGIN }, settings()))).toContain('does not hold the Owner role in calm-thread')
    expect(Number((await admin(`SELECT count(*) FROM "PasswordReset"`))[0]!.count)).toBe(0)
  })
})

describe('the Owner forgot the password', () => {
  it('a single-use 72-hour link to choose a new password; earlier links stop; audited without the secret', async () => {
    const first = await ownerSignInLink(h.database, { slug: ` ${INPUT.slug} `, email: ' Owner@Example.com ', webOrigin: WEB_ORIGIN }, settings())
    expect(first).toMatchObject({ tenantId: made.tenantId, ownerId: made.ownerId, earlierLinksStopped: 0 })
    expect(Date.parse(first.expiresAt)).toBe(h.clock.now().getTime() + SIGN_IN_LINK_TTL_MS)
    expect(first.link).toMatch(new RegExp(`^${WEB_ORIGIN}/reset-password#token=`))
    const second = await ownerSignInLink(h.database, { slug: INPUT.slug, email: INPUT.ownerEmail, webOrigin: WEB_ORIGIN }, settings())
    expect(second.earlierLinksStopped).toBe(1)
    expect((await guestPost('/auth/office/password/reset', { token: tokenOf(first.link), password: 'quiet-river-lantern-52' })).status).not.toBe(200)
    expect((await guestPost('/auth/office/password/reset', { token: tokenOf(second.link), password: 'quiet-river-lantern-52' })).body).toEqual({ status: 'password_set' })
    expect((await guestPost('/auth/office/password/reset', { token: tokenOf(second.link), password: 'another-river-lantern-53' })).status).not.toBe(200)

    const audits = await admin(`SELECT action, "actorId", after FROM "AuditLog" WHERE action = 'org.firstCompany.ownerSignInLink' ORDER BY at, id`)
    expect(audits).toHaveLength(2)
    expect(audits[0]).toMatchObject({ actorId: made.ownerId, after: { userId: made.ownerId, kind: 'REQUESTED', fromTheServer: true, earlierLinksStopped: 0 } })
    const secret = tokenOf(second.link).split('.').at(-1)!
    expect(JSON.stringify(await admin(`SELECT after, before FROM "AuditLog"`))).not.toContain(secret)
  })
})

describe('the Owner lost the phone and the recovery codes', () => {
  it('clears the authenticator and the codes, ends every session; the next sign-in asks for a new authenticator', async () => {
    const browser = new Browser(h.app)
    expect((await browser.signIn(INPUT.slug, INPUT.ownerEmail, 'quiet-river-lantern-52')).body.status).toBe('signed_in')
    await enrolTotp(h, browser)
    expect((await admin(`SELECT "totpConfirmedAt" IS NOT NULL AS on, cardinality("recoveryCodeHashes") AS codes FROM "User" WHERE id = $1`, [made.ownerId]))[0]).toMatchObject({ on: true })

    const reset = await ownerResetTwoFactor(h.database, { slug: INPUT.slug, email: INPUT.ownerEmail }, settings())
    expect(reset).toMatchObject({ tenantId: made.tenantId, ownerId: made.ownerId })
    expect(reset.sessionsEnded).toBeGreaterThan(0)
    expect((await admin(`SELECT "totpSecretEnc" IS NULL AS gone, "totpConfirmedAt" IS NULL AS off, cardinality("recoveryCodeHashes") AS codes FROM "User" WHERE id = $1`, [made.ownerId]))[0]).toEqual({ gone: true, off: true, codes: 0 })
    expect((await browser.get('/auth/office/me')).status).toBe(401)
    const audit = await admin(`SELECT "actorId", before, after FROM "AuditLog" WHERE action = 'org.firstCompany.ownerResetTwoFactor'`)
    expect(audit).toEqual([{ actorId: made.ownerId, before: { twoFactor: true }, after: { twoFactor: false, recoveryCodes: 0, sessionsEnded: reset.sessionsEnded, fromTheServer: true } }])

    const again = new Browser(h.app)
    const signedIn = await again.signIn(INPUT.slug, INPUT.ownerEmail, 'quiet-river-lantern-52')
    expect(signedIn.body.status).toBe('signed_in') // the password; the role then sends them to set up a new authenticator
  })
})
