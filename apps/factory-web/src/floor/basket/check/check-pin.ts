'use client'

import { useSyncExternalStore } from 'react'

/**
 * Whose PIN signs normal quality checks on this device now, and for how long (the server decides: API platform/auth/floor/step-up requireFloorCheckPin; this
 * is only what the screen says, so that nobody presses in another person's name). Set with each answer that says who is signed in, and by each PIN; gone with
 * the person.
 */
export interface CheckPin {
  readonly name: string
  readonly until: string
}

let kept: CheckPin | null = null
let person: string | null = null
const readers = new Set<() => void>()
const tell = () => readers.forEach((reader) => reader())

/** Who is signed in, with what the server says of their PIN; null: nobody. */
export function keepCheckPin(who: { readonly name: string; readonly until: string | null } | null): void {
  person = who?.name ?? null
  kept = who?.until ? { name: who.name, until: who.until } : null
  tell()
}

/** The person signed in typed their PIN. */
export function checkPinTyped(until: string | undefined): void {
  if (person === null || !until) return
  kept = { name: person, until }
  tell()
}

/** The whole minutes left, at least one while it holds; 0: over. */
export function minutesLeft(until: string, now: number): number {
  const left = Date.parse(until) - now
  return left > 0 ? Math.ceil(left / 60_000) : 0
}

const say = (): string => {
  const minutes = kept ? minutesLeft(kept.until, Date.now()) : 0
  return kept && minutes > 0 ? `${minutes}|${kept.name}` : ''
}

function listen(reader: () => void): () => void {
  readers.add(reader)
  const clock = setInterval(reader, 5_000)
  return () => {
    readers.delete(reader)
    clearInterval(clock)
  }
}

/** Null: the next check asks the PIN. */
export function useCheckPin(): { readonly name: string; readonly minutes: number } | null {
  // On the server nobody is signed in, so nothing is said there either.
  const said = useSyncExternalStore(listen, say, say)
  if (said === '') return null
  const cut = said.indexOf('|')
  return { minutes: Number(said.slice(0, cut)), name: said.slice(cut + 1) }
}
