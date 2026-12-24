import { z } from 'zod'
import type { UserStatus } from '@nexus/factory-db'
import { PARTNER_KINDS } from '@nexus/factory-domain/auth/partners/kinds'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { inviteContract } from '../invitations/contract'

/** The user list and the lifecycle commands (features PLT-015, PLT-016, PLT-070). */

export const USER_STATUSES = ['INVITED', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED'] as const satisfies readonly UserStatus[]

export const userView = output({
  id: id(),
  email: z.string(),
  displayName: z.string(),
  locale: z.string(),
  status: z.enum(USER_STATUSES),
  /** The live role assignments (platform/auth/roles). */
  roles: z.array(
    output({
      assignmentId: id(),
      roleId: id(),
      roleKey: z.string(),
      roleName: z.string(),
      allCompanies: z.boolean(),
      companyIds: z.array(id()),
      siteIds: z.array(id()),
      partyIds: z.array(id()),
      validTo: instant().nullable(),
    }),
  ),
  /** Two-factor is set up. */
  mfaEnabled: z.boolean(),
  lastSignInAt: instant().nullable(),
  /** The open invitation's expiry, for an invited user. */
  invitationExpiresAt: instant().nullable(),
  /** No mail reaches this person: none goes to their address, or the last one came back (`why`), and since when; null: mail arrives, as far as we know. */
  noMail: output({ why: z.enum(['BLOCKED', 'CAME_BACK']), since: instant() }).nullable(),
  /** The news of the factory's own bank account that did not reach them by mail and that they did not read in the app; null: none. */
  newsMissed: output({ since: instant(), company: z.string() }).nullable(),
  /** B-W2b-180: OFFICE, or PARTNER (a person of one partner organisation, who signs in to its portal). */
  audience: z.enum(['OFFICE', 'PARTNER']),
  /** B-W2b-180: a partner's organisation (null for the office). */
  partyId: id().nullable(),
  /** B-W2b-180: which portal a partner sees (null for the office). */
  partnerKind: z.enum(PARTNER_KINDS).nullable(),
  /** B-W2b-180: a partner's end of access (PLT-022); null: none. */
  accessUntil: instant().nullable(),
  version: z.number().int(),
})

export const listUsersContract = defineContract({ response: { 200: output({ users: z.array(userView) }) } })

const change = input({
  /** The version the caller read (edit-conflict guard). */
  version: z.number().int().min(1),
  reason: z.string().trim().min(1).max(500).optional(),
})

const changed = output({ id: id(), status: z.enum(USER_STATUSES), version: z.number().int(), sessionsEnded: z.number().int() })

export const userChangeContract = defineContract({
  params: input({ userId: id() }),
  body: change,
  response: { 200: changed },
})

export type UserChangeBody = z.infer<typeof change>

/**
 * owr-b-95: a new single-use sign-in link for an ACTIVE office person (sign-in-link.ts). `delivery`: `sent` / `not_sent`
 * by mail; `link` when no mail can go — then `link` is in this answer, once (the Owner's 12-05 A); a repeated
 * Idempotency-Key answers `already_sent` / `link_given`, never the link again.
 */
export const signInLinkContract = defineContract({
  params: input({ userId: id() }),
  response: {
    200: output({
      userId: id(),
      expiresAt: instant(),
      delivery: z.enum(['sent', 'not_sent', 'link', 'already_sent', 'link_given']),
      /** Only with `link`: the one-time link (72 hours). Never stored, never logged. */
      link: z.string().optional(),
      /** Only with `sent`, for a person who waits for a new phone, or without an authenticator from the own mailbox: the code to tell them by voice, once. Never in the mail, never stored. */
      code: z.string().optional(),
      /** Only with `already_sent`: the link asks a code that the first answer showed. Lost: make another link. */
      codeGone: z.literal(true).optional(),
    }),
  },
})

/** "New phone" (sign-in-link.ts): the old phone and password stop, the roles stay; the answer is the sign-in link's. */
export const newPhoneContract = signInLinkContract

/** A closed login opens again with the roles of its last day (open-again.ts): the invitation's answer, and what came back. */
export const openAgainContract = defineContract({
  params: input({ userId: id() }),
  response: {
    200: inviteContract.response[200].extend({
      rolesBack: z.number().int(),
      /** Roles that did not come back: they ran out, or are put away. */
      rolesLeft: z.array(z.string()),
    }),
  },
})
