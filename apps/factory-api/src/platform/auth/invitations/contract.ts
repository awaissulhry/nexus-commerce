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

export const inviteContract = defineContract({
  body: input({
    email: z.string().trim().min(3).max(320),
    displayName: z.string().trim().min(1).max(200),
    locale: z.string().regex(/^[a-z]{2}(?:-[A-Z]{2})?$/).optional(),
    /** The person's first roles, each with its scope. Naming any needs roles.assign as well. */
    roles: z.array(assignmentInput).max(20).default([]),
  }),
  /**
   * The link goes to the mail seam (sessions/mail.ts), never into this answer. `delivery`: `sent` now, `not_sent` when
   * the mailer refused it (owr-b-94: no verified sending identity, or it failed; the person is invited, nobody got the
   * link), or `already_sent` for a repeated Idempotency-Key (the first request handled it; no second mail).
   */
  response: { 200: output({ invitation: invitationView, delivery: z.enum(['sent', 'not_sent', 'already_sent']) }) },
})

export const revokeInvitationContract = defineContract({
  params: input({ invitationId: id() }),
  response: { 200: output({ id: id(), revokedAt: instant() }) },
})

export const previewInvitationContract = defineContract({
  body: input({ token: tokenText }),
  response: { 200: output({ tenant: output({ name: z.string() }), email: z.string(), displayName: z.string(), expiresAt: instant() }) },
})

export const acceptInvitationContract = defineContract({
  body: input({
    token: tokenText,
    password: z.string().min(1).max(1024),
    displayName: z.string().trim().min(1).max(200).optional(),
  }),
  response: { 200: signedInBody },
})

export type InviteBody = z.infer<typeof inviteContract.body>
export type AcceptInvitationBody = z.infer<typeof acceptInvitationContract.body>
