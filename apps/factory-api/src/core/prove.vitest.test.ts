import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { checkSecondFactor } from '../platform/auth/office/second-factor'
import { duringWrite, type Asking } from './only-tell'
import { matchesPortalCode, verifyPassword, verifyPin } from './prove'

const SRC = fileURLToPath(new URL('..', import.meta.url))
const TRIES: Record<string, () => unknown> = {
  password: () => verifyPassword('made-up', null),
  PIN: () => verifyPin('123456', null, {} as never),
  'mailed code': () => matchesPortalCode(new Uint8Array(32), {} as never, '123456', null),
  'second factor': () => checkSecondFactor({} as never, { totpSecretEnc: null, totpLastStep: null, recoveryCodeHashes: [] }, '123456', new Date(0), { recovery: true }),
}

describe('a PIN, a password and a code are tried by an act only', () => {
  it.each(Object.entries(TRIES))('a request that only asks what was done tries no %s', async (_, attempt) => {
    const now: Asking = { refused: false, toldAgain: false }
    const tried = new Promise<PromiseSettledResult<unknown>>((done) => duringWrite({ of: 'made-up', actorId: 'a-1', asking: now }, () => void Promise.allSettled([(async () => attempt())()]).then(([one]) => done(one!))))
    expect((await tried).status).toBe('rejected')
    expect(now.refused).toBe(true)
  })

  it('an act tries them as ever', async () => {
    expect((await verifyPassword('made-up', null)).ok).toBe(false)
    expect(matchesPortalCode(new Uint8Array(32), {} as never, '123456', null)).toBe(false)
  })

  it('nothing of ours compares one by another way', () => {
    const asks = (name: string, text: string) => new RegExp(`import[^;]*?\\b${name}\\b[^;]*?from '@nexus/factory-domain`).test(text)
    const other = (name: string) =>
      readdirSync(SRC, { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.ts') && !file.includes('.test.') && !file.includes('testing') && file !== 'core/prove.ts')
        .filter((file) => asks(name, readFileSync(SRC + file, 'utf8').replace(/\n(?=import)/g, ';\n')))
    expect(['verifyPin', 'verifyPassword', 'matchesPortalCode'].flatMap(other)).toEqual([])
    expect(other('checkTotpCode')).toEqual(['platform/auth/office/second-factor.ts'])
  })
})
