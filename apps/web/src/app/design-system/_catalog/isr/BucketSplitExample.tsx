'use client'

import { useState } from 'react'
import { BucketSplit, type BucketValue } from '@/design-system/floor/BucketSplit'

/*
 * 2026-12-14 — ISR v2 W0-DS2: one received quantity split into Good / Hold / Failed / Scrap (`packages/ui/src/floor/
 * BucketSplit`, boards I21, I22, I27). Verify: ±1 / ±10 stop at the room left, the status line says "left to place",
 * "over" or "Adds up to 12"; Tab reaches each number, ↑ ↓ step 1, Page ↑ ↓ step 10, Home 0, End all the room left; the
 * second split works Good out as the rest. Light and dark, 1440 and 390 (44 px buttons, cards stack).
 */
export function BucketSplitExample() {
  const [split, setSplit] = useState<Partial<BucketValue>>({ pass: 8, hold: 1 })
  const [rest, setRest] = useState<Partial<BucketValue>>({ hold: 2 })
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--nds-space-16)' }}>
      <BucketSplit label="Split 12 counted" total={12} value={split} onChange={setSplit} />
      <BucketSplit label="Split 12 counted, Good is the rest" total={12} value={rest} onChange={setRest} rest="pass" buckets={['pass', 'hold', 'fail']} />
    </div>
  )
}
