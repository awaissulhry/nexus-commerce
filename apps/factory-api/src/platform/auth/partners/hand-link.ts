import { randomBytes } from 'node:crypto'
import { mintPortalToken, portalTokenHash, type PortalToken } from '@nexus/factory-domain/auth/portal/token'
import type { CommandTools } from '../../../core/command'
import { issueCode } from '../portal/store'

/**
 * Glitch hunt C1 (2026-12-07): the Owner's answer A of 2026-12-05 (owr-b-95, #2824: with mail off an office person's link
 * is shown once to the administrator), here for PORTAL people. A portal person signs in with an e-mail code only (Owner
 * answer C3). While no mail can go (the tenant has no ready sending identity: an own server before its mail), nobody of a
 * customer, a tannery or a workshop could get in. Now the office makes a portal sign-in link for one person who joined (and
 * for the guest accountant with the invitation, modules/accounting/guest) — and it is answered ONCE, only to the office
 * person who asked, after their fresh two-factor code, for them to give by hand (a phone, WhatsApp). The FIRST visit of an
 * invited person has the invitation's own link instead (portal/welcome.ts: it lives as long as the invitation).
 *
 * The link is the portal's own sign-in link: a SIGN_IN code row whose link hash is the token's; its code is a hash of
 * random bytes nobody holds, so only the link opens it. It replaces the person's earlier codes and links (issueCode), lives
 * 15 minutes (the database's rule for every portal code) and opens ONE session (`POST /portal/signin/link`), which accepts an
 * open invitation as a mailed link does. The token is never stored (its hash only), never in a command result or receipt,
 * an audit row, an event or a log; a repeat of the same request never shows it again. When mail can go, there is no link
 * by hand: the person asks for a code on the sign-in page.
 */

export type HandLinkWhy = 'INVITE' | 'RESEND' | 'SIGN_IN_LINK'

/** The token of a portal sign-in link for one person of one company's portal (minted in memory; only its hash is stored). */
export function handLinkToken(ids: { readonly tenantId: string; readonly companyId: string; readonly userId: string }): PortalToken {
  return mintPortalToken('link', { tenantId: ids.tenantId, scopeId: ids.companyId, userId: ids.userId })
}

/** A code hash no typed code can match: the link alone opens the row. */
const noCodeHash = (): string => `hand-link:${randomBytes(32).toString('hex')}`

/** Inside a command: the link's code row (the person's earlier codes stop) and its audit row; answers when it ends. */
export async function writeHandLink(tools: Pick<CommandTools, 'tx' | 'now' | 'audit'>, token: PortalToken, input: { readonly companyId: string; readonly userId: string; readonly why: HandLinkWhy }): Promise<string> {
  const issued = await issueCode(tools.tx, { userId: input.userId, purpose: 'SIGN_IN', codeHash: noCodeHash(), linkTokenHash: portalTokenHash(token.value), now: tools.now, ipHash: null })
  tools.audit({ recordType: 'PortalSignInCode', recordId: issued.id, companyId: input.companyId, after: { purpose: 'SIGN_IN', expiresAt: issued.expiresAt, replaced: issued.replaced, linkGivenByHand: true, why: input.why } })
  return issued.expiresAt
}

/** The link's address on the portal (the landing that previews it, then Continue uses it). */
export const HAND_LINK_PATH = '/p/signin/continue'
