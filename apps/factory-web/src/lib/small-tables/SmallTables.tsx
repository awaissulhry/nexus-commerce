'use client'

import { useLayoutEffect } from 'react'
import { watchSmallTables } from './watch'
import './small-tables.css'

/** Every small table of the Factory shows its words whole: beside each other when they fit its box, else as cards. Draws nothing itself. */
export function SmallTables() {
  useLayoutEffect(() => watchSmallTables(), [])
  return null
}
