'use client'

import { useState } from 'react'
import { newIdempotencyKey } from '../../lib/api/client'

/** One key for as long as a window is open: whatever is sent from it, at every press, is done once. */
export function useWindowKey(): string {
  const [key] = useState(newIdempotencyKey)
  return key
}
