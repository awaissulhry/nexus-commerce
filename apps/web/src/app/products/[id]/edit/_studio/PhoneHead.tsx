'use client'

/**
 * A phone: the head of the studio (name, chips, Editing, market, language) took 320 of 844 px and stood still. On a tab whose
 * surface carries `data-scrolls-with-head` it scrolls away with the page (`studio.module.css`), and this line takes its place:
 * the name, the state of the save and Publish. A press on the name goes back to the top, where the whole head is.
 *
 * `StudioHeader` renders it, because it knows what waits for Publish; it is drawn in the frame's own place for it
 * (`data-phone-head`), which lies over the page and takes no room, so nothing moves when it comes or goes.
 */

import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUp } from 'lucide-react'

import { useNarrow } from '@/design-system/components'
import { Button } from '@/design-system/primitives'

import { SaveIndicator } from './SaveIndicator'
import styles from './studio.module.css'

export function PhoneHead({ name, publish }: { name: string; publish: ReactNode }) {
  const narrow = useNarrow()
  const [place, setPlace] = useState<HTMLElement | null>(null)
  const [gone, setGone] = useState(false)
  useEffect(() => {
    if (!narrow) { setGone(false); return }
    const line = document.querySelector<HTMLElement>('[data-phone-head]')
    const head = line?.previousElementSibling
    if (!line?.parentElement || !head) return
    setPlace(line)
    // Where the head cannot scroll away (a sheet, a wide window) it is always in sight, and this line never comes.
    const seen = new IntersectionObserver((entries) => setGone(!entries[entries.length - 1].isIntersecting), { root: line.parentElement })
    seen.observe(head)
    return () => seen.disconnect()
  }, [narrow])
  if (!narrow || !gone || !place) return null
  return createPortal(
    <div className={styles.phoneLine}>
      <Button className={styles.phoneName} variant="quiet" aria-label={`${name}: back to the top`} onClick={() => place.parentElement?.scrollTo({ top: 0 })}>
        <ArrowUp size={15} aria-hidden />
        <span>
          <b>{name}</b>
          {/* Its words are read aloud where they stand first, in the head. */}
          <span aria-hidden><SaveIndicator /></span>
        </span>
      </Button>
      {publish}
    </div>, place)
}
