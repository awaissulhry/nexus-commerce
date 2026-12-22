'use client'

import { useEffect, useRef, useState } from 'react'
import { phoneMedia } from './media-kept'
import type { WaitingText } from './model'

/** The photos and voice messages that wait, as addresses of this browser: read once each from the phone, let go when their message went or the page closes. */
export function useKeptLooks(waiting: readonly WaitingText[]): Readonly<Record<string, string>> {
  const [looks, setLooks] = useState<Readonly<Record<string, string>>>({})
  const made = useRef(new Map<string, string | null>())
  useEffect(() => {
    const now = new Set(waiting.flatMap((one) => (one.media ? [one.clientEventId] : [])))
    for (const [id, url] of made.current) {
      if (now.has(id)) continue
      if (url) URL.revokeObjectURL(url)
      made.current.delete(id)
    }
    for (const id of now) {
      if (made.current.has(id)) continue
      made.current.set(id, null)
      void phoneMedia().get(id).then((blob) => {
        if (!blob || !made.current.has(id)) return
        const url = URL.createObjectURL(blob)
        made.current.set(id, url)
        setLooks((before) => ({ ...before, [id]: url }))
      })
    }
  }, [waiting])
  useEffect(() => {
    const kept = made.current
    return () => {
      for (const url of kept.values()) if (url) URL.revokeObjectURL(url)
      kept.clear()
    }
  }, [])
  return looks
}
