/**
 * A signed-in Owner, for a test that sends requests through the two real gates of the API.
 *
 * Live runs with business profiles ON, and there both gates refuse a request without a session, a business and the CSRF pair.
 * With profiles OFF the first gate steps aside and the second only watches, so a test without all this was green there and red in
 * the mode that live runs in. The rows are real ones in the test's own database (`formulaDatabase()`), one Owner per database.
 */
import cookie from '@fastify/cookie'
import type { FastifyInstance } from 'fastify'
import prisma from '../db.js'
import { csrfCookieName, sessionCookieName } from '../lib/auth/cookies.js'
import { rbacHook } from '../lib/auth/rbac-hook.js'
import { createSession } from '../lib/auth/session.js'
import { LEGACY_WORKSPACE_ID } from '../lib/workspace-context.js'
import { workspaceHook } from '../lib/workspace-hook.js'

/** The gates in the order of `src/index.ts`. Before the routes are registered. */
export async function realGates(app: FastifyInstance): Promise<void> {
  await app.register(cookie)
  app.addHook('preHandler', workspaceHook)
  app.addHook('preHandler', rbacHook)
}

/** Writes the Owner and answers the headers that their browser sends with each request. */
export async function signInOwner(id = 'test-owner'): Promise<Record<string, string>> {
  await prisma.userProfile.create({ data: { id, email: `${id}@example.test`, displayName: 'Test owner', status: 'active' } })
  await prisma.role.create({ data: { id: `${id}-role`, key: 'OWNER', name: 'Owner' } })
  await prisma.userRole.create({ data: { userId: id, roleId: `${id}-role` } })
  await prisma.workspaceMembership.create({ data: { workspaceId: LEGACY_WORKSPACE_ID, userId: id, status: 'active', roles: { create: { roleId: `${id}-role` } } } })
  const { rawToken } = await createSession({ userId: id })
  return { cookie: `${sessionCookieName()}=${rawToken}; ${csrfCookieName()}=test-csrf`, 'x-nexus-csrf': 'test-csrf', 'x-nexus-workspace-id': LEGACY_WORKSPACE_ID }
}
