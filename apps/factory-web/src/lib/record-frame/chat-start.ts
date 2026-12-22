/**
 * Who the first words in a record's chat are for, when the button that opens it knows: "Chat" beside a worker's question is about the
 * floor, so the box opens on "For the floor", never on "Customer sees it" (an answer meant for a worker must not reach the customer by one
 * press). The button says it before it opens the panel; the record's box takes it once, when it stands in the panel, or at once when it
 * stands there already. Asked and not taken (the panel did not open): gone after a moment. With `ask`, the words answer THAT question: they
 * go to the basket it was asked for, and nobody picks a work order.
 */
interface ChatRecord {
  readonly type: string
  readonly id: string
}

/** A worker's question the words answer: its call, its basket's name, what was asked (words). */
export interface AskToAnswer {
  readonly callId: string
  readonly basket: string | null
  readonly what: string
}

/** What the box starts with: for the floor, and the question it answers when there is one. */
export interface FloorStart {
  readonly ask: AskToAnswer | null
}

const WAITS_MS = 30_000
let asked: { readonly key: string; readonly at: number; readonly ask: AskToAnswer | null } | null = null
const boxes = new Map<string, Set<() => void>>()

const keyOf = (record: ChatRecord): string => `${record.type}:${record.id}`

/** The next words in this record's chat are for the floor. */
export function startOnFloor(record: ChatRecord, ask: AskToAnswer | null = null, now: number = Date.now()): void {
  const key = keyOf(record)
  asked = { key, at: now, ask }
  for (const box of [...(boxes.get(key) ?? [])]) box()
}

/** Was the floor asked for this record's box? Taken once; null: it was not. */
export function takeFloorStart(record: ChatRecord, now: number = Date.now()): FloorStart | null {
  if (asked?.key !== keyOf(record)) return null
  const start = now - asked.at < WAITS_MS ? { ask: asked.ask } : null
  asked = null
  return start
}

/** A record's box that is on screen already: `onFloor` runs when the floor is asked for it. The answer: stop listening. */
export function onFloorStart(record: ChatRecord, onFloor: () => void): () => void {
  const key = keyOf(record)
  const own = boxes.get(key) ?? new Set()
  own.add(onFloor)
  boxes.set(key, own)
  return () => {
    own.delete(onFloor)
    if (own.size === 0) boxes.delete(key)
  }
}
