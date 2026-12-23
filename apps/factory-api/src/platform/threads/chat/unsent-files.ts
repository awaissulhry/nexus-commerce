import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'

/**
 * The files of what a customer's people wrote and that has not gone: in its ten seconds, or it could not go (./waiting.ts). Nobody but its writer has
 * them yet, in the chat's own page: they stand in no list of files — not the office's, and not a colleague's of the same customer. `client`: the
 * tenant's scope (a portal's own role reads nothing of what waits). `but`: the writer themself, who sees their own.
 */
export async function unsentPortalFiles(client: FactoryClient | CommandTx, fileIds: Iterable<string>, but: string | null = null): Promise<Set<string>> {
  const ids = [...new Set(fileIds)]
  if (ids.length === 0) return new Set()
  const rows = await client.chatWait.findMany({ where: { fromPortal: true, state: { in: ['WAITS', 'GOING', 'FAILED'] }, attachmentFileIds: { hasSome: ids }, ...(but ? { authorId: { not: but } } : {}) }, select: { attachmentFileIds: true } })
  return new Set(rows.flatMap((row) => row.attachmentFileIds))
}
