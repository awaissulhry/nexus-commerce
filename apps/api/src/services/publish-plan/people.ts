/**
 * Publish on a day — the people. Who may still publish, and who is told.
 *
 * A plan goes out in the name of the person who planned it (or moved it last). Their right is read from the database at the hour,
 * never from what it was: a person who left, or whose role changed, publishes nothing any more.
 */
import { FEATURES, OWNER_ROLE_KEY } from '@nexus/shared/permissions'
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { workspaceIdForQuery, WorkspaceError } from '../../lib/workspace-context.js'
import { createWorkspaceService } from '../workspace.service.js'

/** May this person publish in this business now? Asked fresh each time; a database that gives no answer throws. */
export async function mayPublish(userId: string, db: Pick<Prisma.TransactionClient, '$queryRaw' | 'userRole'> = prisma): Promise<boolean> {
  if (process.env.NEXUS_WORKSPACES_ENABLED === '1') {
    try {
      const access = await createWorkspaceService(db as never).membership(userId, workspaceIdForQuery())
      return access.isOwner || access.permissions.has(FEATURES.productsPublish)
    } catch (error) {
      if (error instanceof WorkspaceError) return false
      throw error
    }
  }
  // Without business profiles a person's roles are the login's own (`validateSession`).
  const roles = await db.userRole.findMany({ where: { userId, user: { status: 'active' } }, select: { role: { select: { key: true, permissions: true } } } })
  return roles.some(({ role }) => role.key === OWNER_ROLE_KEY || role.permissions.includes(FEATURES.productsPublish))
}

/** The people of this business who are told about a plan: the person of the plan while they are in it, and the owners. */
export async function peopleToTell(personId: string): Promise<string[]> {
  const rows = await prisma.workspaceMembership.findMany({
    where: { workspaceId: workspaceIdForQuery(), status: 'active', user: { status: 'active' }, OR: [{ userId: personId }, { roles: { some: { role: { key: OWNER_ROLE_KEY } } } }] },
    select: { userId: true }, orderBy: { createdAt: 'asc' },
  })
  return [...new Set(rows.map(row => row.userId))]
}

export const PLANNED_NOTICE = 'planned-publish'
/** The page where the plans stand. A bare path: the bell adds the business. */
export const PLANNED_HREF = '/listings/publish-status'

export interface Notice {
  /** What makes it one notice: the plan and its step, or the plans of one press together. */
  key: string
  severity: 'success' | 'warn'
  sku: string
  /** The title and the words for one plan and for several. */
  title: (skus: readonly string[]) => string
  body: (skus: readonly string[]) => string
}

/**
 * The bell, inside the transaction that writes the step: a step that is stored has told the people, and a step that is not stored
 * told nobody. The same step written twice makes one entry; the plans of one press share one entry, unread again when one comes to it.
 */
export async function tell(tx: Prisma.TransactionClient, userIds: readonly string[], notice: Notice): Promise<void> {
  for (const userId of userIds) {
    const id = `${PLANNED_NOTICE}:${notice.key}:${userId}`
    const made = await tx.notification.createMany({ skipDuplicates: true, data: [{ id, userId, type: PLANNED_NOTICE, severity: notice.severity, title: notice.title([notice.sku]), body: notice.body([notice.sku]).slice(0, 900),
      entityType: 'PlannedPublish', entityId: notice.key.split(':')[0], href: PLANNED_HREF, meta: { skus: [notice.sku] } }] })
    if (made.count) continue
    // Held until this step is stored: two servers that add a SKU to one entry at the same moment both keep theirs.
    const [row] = await tx.$queryRaw<Array<{ meta: unknown }>>`SELECT meta FROM "Notification" WHERE id = ${id} FOR UPDATE`
    const before = (row?.meta as { skus?: unknown } | null)?.skus
    const skus = [...new Set([...(Array.isArray(before) ? before.map(String) : []), notice.sku])]
    if (!row || (Array.isArray(before) && before.length === skus.length)) continue
    await tx.notification.update({ where: { id }, data: { title: notice.title(skus), body: notice.body(skus).slice(0, 900), meta: { skus }, readAt: null } })
  }
}

export const names = (skus: readonly string[], shown = 5) => `${skus.slice(0, shown).join(', ')}${skus.length > shown ? ` and ${skus.length - shown} more` : ''}`
