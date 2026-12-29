/**
 * What the person of this request may do, as a question a read can ask: "can they send a message?". A page then shows a button
 * grey with the reason; the write asks again (permissions-manifest.ts). The same switch as sees-money.ts.
 */
import type { FastifyRequest } from 'fastify'
import { FIELDS } from '@nexus/shared/permissions'
import { hasPermission, resolvePermissions } from './rbac.js'

export interface Viewer { can: (right: string) => boolean; seesMoney: boolean; userId: string | null; /** For the few switches that only an owner may set. */ isOwner?: boolean }

export async function viewerOf(request: FastifyRequest): Promise<Viewer> {
  const userId = request.authUser?.id ?? null
  if (process.env.NEXUS_RBAC_MODE !== 'enforce' && process.env.NEXUS_WORKSPACES_ENABLED !== '1') return { can: () => true, seesMoney: true, userId, isOwner: true }
  const rights = request.__rbacResolved ?? (request.authUser ? await resolvePermissions(request.authUser) : null)
  const can = (right: string) => !!rights && hasPermission(rights, right as never)
  return { can, seesMoney: can(FIELDS.financialsView), userId, isOwner: !!rights?.isOwner }
}
