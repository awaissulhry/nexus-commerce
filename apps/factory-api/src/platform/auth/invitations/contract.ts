import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { signedInBody, tokenText } from '../office/contract'
import { assignmentInput } from '../roles/contract'

/** Invitations by email (feature PLT-015). The link's token travels in bodies only. */

const invitationView = output({
  id: id(),
  userId: id(),
  email: z.string(),
  expiresAt: instant(),
  /** The roles the person was given with the invitation (their assignments exist from now on, live once accepted). */
  roleIds: z.array(id()),
})

const language = z.string().regex(/^[a-z]{2}(?:-[A-Z]{2})?$/)

export const inviteContract = defineContract({
  body: input({
    email: z.string().trim().min(3).max(320),
    displayName: z.string().trim().min(1).max(200),
    /** Absent: the language of the company they are invited to. */
    locale: language.optional(),
    /** The person's first roles, each with its scope. Naming any needs roles.assign as well. */
    roles: z.array(assignmentInput).max(20).default([]),
  }),
  /**
   * The link goes to the mail seam (sessions/mail.ts), never into this answer — but for ONE case: `delivery`: `sent` now,
   * `not_sent` when the mailer refused it (owr-b-94: it failed; the person is invited, nobody got the link), `link` when
   * no mail can go (owr-b-95, the Owner's 12-05 A: `link` is in this answer once, for the administrator to give by hand),
   * or for a repeated Idempotency-Key `already_sent` (mailed by the first request) / `link_given` (shown to it; never
   * again).
   */
  response: {
    200: output({
      invitation: invitationView,
      delivery: z.enum(['sent', 'not_sent', 'link', 'already_sent', 'link_given']),
      /** Only with `link`: the one-time accept link (72 hours). Never stored, never logged. */
      link: z.string().optional(),
      /** Only with `link`: why no mail goes — none can, or this address is blocked. */
      because: z.enum(['NO_MAIL', 'BLOCKED_ADDRESS']).optional(),
      /** Only with `sent` from the factory's own mailbox: the code to tell this person by voice, once. Never in the mail, never stored. */
      code: z.string().optional(),
      /** Only with `already_sent`: the link asks a code that was shown once, by the first answer. Lost: invite the person again. */
      codeGone: z.literal(true).optional(),
    }),
  },
})

export const sendInvitationAgainContract = defineContract({
  params: input({ invitationId: id() }),
  /** `delivery`: `sent`; `not_sent`: the mail did not go (the new link reached nobody); `already_sent`: a repeated key. */
  response: { 200: output({ invitation: output({ id: id(), userId: id(), email: z.string(), expiresAt: instant() }), delivery: z.enum(['sent', 'not_sent', 'already_sent']), /** As for an invitation: the code to tell by voice, once. */ code: z.string().optional(), codeGone: z.literal(true).optional() }) },
})

export const revokeInvitationContract = defineContract({
  params: input({ invitationId: id() }),
  response: { 200: output({ id: id(), revokedAt: instant() }) },
})

export const previewInvitationContract = defineContract({
  body: input({ token: tokenText }),
  response: { 200: output({ tenant: output({ name: z.string() }), email: z.string(), displayName: z.string(), expiresAt: instant(), /** The page asks the code the office told. */ asksCode: z.boolean() }) },
})

export const acceptInvitationContract = defineContract({
  body: input({
    token: tokenText,
    password: z.string().min(1).max(1024),
    /** The code the office told (`asksCode`). */
    code: z.string().trim().max(20).optional(),
    displayName: z.string().trim().min(1).max(200).optional(),
    /** The language they chose to read in (their browser's or the one picked on the page): the app stays in it. Absent: the invitation's. */
    locale: language.optional(),
  }),
  response: { 200: signedInBody },
})

export type InviteBody = z.infer<typeof inviteContract.body>
export type AcceptInvitationBody = z.infer<typeof acceptInvitationContract.body>
