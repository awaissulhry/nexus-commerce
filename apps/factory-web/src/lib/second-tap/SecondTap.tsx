'use client'

import { useEffect } from 'react'
import { watchSecondTaps } from './watch'

/** Keeps the second tap of a finger away from a button that came under it (./second-tap.ts), on every page. Draws nothing. */
export function SecondTap() {
  useEffect(() => watchSecondTaps(window), [])
  return null
}
