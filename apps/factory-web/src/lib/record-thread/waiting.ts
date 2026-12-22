import { useEffect, useRef } from 'react'
import { CHAT_UNDO_MS, CHAT_WAIT_MS, type ChatWaitProblem, type ChatWaitState } from '@nexus/factory-domain/threads/chat/waiting'

/**
 * A message in its ten seconds, the same at both doors (what the office writes for a customer; what a customer's person writes for the factory): it stands
 * on the SERVER, which sends it by itself when its time is over, also with this page closed. The page draws it at the end of the chat with "Goes in 7 s ·
 * Undo", asks the server to send when the time is over (whoever comes first: it goes once), and takes one back into the box. The clock of a wait is the
 * server's: the page counts from when the answer came.
 */
export interface Waiting {
  readonly id: string
  readonly state: ChatWaitState
  /** When it was written (ISO). */
  readonly at: string
  /** Until when Undo stands, by this screen's clock; it goes a moment later (a press in the last second still counts). */
  readonly until: number
}

/** The row of one that waits (`wait:<id>`), and the wait a row is. */
export const waitingCardId = (id: string): string => `wait:${id}`
export const waitingIdOf = (cardId: string): string | null => (cardId.startsWith('wait:') ? cardId.slice(5) : null)

/** Why one could not go, as the row's words (record-thread-card `reason.*`). */
export const WAIT_REASON: Readonly<Record<ChatWaitProblem, string>> = { CLOSED: 'reason.closed', NO_PORTAL: 'reason.noPortal', NO_PARTY: 'reason.noParty', NAMES_OTHER_CUSTOMER: 'reason.namesOther', NO_RIGHT: 'reason.noRight', FILES: 'reason.files', OTHER: 'reason.failed' }

/** The list with this one in it as it stands now; one that went or was taken back leaves (its message is the chat's own then). */
export function withWaiting<T extends Waiting>(list: readonly T[], item: T): T[] {
  const rest = list.filter((one) => one.id !== item.id)
  return item.state === 'SENT' || item.state === 'UNDONE' ? rest : [...rest, item].sort((a, b) => (a.at === b.at ? a.id.localeCompare(b.id) : a.at < b.at ? -1 : 1))
}

/** How soon the page asks: just after the moment it goes; while the server has it on its way, or the network is gone, every few seconds. */
export const AFTER_UNDO_MS = CHAT_WAIT_MS - CHAT_UNDO_MS + 150
const AGAIN_MS = 3_000

/** Asks the server to send each one when its time is over. */
export function useWaitingClock<T extends Waiting>(list: readonly T[], send: (id: string) => Promise<T>, on: (item: T) => void): void {
  const told = useRef({ send, on })
  told.current = { send, on }
  const due = list.filter((item) => item.state === 'WAITS' || item.state === 'GOING')
  const key = due.map((item) => `${item.id}:${item.state}:${item.until}`).join('|')
  useEffect(() => {
    let gone = false
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const ask = (item: T, inMs: number) => {
      const timer = setTimeout(() => {
        timers.delete(timer)
        told.current.send(item.id).then(
          (now) => {
            if (gone) return
            if (now.state === item.state && now.until === item.until) ask(item, AGAIN_MS)
            else told.current.on(now)
          },
          () => (gone ? undefined : ask(item, AGAIN_MS)),
        )
      }, inMs)
      timers.add(timer)
    }
    for (const item of due) ask(item, item.state === 'GOING' ? AGAIN_MS : Math.max(0, item.until - Date.now()) + AFTER_UNDO_MS)
    return () => {
      gone = true
      for (const timer of timers) clearTimeout(timer)
    }
  }, [key])
}
