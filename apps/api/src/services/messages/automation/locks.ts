/**
 * Messages › Automatic — the FOUR LOCKS before a message goes to a buyer without a person. Each one alone stops it.
 *
 *   1. the page: Messages › Automatic says "Sends by itself" (and the rule does not say "Drafts first")
 *   2. the yes: a person answered the question "Send without your yes?" (MessageSettings.sendYesAt)
 *   3. the server: NEXUS_ENABLE_MESSAGE_AUTOMATION_SEND=1
 *   4. the way: this route is open for real sends (message-route.ts, `routeIsLive`: three switches of its own)
 *
 * TODAY EVERY MESSAGE IS A DRAFT, also with all four open: sending by itself is not built (SENDS_BY_ITSELF). Read at each
 * run, never cached.
 */
import type { MessageRoute } from '@nexus/shared/messages'
import { envEnabled } from '../../../utils/env-flag.js'
import { routeIsLive } from '../message-route.js'

export const SENDS_BY_ITSELF = false
export const AUTOMATION_SWITCH = 'NEXUS_ENABLE_MESSAGE_AUTOMATION'
export const SEND_SWITCH = 'NEXUS_ENABLE_MESSAGE_AUTOMATION_SEND'

export type Lock = 'PAGE' | 'YES' | 'SERVER' | 'WAY'
export interface LockInput { automation: string; sendYesAt: Date | null; pausedAt: Date | null; ruleMode: string; route: MessageRoute }
/** The locks that are shut now; an empty list = nothing stands in the way. */
export function shutLocks(input: LockInput): Lock[] {
  return [
    ...(input.automation !== 'SEND' || input.pausedAt || input.ruleMode === 'DRAFT' ? ['PAGE' as const] : []),
    ...(input.sendYesAt ? [] : ['YES' as const]),
    ...(envEnabled(SEND_SWITCH) ? [] : ['SERVER' as const]),
    ...(routeIsLive(input.route) ? [] : ['WAY' as const]),
  ]
}
export const mayGoByItself = (input: LockInput): boolean => SENDS_BY_ITSELF && shutLocks(input).length === 0

/** Why "Sends by itself" cannot be chosen on the page now; null = it can. */
export const sendHeld = (): string | null => (!SENDS_BY_ITSELF ? 'Not yet: first you read the drafts for some days.' : envEnabled(SEND_SWITCH) ? null : 'The server switch for it is off.')
/** Why nothing is planned although the page is on; null = the engine runs. */
export const engineHeld = (): string | null => (envEnabled(AUTOMATION_SWITCH) ? null : 'The server switch for automatic messages is off: no order is looked at yet.')
