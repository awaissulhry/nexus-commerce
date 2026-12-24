/**
 * Messages — "Change to 43 and tell the buyer", "Send size 43 anyway": the change is the one of the order window
 * (orders/change-size/change-size.service.ts); here only when a message may carry it, and what its answer means for the
 * message behind it: a buyer never reads "you will get 43" while the parcel still says 42, or while nobody knows.
 */
import { changeSizeIsOn, CHANGE_SIZE_OFF } from '../orders/change-size/changes.js'
import { changeSize, checkChange } from '../orders/change-size/change-size.service.js'
import { type PanelOrder } from './order-panel.js'
import { sizedLine } from './size-card.js'

/** What a message with CHANGE_SIZE keeps until it leaves: which line, from which size to which. */
export interface CarriedChange { lineId: string; fromProductId: string; toProductId: string; done?: boolean }

/** The change a press asks for, or why no message can carry it. */
export async function readChange(order: PanelOrder | null, toProductId: string | null | undefined): Promise<{ change: CarriedChange } | { held: string }> {
  if (!changeSizeIsOn()) return { held: CHANGE_SIZE_OFF }
  const line = sizedLine(order)
  if (!line) return { held: 'This order has no line, or more than one line, with a size. Change it in the order, then send the message.' }
  if (!toProductId) return { held: 'Say first which size they want.' }
  const change = { lineId: line.itemId, fromProductId: line.productId, toProductId }
  // Somebody changed it in the order already: only the words are missing.
  if (line.productId === toProductId) return { change }
  const check = await checkChange({ orderId: order!.id, ...change })
  return check.ok === false ? { held: check.words } : { change }
}

/** Changes the size of a message that leaves now. Null = the other size is sent; else why the message must not go out. */
export async function changeForBuyer(order: PanelOrder | null, change: CarriedChange | null, actor: string | null): Promise<string | null> {
  if (!order || !change?.toProductId) return 'Nobody said which size to send. Change it in the order, then send the message.'
  if (order.items.find((i) => i.id === change.lineId)?.productId === change.toProductId) return null
  const answer = await changeSize({ orderId: order.id, lineId: change.lineId, fromProductId: change.fromProductId, toProductId: change.toProductId, reason: 'The buyer asked for it' }, actor)
  return answer.ok === true && answer.state === 'DONE' ? null : answer.words
}
