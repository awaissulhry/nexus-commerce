/** Messages — the write box of one chat by its id, for the check line (POST /api/messages/check), or of an order's chat that may not be there yet. READ ONLY. */
import { loadPanelOrder } from './order-panel.js'
import { refuse } from './refusal.js'
import { composerFor, readThreadRow } from './thread-read.js'
import { chatOfOrder } from './thread-store.js'

type ThreadRowSource = Parameters<typeof composerFor>[0]

export async function composerForThread(threadId: string) {
  const thread = await readThreadRow(threadId)
  if (!thread) return refuse('NOT_FOUND')
  return { composer: await composerFor(thread, await loadPanelOrder(thread.orderId), new Date()), proactive: !thread.lastInAt }
}

/** Could we write to the buyer of this order now, how and in which language? The chat is read, or thought of: nothing is made. null = no such order. */
export async function composerForOrder(orderId: string) {
  const found = await chatOfOrder(orderId)
  if (!found) return null
  const thread = 'id' in found ? await readThreadRow(found.id)
    : ({ id: null, purgedAt: null, lastInAt: null, lastOutAt: null, externalThreadId: null, sourceId: null, unread: 0, hasFailed: false, topic: null, sizeAnswer: null, ...found.data } as unknown as ThreadRowSource)
  if (!thread) return null
  const order = await loadPanelOrder(orderId)
  return order && { order, thread: thread as Omit<ThreadRowSource, 'id'> & { id: string | null }, composer: await composerFor(thread, order, new Date()), proactive: !thread.lastInAt }
}
