/**
 * A press of the warehouse that nobody answered yet: "All is here" of a delivery, a customer's goods, a return, a pallet. These acts take a number from the
 * office, so they wait for no queue: the page said "stay here, it goes by itself", and one tap on another page lost it without a word. Now the press is
 * the phone's until it is answered:
 *
 *   the page is left     it goes on by itself: `again` is the page's own sending (it still tells the office what is missing, and sends the photos)
 *   the page is loaded   it is read back from the device: its page puts the numbers there as they were and sends the very same press, body and key
 *   anywhere             every page says that it still waits, and one tap opens it (view/WaitingLines.tsx); so does the page of the PIN
 *
 * Only while the person who pressed it is signed in: it is their act. The same key goes each time, so the office counts it once.
 */
export type WaitingWhat = 'delivery' | 'customer' | 'return' | 'pallet'

export interface WaitingPress {
  readonly key: string
  readonly person: string
  readonly what: WaitingWhat
  /** The order, the return or the transfer it is of. */
  readonly id: string
  /** Its page. */
  readonly path: string
  /** What stands on the paper: the number. */
  readonly name: string
  readonly body: unknown
  /** What the person had typed on the page. */
  readonly typed: unknown
  readonly at: string
  /** The office said no while nobody looked: what the page would have said. */
  readonly refused?: string
  /** Read back from the device: only its page knows how to send it, so it goes when that is opened. */
  readonly needsPage?: true
}

export interface PressesSnapshot {
  readonly waiting: readonly WaitingPress[]
  /** One that arrived while its page was not open, a moment ago. */
  readonly arrived: { readonly key: string; readonly person: string; readonly what: WaitingWhat; readonly name: string } | null
}

export type PressStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const KEPT = 'nexus-floor-waiting-press'
export const ARRIVED_SHOWN_MS = 10_000

const isPress = (value: unknown): value is WaitingPress => {
  const press = value as Partial<WaitingPress> | null
  return typeof press === 'object' && press !== null && [press.key, press.person, press.what, press.id, press.path, press.name, press.at].every((part) => typeof part === 'string')
}

export class WaitingPresses {
  private snapshot: PressesSnapshot
  private readonly hands = new Map<string, () => void>()
  private readonly listeners = new Set<() => void>()
  private leave: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly storage: PressStorage | null) {
    this.snapshot = { waiting: this.load(), arrived: null }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  getSnapshot = (): PressesSnapshot => this.snapshot

  /** Nobody answered: it is kept. Again and again the same one: once in the book. */
  keep = (press: WaitingPress, again: () => void): void => {
    this.hands.set(press.key, again)
    if (this.snapshot.waiting.some((one) => one.key === press.key && one.refused === undefined && !one.needsPage)) return
    this.put([...this.snapshot.waiting.filter((one) => one.key !== press.key), press])
  }

  /** The press of this person that waits here, for its page. */
  of = (person: string, what: WaitingWhat, id: string): WaitingPress | null => this.snapshot.waiting.find((one) => one.person === person && one.what === what && one.id === id) ?? null

  /** It was answered: yes. `seen`: its page is open and says so itself. */
  done = (key: string, seen: boolean): void => {
    const press = this.snapshot.waiting.find((one) => one.key === key)
    this.hands.delete(key)
    if (!press) return
    this.put(this.snapshot.waiting.filter((one) => one.key !== key), seen ? null : { key, person: press.person, what: press.what, name: press.name })
    if (seen) return
    if (this.leave !== null) clearTimeout(this.leave)
    this.leave = setTimeout(() => this.put(this.snapshot.waiting, null), ARRIVED_SHOWN_MS)
  }

  /** It was answered: no. Where its page is open the page says it; else it stays in the book with the office's words, until its page was opened. */
  refused = (key: string, seen: boolean, words: string): void => {
    this.hands.delete(key)
    const rest = this.snapshot.waiting.filter((one) => one.key !== key)
    const press = this.snapshot.waiting.find((one) => one.key === key)
    if (press) this.put(seen ? rest : [...rest, { ...press, refused: words }])
  }

  /** Every few seconds while there is a network: what waits of this person goes again. One that was read back from the device waits for its page. */
  beat = (person: string | null): void => {
    if (person === null) return
    for (const press of this.snapshot.waiting) if (press.person === person && press.refused === undefined) this.hands.get(press.key)?.()
  }

  private put(waiting: readonly WaitingPress[], arrived: PressesSnapshot['arrived'] = this.snapshot.arrived): void {
    this.snapshot = { waiting, arrived }
    try {
      if (waiting.length === 0) this.storage?.removeItem(KEPT)
      else this.storage?.setItem(KEPT, JSON.stringify(waiting))
    } catch {
      // A full or private browser keeps nothing: it still goes while the app is open.
    }
    for (const listener of this.listeners) listener()
  }

  private load(): readonly WaitingPress[] {
    try {
      const kept: unknown = JSON.parse(this.storage?.getItem(KEPT) ?? '[]')
      return Array.isArray(kept) ? kept.filter(isPress).map((press) => (press.refused === undefined ? { ...press, needsPage: true as const } : press)) : []
    } catch {
      return []
    }
  }
}

/** This browser's own store, or none where it may not be used. */
export function pressStorage(): PressStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}
