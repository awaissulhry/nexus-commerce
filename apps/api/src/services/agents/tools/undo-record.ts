/**
 * An action that exists only as the undo of a recorded change ("put-back"). Its request names the change (AgentChange) and nothing of what goes
 * back: the tool reads that from the record, in the business the call runs in, at the ask, at the check before the run and at the run. So a request
 * written by hand has no content of its own to bring in.
 *
 * Only `undo-change` ties a request to the change it puts back (change-record.service.ts, `linkUndoRequest`; for a plan, to the approval of the
 * plan). From the moment there is an approval, that tie is asked for: a call that merely names a change stops there, and a change is put back once.
 */
import prisma from '../../../db.js'
import type { ToolChange } from '../tool-types.js'

const ONLY_UNDO = 'Only undo-change puts a change back: call undo-change with the changeId or the approvalId of the change'

export async function recordedUndo(tool: string, changeId: string | undefined, approvalId: string | undefined): Promise<{ change: ToolChange } | { error: string }> {
  if (!changeId) return { error: ONLY_UNDO }
  const row = await prisma.agentChange.findFirst({ where: { id: changeId, toolName: tool }, select: { id: true, before: true, after: true, undoneAt: true, undoneByApprovalId: true } })
  if (!row || row.before == null || row.after == null) return { error: `This business has no such change of ${tool}` }
  if (row.undoneAt) return { error: 'This change was undone already' }
  if (approvalId !== undefined && row.undoneByApprovalId !== approvalId) return { error: ONLY_UNDO }
  return { change: { before: row.before, after: row.after, id: row.id } }
}
