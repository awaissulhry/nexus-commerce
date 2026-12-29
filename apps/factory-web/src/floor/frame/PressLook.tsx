'use client'

import { useEffect } from 'react'
import { watchPresses } from './press-look'

/** Every button of the floor shows the finger on it at once (./press-look.ts). */
export function PressLook() {
  useEffect(() => watchPresses(document), [])
  return null
}
