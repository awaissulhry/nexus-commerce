import { actMark } from '@nexus/factory-domain/events/act-mark'

/**
 * "Somebody else changed this": never said of a person's own save. The live line tells every page of a change, also the page that made it, and it is quick: its
 * hint may come before the answer, or a second after it, when the person already types the next thing. So the one client of all pages (./client.ts) tells here:
 *
 *   an act is on its way         what the line says waits until the answer is there (`onceAnswered`); not longer than a few seconds, for others work too, also while
 *                                the page sends one act after the other. An act that takes longer may be what the line speaks of, so nobody is named then
 *   its answer came              the number of its request is known, and the line's hints carry a mark of it (factory-domain events/act-mark.ts): `isOwn`
 *   its answer was lost          nobody knows whether it was done. For some seconds a change may be the person's own: then the page does not say that it was
 *                                somebody else. If it was, the next save is refused by its version, and the page says so then
 *
 * In this page's memory only: what the person did in another tab is news to this one.
 */
export const WAITS_AT_MOST_MS = 5_000
/** The server sends its hints once a second, and the program asks what was done for up to six seconds (./ask-done.ts). */
export const MAYBE_OWN_MS = 10_000
const KEPT_MS = 2 * 60_000
const MOST = 300

const own = new Map<string, number>()
const going = new Set<{ readonly since: number }>()
const waiting = new Set<() => void>()
let lostAt = Number.NEGATIVE_INFINITY

const answersAwaited = (now: number): boolean => [...going].some((act) => now - act.since < WAITS_AT_MOST_MS)
const goOn = (): void => {
  if (answersAwaited(Date.now())) return
  for (const run of [...waiting]) {
    waiting.delete(run)
    run()
  }
}

/** An act goes out; call what it gives back when its answer is there, or is known to be lost. */
export function actGoesOut(): () => void {
  const act = { since: Date.now() }
  going.add(act)
  // After five seconds nobody waits for it any more.
  const late = setTimeout(goOn, WAITS_AT_MOST_MS)
  return () => {
    if (!going.delete(act)) return
    clearTimeout(late)
    // The page hears its answer first.
    setTimeout(goOn, 0)
  }
}

/** The number of the request that did something for this page (`x-request-id`). */
export function noteOwn(requestId: string | null, now: number = Date.now()): void {
  if (!requestId) return
  for (const [mark, at] of own) if (now - at >= KEPT_MS || own.size >= MOST) own.delete(mark)
  own.set(actMark(requestId), now)
}

/** The answer of an act was lost for good: whether it was done is not known. */
export function noteLost(now: number = Date.now()): void {
  lostAt = now
}

/** When the answer of the act came that a hint is about; null: it is not known to be an act of this page. */
export function ownSince(mark: string | undefined, now: number = Date.now()): number | null {
  const at = mark === undefined ? undefined : own.get(mark)
  return at !== undefined && now - at < KEPT_MS ? at : null
}

/** Whether a hint of the live line is about what this page did itself, or may be. */
export function isOwn(mark: string | undefined, now: number = Date.now()): boolean {
  if (ownSince(mark, now) !== null) return true
  return now - lostAt < MAYBE_OWN_MS || [...going].some((act) => now - act.since >= WAITS_AT_MOST_MS)
}

/** Runs it when no answer of this page is awaited: at once, or as soon as the last one is there. */
export function onceAnswered(run: () => void): void {
  if (!answersAwaited(Date.now())) return run()
  waiting.add(run)
  // A list of a hundred acts, one after the other: there is always one on its way.
  setTimeout(() => {
    if (waiting.delete(run)) run()
  }, WAITS_AT_MOST_MS)
}
