/** The proof on a public link: its own key, or one worked out from the server's credential key. Every key here is made up. */
import { beforeEach, expect, it, vi } from 'vitest'
import { withWorkspace } from '../../lib/workspace-context.js'
import { proofOf, proves, type ProofPurpose } from './public-proof.js'

const inside = <T>(workspaceId: string, work: () => T) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const proof = (value = 'parcel-1', purpose: ProofPurpose = 'parcel', business = 'one') => inside(business, () => proofOf(purpose, value))
const SERVER = Buffer.alloc(32, 7).toString('base64')
beforeEach(() => { vi.unstubAllEnvs(); vi.stubEnv('NEXUS_PUBLIC_LINK_SECRET', ''); vi.stubEnv('NEXUS_CREDENTIAL_ENC_KEY', '') })

it('🔴 nobody wrote a key down: the server works one out, the same each time, and the proof holds', () => {
  vi.stubEnv('NEXUS_CREDENTIAL_ENC_KEY', SERVER)
  const made = proof()
  expect(made).toMatch(/^[\w-]{32}$/)
  expect(proof()).toBe(made)
  expect(inside('one', () => proves('parcel', 'parcel-1', made))).toBe(true)
})
it('another parcel, another purpose, another business and another server never fit', () => {
  vi.stubEnv('NEXUS_CREDENTIAL_ENC_KEY', SERVER)
  const made = proof()
  expect(inside('one', () => proves('parcel', 'parcel-2', made))).toBe(false)
  expect(inside('one', () => proves('review-mails', 'parcel-1', made))).toBe(false)
  expect(inside('two', () => proves('parcel', 'parcel-1', made))).toBe(false)
  vi.stubEnv('NEXUS_CREDENTIAL_ENC_KEY', Buffer.alloc(32, 8).toString('base64'))
  expect(inside('one', () => proves('parcel', 'parcel-1', made))).toBe(false)
})
it('a key that was written down wins', () => {
  vi.stubEnv('NEXUS_PUBLIC_LINK_SECRET', 'test-only')
  const own = proof()
  vi.stubEnv('NEXUS_CREDENTIAL_ENC_KEY', SERVER)
  expect(proof()).toBe(own)
})
it('no key at all, or a server key that is too short: no proof, and nothing is taken for one', () => {
  for (const server of ['', 'c2hvcnQ=']) {
    vi.stubEnv('NEXUS_CREDENTIAL_ENC_KEY', server)
    expect(proof()).toBeNull()
    for (const given of [null, undefined, '', 'x'.repeat(32)]) expect(inside('one', () => proves('parcel', 'parcel-1', given))).toBe(false)
  }
})
