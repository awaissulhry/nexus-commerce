import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addTenant, addUser, Browser, codeAt, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../sessions/testing/harness'

/**
 * gh-b-5 (glitch hunt 2026-12-07, BASE B4; design shell.profile two-factor): "Replace authenticator" and "New recovery
 * codes", each after a fresh code. Before, a person whose role requires two-factor (the Owner, an Administrator, every role
 * that sees money) could never move the app to a new phone nor get new recovery codes. Made-up names and example.com only.
 */

let h: Harness
let tenant: TestTenant
const audit = async (action: string) =>
  (await h.db.admin.query(`SELECT after FROM "AuditLog" WHERE action = $1 ORDER BY at, id`, [action])).rows.map((row) => row.after as Record<string, unknown>)
const twoFactorOf = async (userId: string) =>
  (await h.db.admin.query(`SELECT "totpSecretEnc" AS secret, "totpPendingSecretEnc" AS pending, cardinality("recoveryCodeHashes") AS codes, "recoveryCodeHashes" AS hashes FROM "User" WHERE id = $1`, [userId])).rows[0]!

beforeAll(async () => {
  h = await startHarness('totp_replace')
  tenant = await addTenant(h, 'kappa')
}, 180_000)

afterAll(async () => {
  await h?.close()
})

describe('an Owner (two-factor required) moves the app to a new phone', () => {
  it('asks a fresh code, then the NEW app\'s code; the old app and the old recovery codes stop; audited without a secret', async () => {
    const owner = await addUser(h, tenant, { email: 'owner@example.com', role: 'owner' })
    const browser = new Browser(h.app)
    await browser.signIn('kappa', owner.email, owner.password)
    const oldSecret = await enrolTotp(h, browser)
    const before = await twoFactorOf(owner.id)

    const asked = await browser.post('/auth/office/totp/replace')
    expect(asked.status).toBe(403)
    expect(asked.body.error.issues).toEqual([{ path: 'stepUp', message: 'Required.' }])

    await stepUp(h, browser, oldSecret)
    const started = await browser.post('/auth/office/totp/replace')
    expect(started.status).toBe(200)
    const newSecret = started.body.secret as string
    expect(newSecret).not.toBe(oldSecret)
    expect(started.body.otpauthUri).toContain('otpauth://totp/')
    expect((await twoFactorOf(owner.id)).secret).toBe(before.secret) // the old app works until the new one is proved

    const oldCode = await browser.post('/auth/office/totp/replace/confirm', { code: codeAt(h.clock, oldSecret) })
    expect(oldCode.status).toBe(400)
    const done = await browser.post('/auth/office/totp/replace/confirm', { code: codeAt(h.clock, newSecret) })
    expect(done.status).toBe(200)
    expect(done.body.recoveryCodes).toHaveLength(10)
    const after = await twoFactorOf(owner.id)
    expect(after.secret).not.toBe(before.secret)
    expect(after.pending).toBeNull()
    expect(after.codes).toBe(10)
    expect(after.hashes).not.toEqual(before.hashes)

    h.clock.advance(30_000)
    expect((await new Browser(h.app).signIn('kappa', owner.email, owner.password, codeAt(h.clock, oldSecret))).status).toBe(401)
    h.clock.advance(30_000)
    expect((await new Browser(h.app).signIn('kappa', owner.email, owner.password, codeAt(h.clock, newSecret))).status).toBe(200)

    expect(await audit('auth.totpReplace')).toEqual([{ totp: 'replaced', recoveryCodes: 10 }])
    expect(JSON.stringify(await audit('auth.totpReplaceStart'))).not.toContain(newSecret)
  })
})

describe('new recovery codes', () => {
  it('asks a fresh code, answers 10 new ones once; the old ones stop', async () => {
    const admin = await addUser(h, tenant, { email: 'admin@example.com', role: 'admin' })
    const browser = new Browser(h.app)
    await browser.signIn('kappa', admin.email, admin.password)
    const secret = await enrolTotp(h, browser)
    const before = await twoFactorOf(admin.id)
    expect((await browser.post('/auth/office/recovery-codes')).status).toBe(403)
    await stepUp(h, browser, secret)
    const renewed = await browser.post('/auth/office/recovery-codes')
    expect(renewed.status).toBe(200)
    expect(renewed.body.recoveryCodes).toHaveLength(10)
    const after = await twoFactorOf(admin.id)
    expect(after.codes).toBe(10)
    expect(after.hashes).not.toEqual(before.hashes)
    expect(after.secret).toBe(before.secret) // the app stays
    const used = renewed.body.recoveryCodes[0] as string
    h.clock.advance(30_000)
    expect((await new Browser(h.app).signIn('kappa', admin.email, admin.password, used)).status).toBe(200)
    expect(await audit('auth.recoveryCodesRenew')).toEqual([{ recoveryCodes: 10 }])
  })

  it('refuses a person whose two-factor is not on', async () => {
    const clerk = await addUser(h, tenant, { email: 'clerk@example.com' })
    const browser = new Browser(h.app)
    await browser.signIn('kappa', clerk.email, clerk.password)
    expect((await browser.post('/auth/office/totp/replace')).status).toBe(409)
    expect((await browser.post('/auth/office/recovery-codes')).status).toBe(409)
    expect((await browser.post('/auth/office/totp/replace/confirm', { code: '123456' })).status).toBe(409)
  })
})
