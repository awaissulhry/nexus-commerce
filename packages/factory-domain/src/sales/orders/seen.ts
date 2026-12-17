/**
 * N15 "Not read" (owner round 2026-12-17, Session 3 PR 2; the Owner's words: "what I have not read is bold, for me, and back again").
 * Pure: THE one rule of the bold row, for both order lists (api sales/orders/seen.ts reads the facts).
 *
 *   mark     factory-db OrderSeen: one row per person and record (an order, or a Draft / Sent order), their own. `seenAt` the last time
 *            they opened it (or marked it read), `markedUnreadAt` the last time they marked it not read (opening it clears it).
 *   none     a record the person never opened counts as seen at the start: the later of the day the tenant's marks began
 *            (SalesSettings.ordersUnreadSince) and the day the person's account was made. So day one is not all bold.
 *   order    a confirmed order reads its own mark AND the one of the Sent order it was confirmed from: what the person read before
 *            Confirm stays read after it.
 *   bold     a mark of "not read" made after the last opening, or news from the OTHER side after it:
 *              office    the order was sent · the customer added a file · the customer wrote
 *              customer  the order was confirmed · the factory shared a file · the factory wrote
 *
 * Nobody reads another person's mark, and no screen says who has seen what.
 */

/** At most this many records in one "Mark as read" / "Mark as not read" of the list. */
export const SEEN_MANY_MAX = 100

export interface SeenMark {
  readonly seenAt: Date
  readonly markedUnreadAt: Date | null
}

/** The times of the other side's news on one record (null: none). */
export interface RecordNews {
  /** Office: when it was sent. Customer: when it was confirmed. */
  readonly orderAt: Date | null
  /** When each file of the other side came. */
  readonly filesAt: readonly Date[]
  /** The other side's newest shared message. */
  readonly messageAt: Date | null
}

export const NO_NEWS: RecordNews = Object.freeze({ orderAt: null, filesAt: [], messageAt: null })

/** A record with no mark counts as seen at this time (null settings: the tenant has no day of its own, the account's day counts). */
export function unreadSinceOf(ordersUnreadSince: Date | null, personCreatedAt: Date): Date {
  return ordersUnreadSince !== null && ordersUnreadSince > personCreatedAt ? ordersUnreadSince : personCreatedAt
}

const latest = (times: readonly Date[]): Date | null => times.reduce<Date | null>((top, at) => (top === null || at > top ? at : top), null)

/** When the person last saw the record: the newest of its marks, else the start. */
export const seenAtOf = (marks: readonly SeenMark[], since: Date): Date => latest(marks.map((mark) => mark.seenAt)) ?? since

export interface RowNews {
  readonly unread: boolean
  readonly newOrder: boolean
  readonly newFiles: number
}

/** The row's bold, and what is new on it (the count of new messages is the person's read mark on the chat: platform/threads/reads). */
export function rowNewsOf(marks: readonly SeenMark[], since: Date, news: RecordNews): RowNews {
  const seen = seenAtOf(marks, since)
  const markedUnread = marks.some((mark) => mark.markedUnreadAt !== null && mark.markedUnreadAt >= seen)
  const newOrder = news.orderAt !== null && news.orderAt > seen
  const newFiles = news.filesAt.filter((at) => at > seen).length
  const newMessage = news.messageAt !== null && news.messageAt > seen
  return { unread: markedUnread || newOrder || newFiles > 0 || newMessage, newOrder, newFiles }
}
