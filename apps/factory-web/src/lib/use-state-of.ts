import { useState } from 'react'

type Next<Value> = Value | ((now: Value) => Value)

const same = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((part, index) => Object.is(part, b[index]))

interface Held<Value> {
  readonly of: readonly unknown[]
  readonly value: Value
}
/** What the window holds for this thing: its own, or the start when it was held for another one. */
export const heldFor = <Value>(held: Held<Value>, of: readonly unknown[], start: Value): Held<Value> => (same(held.of, of) ? held : { of, value: start })
/** What it holds after a change made for `of`; a change for a thing that is no longer there changes nothing. */
export const heldAfter = <Value>(held: Held<Value>, of: readonly unknown[], next: Next<Value>): Held<Value> =>
  same(held.of, of) ? { of, value: typeof next === 'function' ? (next as (now: Value) => Value)(held.value) : next } : held

/**
 * A state that belongs to ONE thing (`of`): a tick, a reason, a name picked in a window. Another thing starts anew WHILE it is drawn. An effect
 * that empties it after the drawing leaves one frame in which the next window still holds the yes of the one before, and a press in that moment
 * sends it. A late answer for the thing before is dropped: so a remembered callback (useCallback, useMemo) that changes it names the same `of` in
 * its dependencies, or it goes on speaking for the thing before.
 */
export function useStateOf<Value>(of: readonly unknown[], start: Value): [Value, (next: Next<Value>) => void] {
  const [held, setHeld] = useState<Held<Value>>({ of, value: start })
  const now = heldFor(held, of, start)
  if (now !== held) setHeld(now)
  return [now.value, (next) => setHeld((current) => heldAfter(current, of, next))]
}
