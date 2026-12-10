/**
 * Carriers › Accounts › Test (lead FIX C item 5): the account's outcome is written before the answer, on every branch
 * that writes one; a failed write is not answered as a pass; no key leaves in the answer.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../db.js', () => ({ default: {} }))

const { testCarrierAccount } = await import('./carrier-account-test.service.js')

const ACCOUNT = { id: 'a1', carrierId: 'c1', accountLabel: 'North', isActive: true, credentialsEncrypted: 'blob' }
const KEYS = JSON.stringify({ publicKey: 'pub-123', privateKey: 'priv-456' })

/** A stand-in store whose write lands only after a delay, and a log of what happened in which order. */
function harness(over: { account?: typeof ACCOUNT | null; plaintext?: string; decryptThrows?: boolean; ok?: boolean; writeFails?: boolean } = {}) {
  const log: string[] = []
  const deps = {
    findAccount: async () => (over.account === undefined ? ACCOUNT : over.account),
    saveOutcome: async (_id: string, data: Record<string, unknown>) => {
      await new Promise((r) => setTimeout(r, 20))
      if (over.writeFails) throw new Error('write failed')
      log.push(`saved ${data.lastError ? `error:${data.lastError}` : 'verified'}`)
    },
    verify: async () => (over.ok === false ? { ok: false as const, reason: 'HTTP 401' } : { ok: true as const, username: 'u' }),
    mode: () => ({ dryRun: true, env: 'sandbox' }),
    decrypt: () => { if (over.decryptThrows) throw new Error('bad'); return over.plaintext ?? KEYS },
  }
  const run = async () => { const a = await testCarrierAccount('a1', deps); log.push('answered'); return a }
  return { log, run }
}

describe('an account test writes its outcome before it answers', () => {
  it('a pass: lastVerifiedAt is saved, then the answer (with no key in it)', async () => {
    const h = harness()
    const a = await h.run()
    expect(h.log).toEqual(['saved verified', 'answered'])
    expect(a.status).toBe(200)
    expect(a.body).toMatchObject({ ok: true, dryRun: true, env: 'sandbox', accountLabel: 'North' })
    expect(JSON.stringify(a.body)).not.toMatch(/pub-123|priv-456/)
  })

  it('a refusal from Sendcloud: the error is saved, then the answer', async () => {
    const h = harness({ ok: false })
    const a = await h.run()
    expect(h.log).toEqual(['saved error:HTTP 401', 'answered'])
    expect(a.body).toMatchObject({ ok: false, reason: 'HTTP 401' })
  })

  it('no keys, keys that do not decrypt, incomplete keys: each saved before its refusal', async () => {
    for (const [over, status, code] of [
      [{ account: { ...ACCOUNT, credentialsEncrypted: null } }, 400, 'CREDENTIALS_MISSING'],
      [{ decryptThrows: true }, 500, 'CREDENTIAL_DECRYPT_FAILED'],
      [{ plaintext: JSON.stringify({ publicKey: 'p' }) }, 400, 'CREDENTIAL_INCOMPLETE'],
    ] as const) {
      const h = harness(over as never)
      const a = await h.run()
      expect(h.log[0]).toMatch(/^saved error:/)
      expect(h.log[1]).toBe('answered')
      expect(a).toMatchObject({ status, body: { ok: false, code } })
    }
  })

  it('a failed write is not answered as a pass', async () => {
    await expect(harness({ writeFails: true }).run()).rejects.toThrow('write failed')
  })

  it('a missing or switched-off account writes nothing', async () => {
    const gone = harness({ account: null })
    expect((await gone.run()).status).toBe(404)
    expect(gone.log).toEqual(['answered'])
    const off = harness({ account: { ...ACCOUNT, isActive: false } })
    expect((await off.run()).body).toMatchObject({ error: 'Account is inactive' })
    expect(off.log).toEqual(['answered'])
  })
})
