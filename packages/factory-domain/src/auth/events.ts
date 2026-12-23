import { z } from 'zod'
import { defineEvent } from '../events/define'

/**
 * The office's own logins. apps/factory-api's platform/auth emits them in the command that finds it (ids only).
 *
 *   user.code_tries_ended   five wrong codes ended a mailed link that asks the code the office told (an invitation, a new password).
 *                           The best sign that somebody else reads the mail: who sent the link hears it (auth/office/notices.ts)
 *   user.password_by_link   somebody opened a password link and set a new password: the person and the Owners hear it, so a link in the
 *                           wrong hands is noticed the same day
 */
export const TOLD_CODE_LINKS = ['INVITATION', 'PASSWORD'] as const
export type ToldCodeLink = (typeof TOLD_CODE_LINKS)[number]

export const events = [
  defineEvent({
    type: 'user.code_tries_ended',
    context: 'auth',
    description: 'Five wrong codes ended the mailed link of an office person.',
    payload: z.strictObject({ userId: z.uuid(), link: z.enum(TOLD_CODE_LINKS), linkId: z.uuid() }),
  }),
  defineEvent({
    type: 'user.password_by_link',
    context: 'auth',
    description: 'An office person’s password was changed by a link.',
    payload: z.strictObject({ userId: z.uuid() }),
  }),
] as const
