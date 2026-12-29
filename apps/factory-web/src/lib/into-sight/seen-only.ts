import { createElement, type ReactElement } from 'react'

const said = new Map<string, ReactElement>()

/**
 * Words at the foot that also stand in a line of the page. The line is read aloud by itself; at the foot they are only for the eyes, or a screen reader says
 * them twice. The same words are the same message: the place at the foot shows them once.
 */
export function seenOnly(words: string): ReactElement {
  const before = said.get(words)
  if (before) return before
  if (said.size > 50) said.clear()
  const now = createElement('span', { 'aria-hidden': true }, words)
  said.set(words, now)
  return now
}
