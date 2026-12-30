'use client'

import { useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'
import { sayNewVersion } from '#word-lists'
import { watchMade, wouldLose } from '../../areas/production/calls/alarm/leaving'
import { followFoot } from './foot'
import { hearPresses } from './presses'
import { PART_GONE, partMissing, watchVersion } from './watch'

/**
 * Once around every page (the root layout): the page hears of a new version of the app and says it in its one line (lib/i18n/WordsLine.tsx). The line's press
 * loads the page again; whoever made something on the page (words, a choice, a tick, a file, an open window: the question the alarm asks before it
 * moves somebody) reads that first. "Later" puts the line away for an hour.
 */
export function NewVersion({ version }: { /** The version this page was made with. */ readonly version: string }) {
  const made = useRef(false)
  const path = usePathname()
  useEffect(() => {
    made.current = false
    return watchMade(window, () => void (made.current = true))
  }, [path])
  useEffect(() => {
    const page = document.documentElement
    const presses = hearPresses(page.dataset, () => wouldLose(made.current))
    document.addEventListener('click', presses.press, true)
    const away = followFoot(page)
    // The floor watches for itself and takes a new version when nothing can be lost (floor/FloorApp.tsx).
    const watch = version === 'dev' || location.pathname.startsWith('/floor') ? null : watchVersion({ running: version, hidden: () => document.visibilityState === 'hidden', say: sayNewVersion })
    const seen = () => document.visibilityState === 'visible' && watch?.glance()
    const missed = (event: Event) => {
      if (partMissing('reason' in event ? event.reason : (event as ErrorEvent).error)) void watch?.look(true)
    }
    const gone = () => void watch?.look(true)
    addEventListener(PART_GONE, gone)
    document.addEventListener('visibilitychange', seen)
    addEventListener('error', missed)
    addEventListener('unhandledrejection', missed)
    return () => {
      presses.stop()
      away()
      watch?.stop()
      document.removeEventListener('click', presses.press, true)
      removeEventListener(PART_GONE, gone)
      document.removeEventListener('visibilitychange', seen)
      removeEventListener('error', missed)
      removeEventListener('unhandledrejection', missed)
    }
  }, [version])
  return null
}
