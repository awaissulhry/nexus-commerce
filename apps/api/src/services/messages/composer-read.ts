/** Messages — the write box of one chat by its id, for the check line (POST /api/messages/check). READ ONLY. */
import { loadPanelOrder } from './order-panel.js'
import { refuse } from './refusal.js'
import { composerFor, readThreadRow } from './thread-read.js'

export async function composerForThread(threadId: string) {
  const thread = await readThreadRow(threadId)
  if (!thread) return refuse('NOT_FOUND')
  return { composer: await composerFor(thread, await loadPanelOrder(thread.orderId), new Date()), proactive: !thread.lastInAt }
}
