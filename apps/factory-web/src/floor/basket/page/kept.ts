import type { BasketHome, BasketRead, BasketRow } from '../api'
import type { QueueItem } from '../../queue/model'

/**
 * The baskets this person can open with no network: every one that was open on this visit, and the ones Home is about to need (`soonNeeded`), read ahead while
 * there is a network. Without it the basket in the hand was out of reach after one tap on Home: "Done" could not be pressed until the network was back,
 * and its time was lost, though the phone keeps every press.
 *
 * In page memory only, as the lists of Home (../home/kept.ts): never another person's, nothing in the device's storage, a reload forgets it. What a
 * read says of rights and measures is what the office said to this person then; the office asks again with every act.
 */
const MOST = 40
const kept = new Map<string, { readonly read: BasketRead; readonly at: number }>()
const keyOf = (person: string, code: string) => `${person} ${code}`

export function keepBasket(person: string, code: string, read: BasketRead, at: number): void {
  if (read.refusal) return void kept.delete(keyOf(person, code))
  kept.delete(keyOf(person, code))
  kept.set(keyOf(person, code), { read, at })
  for (const oldest of kept.keys()) {
    if (kept.size <= MOST) break
    kept.delete(oldest)
  }
}

export const keptAt = (person: string, code: string): number | null => kept.get(keyOf(person, code))?.at ?? null

/** Tests only: as after a reload. */
export const forgetBaskets = (): void => kept.clear()

const NOW: Readonly<Partial<Record<QueueItem['kind'], 'WORKING' | 'PAUSED'>>> = { 'production.scan.start': 'WORKING', 'production.scan.resume': 'WORKING', 'production.scan.pause': 'PAUSED' }

/**
 * The basket with what this person did to it a moment ago. The office says "may start" only of work that stands still, so a basket read while it ran says no:
 * after their own pause they may go on, or "Continue" is missing until there is a network again. Who may finish running work may start it.
 */
export const worked = (read: BasketRead, state: 'WORKING' | 'PAUSED'): BasketRead => ({
  ...read,
  work: { ...read.work, state, mine: true },
  can: read.can && { ...read.can, start: state === 'PAUSED' && (read.can.start || read.can.done) },
})

/**
 * The basket as last read, with what this person did since: started or paused, waiting on this phone or already at the office. A Done or a move that waits
 * is said by the page itself (./sent-on.ts waitsToGo). Null: never read here.
 */
export function keptBasket(person: string | null, code: string, items: readonly Pick<QueueItem, 'kind' | 'payload' | 'state' | 'refusal' | 'workerId' | 'occurredAt' | 'seq'>[]): { readonly read: BasketRead; readonly at: number } | null {
  const was = person === null ? undefined : kept.get(keyOf(person, code))
  if (!was) return null
  const last = items
    .filter((item) => item.workerId === person && NOW[item.kind] !== undefined && item.payload.code === was.read.basket?.code && item.refusal === null && (item.state === 'waiting' || Date.parse(item.occurredAt) > was.at))
    .sort((a, b) => a.seq - b.seq)
    .at(-1)
  return last ? { ...was, read: worked(was.read, NOW[last.kind]!) } : was
}

/** How long a basket that was read ahead is good enough, and how many are read at one look at Home. */
export const AHEAD_MS = 3 * 60_000
const AHEAD = 6

/** The baskets a person at this Home opens next: the ones in their hands, the ones given to them, then the first that wait here. Never one that waits on somebody else's bench. */
export function soonNeeded(home: Pick<BasketHome, 'given' | 'here'>): readonly string[] {
  const rows = [...(home.given ?? []), ...home.here]
  const mine = (row: BasketRow) => row.worker?.mine === true || row.givenToYou === true
  const free = (row: BasketRow) => !mine(row) && !row.worker && !row.onHold
  return [...new Set([...rows.filter(mine), ...rows.filter(free)].map((row) => row.code))].slice(0, AHEAD)
}
