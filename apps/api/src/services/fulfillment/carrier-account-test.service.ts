/**
 * Outbound v2 — Carriers, Accounts tab: "Test" on a secondary Sendcloud account (POST /fulfillment/carriers/:code/
 * accounts/:id/test, CR.25).
 *
 * The account's outcome (lastVerifiedAt, or lastError + lastErrorAt) is written BEFORE the answer leaves: the screen
 * reads the accounts again right after the answer, and a write still on its way showed the old "Last test" (lead FIX C
 * item 5). A failed write fails the request (500) instead of answering "works" over a row that says otherwise.
 *
 * Never a key in the answer: only ok, the reason, the server's mode and the account's label.
 */
import prisma from '../../db.js'
import { decryptSecret, isEncrypted } from '../../lib/crypto.js'

export interface AccountRow {
  id: string
  carrierId: string
  accountLabel: string
  isActive: boolean
  credentialsEncrypted: string | null
}

type Verify = (creds: { publicKey: string; privateKey: string; integrationId?: number }) =>
  Promise<{ ok: true; username: string } | { ok: false; reason: string; status?: number }>

export interface AccountTestDeps {
  findAccount: (id: string) => Promise<AccountRow | null>
  /** Writes the account's test outcome; awaited before the answer. */
  saveOutcome: (id: string, data: { lastVerifiedAt?: Date; lastError: string | null; lastErrorAt: Date | null }) => Promise<unknown>
  verify: Verify
  mode: () => { dryRun: boolean; env: string }
  decrypt?: (blob: string) => string
}

export interface AccountTestAnswer {
  status: number
  body: Record<string, unknown>
  /** For the audit log; null when no Sendcloud check ran. */
  audit: { carrierId: string; accountLabel: string; after: Record<string, unknown>; dryRun: boolean; env: string } | null
}

const prismaDeps = (): Pick<AccountTestDeps, 'findAccount' | 'saveOutcome'> => ({
  findAccount: (id) => prisma.carrierAccount.findUnique({
    where: { id }, select: { id: true, carrierId: true, accountLabel: true, isActive: true, credentialsEncrypted: true },
  }),
  saveOutcome: (id, data) => prisma.carrierAccount.update({ where: { id }, data }),
})

export async function testCarrierAccount(id: string, deps: Partial<AccountTestDeps> & Pick<AccountTestDeps, 'verify' | 'mode'>): Promise<AccountTestAnswer> {
  const d = { ...prismaDeps(), ...deps }
  const decrypt = d.decrypt ?? ((blob: string) => (isEncrypted(blob) ? decryptSecret(blob) : blob))
  const fail = async (status: number, reason: string, code?: string): Promise<AccountTestAnswer> => {
    await d.saveOutcome(id, { lastError: reason, lastErrorAt: new Date() })
    return { status, body: { ok: false, error: reason, ...(code ? { code } : {}) }, audit: null }
  }

  const account = await d.findAccount(id)
  if (!account) return { status: 404, body: { ok: false, error: 'Account not found' }, audit: null }
  if (!account.isActive) return { status: 400, body: { ok: false, error: 'Account is inactive' }, audit: null }
  if (!account.credentialsEncrypted) return fail(400, 'No credentials saved on this account', 'CREDENTIALS_MISSING')

  let plaintext: string
  try {
    plaintext = decrypt(account.credentialsEncrypted)
  } catch {
    return fail(500, 'Credentials failed integrity check', 'CREDENTIAL_DECRYPT_FAILED')
  }
  let parsed: { publicKey?: string; privateKey?: string; integrationId?: number }
  try {
    parsed = JSON.parse(plaintext)
  } catch {
    return { status: 500, body: { ok: false, error: 'Credentials are unreadable' }, audit: null }
  }
  if (!parsed.publicKey || !parsed.privateKey) return fail(400, 'Credentials missing publicKey / privateKey', 'CREDENTIAL_INCOMPLETE')

  const result = await d.verify({ publicKey: parsed.publicKey, privateKey: parsed.privateKey, integrationId: parsed.integrationId })
  const mode = d.mode()
  if (result.ok === true) await d.saveOutcome(id, { lastVerifiedAt: new Date(), lastError: null, lastErrorAt: null })
  else await d.saveOutcome(id, { lastError: result.reason, lastErrorAt: new Date() })

  return {
    status: 200,
    body: { ...result, dryRun: mode.dryRun, env: mode.env, accountLabel: account.accountLabel },
    audit: {
      carrierId: account.carrierId,
      accountLabel: account.accountLabel,
      after: result.ok === true ? { ok: true, username: result.username } : { ok: false, reason: result.reason },
      dryRun: mode.dryRun,
      env: mode.env,
    },
  }
}
