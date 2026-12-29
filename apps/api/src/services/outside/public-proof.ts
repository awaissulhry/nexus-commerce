/**
 * A short proof on a public link: "this link was made by us, for this one thing, for this one business". It is a keyed hash of
 * what the link names, so a changed number, another purpose or another business never fits.
 *
 * The key is the server's own and has no other use: NEXUS_PUBLIC_LINK_SECRET, or, where nobody wrote one down, a key that is
 * worked out from the server's credential key (HKDF, RFC 5869: it cannot be calculated back, and no other place makes the same
 * one). Never the key of the unsubscribe links: the first kind of those links carried the start of it. Without a key there is no
 * proof and nothing is accepted as one: the pages then show less (no goods, no "send them again"), never more.
 */
import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'

export type ProofPurpose = 'parcel' | 'review-mails'

function keyOf(): string | Buffer | null {
  const own = process.env.NEXUS_PUBLIC_LINK_SECRET?.trim()
  if (own) return own
  const server = Buffer.from(process.env.NEXUS_CREDENTIAL_ENC_KEY?.trim() ?? '', 'base64')
  return server.length < 32 ? null : Buffer.from(hkdfSync('sha256', server, 'nexus', 'public links of parcels and review mails, 1', 32))
}

export function proofOf(purpose: ProofPurpose, value: string): string | null {
  const key = keyOf()
  return key ? createHmac('sha256', key).update([purpose, workspaceIdForQuery(), value].join('\u0000')).digest('base64url').slice(0, 32) : null
}

export function proves(purpose: ProofPurpose, value: string, given: unknown): boolean {
  const wanted = proofOf(purpose, value)
  if (!wanted || typeof given !== 'string' || given.length !== wanted.length) return false
  return timingSafeEqual(Buffer.from(given), Buffer.from(wanted))
}
