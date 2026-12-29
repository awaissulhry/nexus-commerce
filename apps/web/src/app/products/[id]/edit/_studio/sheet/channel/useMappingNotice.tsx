'use client'

import { useEffect, useRef, useState } from 'react'
import { Banner } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { MAPPING_REREAD_MS, mappingNotice, type MappingMeta } from './mappingNotice'

/** The line above the sheet while values from the mapping rules are missing, and the quiet reads that bring them. */
export function useMappingNotice(meta: MappingMeta | null | undefined, readAgain: () => void) {
  const [reads, setReads] = useState(0)
  const again = useRef(readAgain)
  again.current = readAgain
  const notice = mappingNotice(meta, reads)
  const waiting = notice !== null
  // `meta` is a new object after every read: a read that still misses them starts the next wait.
  useEffect(() => {
    if (!waiting) { setReads(0); return }
    const delay = MAPPING_REREAD_MS[reads]
    if (delay === undefined) return
    const timer = setTimeout(() => { setReads(n => n + 1); again.current() }, delay)
    return () => clearTimeout(timer)
  }, [waiting, reads, meta])
  if (!notice) return null
  return <Banner tone="info" title={notice.title} action={<Button size="sm" variant="secondary" onClick={() => again.current()}>Read again</Button>}>
    <span title={notice.detail}>{notice.text}</span>
  </Banner>
}
