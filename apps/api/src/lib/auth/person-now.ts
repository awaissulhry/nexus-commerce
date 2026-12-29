import { workspaceContext } from '../workspace-context.js'
import { authenticatedUserId } from './identity-context.js'

/**
 * The person whose press runs now; null = Nexus itself (a job, a carrier's message). For the history line of a step that many callers
 * reach (the page, a bulk, Claude), so that each of them does not have to hand the person on, and none forgets it.
 */
export const personNow = (): string | null => authenticatedUserId() ?? workspaceContext()?.actorUserId ?? null
