'use client'

import { useEffect } from 'react'
import { lightOnPaper } from './paper'

/** Every page prints light, also from a dark screen (./paper.ts). */
export function PaperTheme() {
  useEffect(() => lightOnPaper(window, document.documentElement), [])
  return null
}
