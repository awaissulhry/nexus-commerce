/**
 * The mail seam of office sign-in (features PLT-015, PLT-070). Invitations and password resets make a single-use link;
 * the API hands a message to the mailer after the command that made the link committed. The mailer is email out's
 * (`emailAuthMailer`, platform/email-out/auth-mail.ts, the default of createOfficeAuth): it composes the mail in memory,
 * records an EmailOutbound row without the body or the link, and sends it through the gateway (SES; a FAKE account's
 * in-memory mailbox in local and test runs, where tests read the link). A link never appears in an API answer, a
 * command result or receipt, an audit row, an event, the gateway ledger or a log.
 *
 * ONE exception, the Owner's answer A of 2026-12-05 (no-stops S10, owr-b-95): while no mail can go (the tenant has no
 * ready sending identity: an own server before its mail), an invitation (`POST /auth/invitations`, users.invite) and an
 * administrator's new sign-in link (`POST /auth/users/:userId/sign-in-link`, users.resetPassword) answer the link ONCE,
 * only to the administrator who asked, after their fresh two-factor code (step-up), for them to give by hand. It works
 * once, for 72 hours. Still never stored (only its hash), never in a command result or receipt, an audit row, an event,
 * the ledger or a log; a repeat of the same request never shows it again. When mail can go, it goes by mail only.
 * The same answer A holds for PORTAL people (glitch hunt C1, platform/auth/partners/hand-link.ts): the office's portal
 * invitation, "the invitation again" and a portal person's sign-in link (`POST /partners/:partyId/people/:userId/
 * sign-in-link`, partners.invite) answer the portal's own sign-in link ONCE, after a fresh code; it works once, for 15
 * minutes (the database's rule for every portal code).
 *
 * A message lost after the commit (a crash, SES down) is sent again by asking again (a new invitation, a new reset):
 * the link is not stored anywhere it could be sent from later.
 */

export type AuthMessage =
  | {
      readonly kind: 'invitation'
      readonly tenantId: string
      readonly userId: string
      readonly to: string
      /** The accept link, with the token in its fragment (`…/accept-invitation#token=…`). */
      readonly link: string
      readonly expiresAt: Date
      readonly invitedById: string | null
    }
  | {
      readonly kind: 'password_reset'
      readonly tenantId: string
      readonly userId: string
      readonly to: string
      readonly link: string
      readonly expiresAt: Date
      /** The administrator who sends it ("New sign-in link"); left out: the person asked for it themselves, without a login. */
      readonly sentById?: string
    }

export interface AuthMailer {
  deliver(message: AuthMessage): Promise<void>
  /** owr-b-95: whether a sign-in mail of this tenant can go now (a ready sending identity) and, with `to`, reach that address (not blocked). Absent: it always can. */
  canDeliver?(tenantId: string, to?: string): Promise<boolean>
  /**
   * Does a sign-in mail leave a copy in a mailbox that people of the factory open (its own Gmail: "Sent")? Then an invitation asks a code
   * too, told by voice. Absent: it leaves none.
   */
  leavesCopy?(tenantId: string): Promise<boolean>
}
