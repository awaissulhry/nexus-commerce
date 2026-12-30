import type { ApiClient } from '../../../lib/api/client'
import type { FloorQueue } from '../../queue/queue'
import { undoDone, undoMove } from '../api'
import { doneTargetOf, doneUndoSaid, type DoneEntry, type UndoResult } from './store'

/** What the Undo of a Done needs of the queue: keep an action, read what the sync recorded, send now. */
export type DoneUndoQueue = Pick<FloorQueue, 'enqueue' | 'getSnapshot' | 'sync'>

/** Where a Done took the basket, as the bar draws it: its code, from → to (or Ready to ship), its picture. */
export type DoneWay = Pick<DoneEntry, 'bundleId' | 'code' | 'from' | 'to' | 'toReady' | 'repair' | 'pic'>

/**
 * owr-s5-11 step 2 — the entry a Done puts on the bar (BasketPage done()), or null when it left nothing to take back. Online: the report
 * the office wrote (`scanId`), or for a second Done the forward move whose group the answer named (`groupId`: the same bar, its Undo is
 * the move's own move-back); kept on the phone: its client id (`kept`: the sync names the report or the move later).
 */
export function doneEntryOf(sent: { readonly scanId: string | null; readonly groupId: string | null; readonly kept: string | null }, way: DoneWay): DoneEntry | null {
  if (!sent.scanId && !sent.groupId && !sent.kept) return null
  return { kind: 'done', scanId: sent.scanId, ...(sent.groupId ? { groupId: sent.groupId } : {}), ...(sent.kept ? { kept: sent.kept } : {}), ...way }
}

/**
 * owr-s5-10 step 2 (design core.js:575 done() → remember(b); app.js undoLast; walk 14 "On the home screen press Undo (the bar at the
 * foot): it is back") — the Undo of this person's Done, run by the floor app's bar. No second path: the report the office wrote is
 * taken back by the scans' own undo (`POST /production/scans/:scanId/undo`; the server keeps its rule: the own last report on this
 * phone, inside its Undo time, before the next step took it); a second Done the sync recorded as a forward move is taken back as a
 * move (`POST /production/baskets/moves/:groupId/undo`). As a move: online first, kept on the phone with no network; a Done that
 * still waits on the phone is sent first when the network is there, else the bar says it waits. An Undo whose time is over sends
 * nothing. owr-s5-11: a second Done answered online names its move group at once (`groupId`): taken back as that move too.
 */
export async function runDoneUndo(api: ApiClient, queue: DoneUndoQueue, online: boolean, entry: Pick<DoneEntry, 'scanId' | 'kept' | 'groupId' | 'expired'>): Promise<UndoResult> {
  if (entry.expired) return 'doneLate'
  let target = doneTargetOf(entry, queue.getSnapshot().items)
  if (target.kind === 'waiting' && online) {
    await queue.sync().catch(() => undefined)
    target = doneTargetOf(entry, queue.getSnapshot().items)
  }
  switch (target.kind) {
    case 'waiting':
      return 'waiting'
    case 'none':
      return 'failed'
    case 'move': {
      const sent = await undoMove(api, queue, online, target.groupId)
      if (sent.kept) return 'kept'
      if (!sent.answer.ok) return 'failed'
      return sent.answer.value.undone > 0 ? 'undone' : 'moved'
    }
    case 'scan': {
      const sent = await undoDone(api, queue, online, target.scanId)
      if (sent.kept) return 'kept'
      return sent.answer.ok ? 'undone' : doneUndoSaid(sent.answer.problem)
    }
  }
}
