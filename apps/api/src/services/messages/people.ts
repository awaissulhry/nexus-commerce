/** Messages — who can answer a chat: the active members of this business, by name. READ ONLY; no address, no role. */
import type { PersonView } from '@nexus/shared/messages'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'

export async function readPeople(): Promise<{ people: PersonView[] }> {
  const rows = await prisma.workspaceMembership.findMany({ where: { workspaceId: workspaceIdForQuery(), status: 'active', user: { status: 'active' } }, select: { user: { select: { id: true, displayName: true, email: true } } } })
  const people = rows.map(({ user }) => ({ id: user.id, name: user.displayName.trim() || user.email.split('@')[0] }))
  return { people: people.sort((a, b) => a.name.localeCompare(b.name)) }
}
