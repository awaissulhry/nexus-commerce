'use client'

import { watchLostPresses } from './watch'

// As the program loads, before any page is drawn: whoever listens first is heard first (./watch.ts).
if (typeof window !== 'undefined') watchLostPresses(window)

/** Gives a press to its button when the page moved it under the finger (./lost-press.ts). Draws nothing: it is here so that every page carries it. */
export function LostPress() {
  return null
}
