'use client'

import { useEffect } from 'react'
import { followHints } from './follow'

/** An open hint stays at its button, on every page (./follow.ts); draws nothing itself. */
export function HintFollows() {
  useEffect(() => followHints(), [])
  return null
}
