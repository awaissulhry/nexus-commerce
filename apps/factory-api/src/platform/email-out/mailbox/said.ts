import { MAILBOX_PROBLEMS, type MailboxProblem } from '@nexus/factory-domain/email/mailbox'
import { GatewayCallFailed, GatewayRefusal } from '../../gateway/gateway'

/**
 * What a failed call to the mailbox means, as one code. Our own gateway that holds the call back (its circuit is open after many
 * silences, too many calls in a minute) and a road that broke before the mail was given are a silence: the mail waits, it is not lost.
 */
export function saidOf(error: unknown): MailboxProblem {
  if (error instanceof GatewayRefusal) return 'TOO_MANY_TRIES'
  if (!(error instanceof GatewayCallFailed)) return 'OTHER'
  if ((MAILBOX_PROBLEMS as readonly string[]).includes(error.problem ?? '')) return error.problem as MailboxProblem
  return error.kind === 'provider_error' ? 'OTHER' : 'NOT_REACHED'
}

/** Runs it; what the mail service said when it did not work, or null. */
export async function problemOf(call: () => Promise<unknown>): Promise<MailboxProblem | null> {
  try {
    await call()
    return null
  } catch (error) {
    if (!(error instanceof GatewayRefusal || error instanceof GatewayCallFailed)) throw error
    return saidOf(error)
  }
}
