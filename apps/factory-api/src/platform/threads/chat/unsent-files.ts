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

/** What each file's standing share was made for: the message or the mail that showed it (show-files.ts); null: somebody shared it by hand. */
export async function standingShares(client: FactoryClient | CommandTx, fileIds: readonly string[]): Promise<Map<string, string | null>> {
  const rows = fileIds.length === 0 ? [] : await client.auditLog.findMany({ where: { action: 'files.setVisibility', recordType: 'StoredFile', recordId: { in: [...fileIds] } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { recordId: true, after: true } })
  const out = new Map<string, string | null>()
  for (const { recordId, after } of rows) {
    const { shownFor } = (after ?? {}) as { shownFor?: unknown }
    if (recordId && !out.has(recordId)) out.set(recordId, typeof shownFor === 'string' ? shownFor : null)
  }
  return out
}

/**
 * The files an e-mail of ours shows while it is in its ten seconds (../../email-out/files-shown.ts): the customer has them when it leaves, never when it is
 * taken back. One that another message to them carries, or that was theirs before, is theirs all the time. `client`: the tenant's scope.
 */
export async function filesOfWaitingMails(client: FactoryClient | CommandTx, fileIds: Iterable<string>): Promise<Set<string>> {
  const ids = [...new Set(fileIds)]
  const carriedBy = async (held: boolean, among: readonly string[]): Promise<Set<string>> => {
    const messages = among.length === 0 ? [] : await client.message.findMany({ where: { held, audience: 'PARTNER', attachmentFileIds: { hasSome: [...among] } }, select: { attachmentFileIds: true } })
    const found = new Set(messages.flatMap((message) => message.attachmentFileIds))
    return new Set(among.filter((id) => found.has(id)))
  }
  const waiting = [...(await carriedBy(true, ids))]
  const went = await carriedBy(false, waiting)
  const shares = await standingShares(client, waiting.filter((id) => !went.has(id)))
  return new Set([...shares].flatMap(([id, shownFor]) => (shownFor === null ? [] : [id])))
}
