'use client'

import { watchCallsFirst } from './watch'

// As the program loads, before any page is drawn: whoever listens first is heard first (./watch.ts).
if (typeof window !== 'undefined') watchCallsFirst(window)

/** No question of the browser stands before a call to the ambulance, on every page. Draws nothing: it is here so that every page carries it. */
export function CallFirst() {
  return null
}
