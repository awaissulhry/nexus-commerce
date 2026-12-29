import { UNDO_KEEP_REQUESTS } from '@nexus/factory-domain/portal/notifications/undo-keep'
import { browserApi } from '../api/browser'

/**
 * Says to the server that a person is at the message ("here"), and that the message is gone. Meanwhile what the act sends outside waits, a minute at
 * most in all, once (factory-domain portal/notifications/undo-keep). False: the server did not say yes, so nothing waits and the seconds go on. More acts
 * than it takes in one word are not said at all: of some of them the button would lie.
 */
export async function sayHere(requests: readonly string[], here: boolean): Promise<boolean> {
  if (requests.length === 0 || requests.length > UNDO_KEEP_REQUESTS) return false
  try {
    const answer = await browserApi().post<{ readonly here: boolean }>('/shell/undo-keep', { body: { requests, here }, keepalive: true })
    return answer.here
  } catch {
    return false
  }
}
