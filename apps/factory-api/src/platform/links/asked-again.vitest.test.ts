import type { FastifyRequest } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import type { FactoryDatabase } from '@nexus/factory-db'
import { linkTokenHash, mintLinkToken } from '@nexus/factory-domain/links/token'
import { ASKED_AGAIN_ISSUE, LINK_HEADER, LINK_UNAVAILABLE, linkAuthenticator } from './authenticator'
import { registerLinkAskedAgainCheck, type LinkAskedAgainCheck } from './records'

/**
 * A link we took back because its party is asked again by a newer one says so to who holds its true token; every other dead link, and
 * every wrong token, stays the one 404 that tells nothing. Made-up ids; no database.
 */

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const NOW = new Date('2026-12-17T10:00:00Z')
const [TENANT, PARTY, LINK, REQUEST] = [uuid(1), uuid(2), uuid(3), uuid(4)]
const token = mintLinkToken({ tenantId: TENANT, partyId: PARTY, linkId: LINK }).value
let undo: () => void = () => undefined
afterEach(() => undo())

const row = { id: LINK, companyId: uuid(5), partyId: PARTY, purpose: 'APPROVAL', recordType: 'ApprovalRequest', recordId: REQUEST, tokenHash: linkTokenHash(token), email: null, expiresAt: new Date('2026-12-24T10:00:00Z'), maxUses: 1, uses: 0, revokedAt: NOW as Date | null }

/** What opening the link answers, and in which scope the check read. */
async function open(check: LinkAskedAgainCheck, link: Partial<typeof row> = {}, given: { readonly token?: string; readonly tenant?: string } = {}): Promise<{ readonly code?: string; readonly message?: string; readonly paths: string[]; readonly checked: boolean }> {
  let checked = false
  undo = registerLinkAskedAgainCheck('APPROVAL', async (client, asked) => ((checked = true), check(client, asked)))
  const database = {
    withScope: async (scope: { readonly audience: string }, work: (client: unknown) => unknown) =>
      work(scope.audience === 'platform' ? { tenant: { findUnique: async () => ({ status: given.tenant ?? 'ACTIVE' }) } } : { oneOffLink: { findUnique: async () => ({ ...row, ...link }) } }),
  } as unknown as FactoryDatabase
  const request = { headers: { [LINK_HEADER]: given.token ?? token } } as unknown as FastifyRequest
  const error = await Promise.resolve(linkAuthenticator({ database, clock: { now: () => NOW } as never })(request)).then(
    () => null,
    (reason: { code: string; message: string; issues?: { path: string }[] }) => reason,
  )
  return { code: error?.code, message: error?.message, paths: (error?.issues ?? []).map((issue) => issue.path), checked }
}
const dead = { code: 'not_found', message: LINK_UNAVAILABLE, paths: [] as string[] }

describe('the link of an ask that was asked again', () => {
  it('taken back, and the party is asked again: the same 404, and its one issue says so', async () => {
    expect(await open(async (_client, link) => link.recordId === REQUEST)).toEqual({ ...dead, paths: [ASKED_AGAIN_ISSUE], checked: true })
  })

  it('taken back and not asked again, or the read failed: the 404 that tells nothing', async () => {
    expect(await open(async () => false)).toEqual({ ...dead, checked: true })
    expect(await open(async () => Promise.reject(new Error('made-up')))).toEqual({ ...dead, checked: true })
  })

  it('used, expired, another secret, a suspended business: never looked at', async () => {
    const yes = async () => true
    expect(await open(yes, { revokedAt: null, uses: 1 })).toEqual({ ...dead, checked: false })
    expect(await open(yes, { revokedAt: null, expiresAt: NOW })).toEqual({ ...dead, checked: false })
    expect(await open(yes, {}, { token: mintLinkToken({ tenantId: TENANT, partyId: PARTY, linkId: LINK }).value })).toEqual({ ...dead, checked: false })
    expect(await open(yes, {}, { tenant: 'SUSPENDED' })).toEqual({ ...dead, checked: false })
  })
})
