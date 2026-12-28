import type { FastifyPluginAsync } from 'fastify'
import prisma from '../db.js'
import { requireAuth, requireCsrf } from '../lib/auth/guards.js'
import { WorkspaceError, withWorkspace } from '../lib/workspace-context.js'
import { createWorkspaceService, type WorkspaceListQuery } from '../services/workspace.service.js'
import { createRightRequests } from '../services/team/right-requests.service.js'
import { listMemberAccountAccess, setMemberAccountAccess } from '../services/member-account-access.service.js'

const workspacesRoutes: FastifyPluginAsync = async app => {
  const service = createWorkspaceService(prisma)
  app.addHook('preHandler', requireAuth)
  app.addHook('preHandler', async (request, reply) => {
    if (process.env.NEXUS_WORKSPACES_ENABLED !== '1') return reply.code(503).send({ code: 'profiles_not_enabled', error: 'Business profiles are being prepared.' })
    if (request.authUser && (request.authUser.mfaRequired || request.authUser.twoFactorEnabledAt) && !request.authMfaSatisfied) return reply.code(403).send({ code: 'mfa_required', error: 'Complete two-factor authentication.' })
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) await requireCsrf.call(app, request, reply, () => {})
    reply.header('Cache-Control', 'private, no-store')
  })
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof WorkspaceError) return reply.code(error.statusCode).send({ code: error.code, error: error.message })
    throw error
  })

  app.get<{ Querystring: WorkspaceListQuery }>('/workspaces', async request => service.listPage(request.authUser!.id, request.query))
  app.get<{ Querystring: WorkspaceListQuery }>('/workspaces/archived', async request => service.listPage(request.authUser!.id, { ...request.query, status: 'archived' }))
  app.post('/workspaces', async (request, reply) => {
    const workspace = await service.create(request.authUser!.id, request.body)
    return reply.code(201).send({ workspace })
  })
  app.get<{ Params: { id: string } }>('/workspaces/:id', async request => {
    const access = await service.membership(request.authUser!.id, request.params.id)
    return {
      workspace: service.profileSummary(access), roleNames: service.profileSummary(access).roleNames,
      isOwner: access.isOwner, permissions: [...access.permissions],
    }
  })
  app.patch<{ Params: { id: string }; Body: { name?: unknown; version?: unknown } }>('/workspaces/:id', async request => ({
    workspace: await service.rename(request.authUser!.id, request.params.id, request.body?.name, request.body?.version),
  }))
  app.get<{ Params: { id: string } }>('/workspaces/:id/members', async request => {
    return service.listMembers(request.authUser!.id, request.params.id)
  })
  app.get<{ Params: { id: string; accountId: string }; Querystring: { destinationId: string } }>('/workspaces/:id/accounts/:accountId/assignment', async request =>
    service.assignAccount(request.authUser!.id, request.params.id, request.params.accountId, request.query))
  app.post<{ Params: { id: string; accountId: string } }>('/workspaces/:id/accounts/:accountId/assignment', async request =>
    service.assignAccount(request.authUser!.id, request.params.id, request.params.accountId, request.body, true))
  app.post<{ Params: { id: string } }>('/workspaces/:id/invitations', async request => service.invite(request.authUser!.id, request.params.id, request.body))
  app.post<{ Params: { id: string; invitationId: string } }>('/workspaces/:id/invitations/:invitationId/revoke', async request => service.revokeInvitation(request.authUser!.id, request.params.id, request.params.invitationId))
  app.post<{ Params: { id: string } }>('/workspaces/:id/archive', async request => service.archive(request.authUser!.id, request.params.id, request.body))
  app.post<{ Params: { id: string } }>('/workspaces/:id/restore', async request => service.restore(request.authUser!.id, request.params.id, request.body))
  app.post<{ Params: { id: string } }>('/workspaces/:id/roles', async request => service.saveRole(request.authUser!.id, request.params.id, request.body))
  app.patch<{ Params: { id: string; roleId: string } }>('/workspaces/:id/roles/:roleId', async request => service.saveRole(request.authUser!.id, request.params.id, request.body, request.params.roleId))
  app.patch<{ Params: { id: string; memberId: string }; Body: { roleIds: string[]; status: 'active' | 'revoked'; version: number } }>('/workspaces/:id/members/:memberId', async request => {
    return service.changeMember(request.authUser!.id, request.params.id, request.params.memberId, request.body ?? {})
  })

  /*
   * BP.S2 — which accounts one PERSON may reach in this business.
   *
   * These live HERE and not on /api/team, which the workspace hook retires with a 410
   * the moment business profiles are on (team.routes.ts:38) — a route added there
   * would be unreachable in exactly the configuration it exists for.
   *
   * 🔴 `/api/workspaces/*` is a CONTROL path: the hook returns before it establishes
   * a workspace context (workspace-hook.ts:51), so every other route in this file
   * takes its workspace from the URL and passes the actor explicitly. The access
   * service reads `requireWorkspace()` because it must be scoped by RLS, so the
   * context is opened here, from live membership, never from the caller's word.
   */
  const inWorkspace = async <T>(userId: string, workspaceId: string, work: () => Promise<T>): Promise<T> => {
    const access = await service.membership(userId, workspaceId)
    return withWorkspace(access.context, work)
  }

  app.get<{ Params: { id: string } }>('/workspaces/:id/account-access', async request =>
    inWorkspace(request.authUser!.id, request.params.id, async () => ({ members: await listMemberAccountAccess() })),
  )

  // "Ask for this right" (the page behind a closed door) and the owner's one Yes: services/team/right-requests.service.ts.
  const rights = createRightRequests(prisma, service)
  app.get<{ Params: { id: string }; Querystring: { right?: string } }>('/workspaces/:id/rights', async request =>
    inWorkspace(request.authUser!.id, request.params.id, () => rights.lookAtRight(request.authUser!.id, request.params.id, request.query.right)))
  app.post<{ Params: { id: string } }>('/workspaces/:id/right-requests', async request =>
    inWorkspace(request.authUser!.id, request.params.id, () => rights.askForRight(request.authUser!.id, request.params.id, request.body)))
  app.get<{ Params: { id: string; requestId: string } }>('/workspaces/:id/right-requests/:requestId', async request =>
    inWorkspace(request.authUser!.id, request.params.id, () => rights.readRequest(request.authUser!.id, request.params.id, request.params.requestId)))
  app.post<{ Params: { id: string; requestId: string }; Body: { yes?: unknown } }>('/workspaces/:id/right-requests/:requestId/answer', async request =>
    inWorkspace(request.authUser!.id, request.params.id, () => rights.answerRequest(request.authUser!.id, request.params.id, request.params.requestId, request.body?.yes)))

  app.put<{ Params: { id: string; memberId: string }; Body: { restricted?: boolean; connectionIds?: string[]; seen?: { restricted?: unknown; connectionIds?: unknown } } }>(
    '/workspaces/:id/members/:memberId/account-access',
    async request => inWorkspace(request.authUser!.id, request.params.id, async () => ({
      member: await setMemberAccountAccess({
        membershipId: request.params.memberId,
        restricted: request.body?.restricted === true,
        connectionIds: request.body?.connectionIds,
        ...(request.body?.seen ? { seen: { restricted: request.body.seen.restricted === true, connectionIds: Array.isArray(request.body.seen.connectionIds) ? request.body.seen.connectionIds.map(String) : [] } } : {}),
      }),
    })),
  )
}

export default workspacesRoutes
