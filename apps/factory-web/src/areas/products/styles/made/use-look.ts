'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useOfficeApi } from '../../../../lib/session/context'
import { lookBeforeSave, type Look, type SaveOut } from './api'

/** A pause in the typing before the server is asked. */
const PAUSE_MS = 500

export interface LookDoor {
  /** What the press would do now; the last answer stays on the screen while the next one is read. null: nothing to save, or not known. */
  readonly look: Look | null
  readonly reading: boolean
  /** The answer for exactly what stands on the page now; null: the server did not say (the press then says why itself). */
  readonly now: () => Promise<{ readonly look: Look | null; readonly onScreen: boolean }>
}

/** What "Save and use it" would do with the changes on the page: read after every change, so it stands there before the press. */
export function useLook(styleId: string, body: SaveOut | null): LookDoor {
  const api = useOfficeApi()
  const key = body ? JSON.stringify(body) : null
  const [shown, setShown] = useState<{ readonly key: string; readonly look: Look | null } | null>(null)
  const asked = useRef<{ readonly key: string; readonly answer: Promise<Look | null> } | null>(null)
  const latest = useRef({ key, body })
  latest.current = { key, body }

  const ask = useCallback((): Promise<Look | null> => {
    const now = latest.current
    if (now.key === null || now.body === null) return Promise.resolve(null)
    if (asked.current?.key === now.key) return asked.current.answer
    const mine = now.key
    const answer = lookBeforeSave(api, styleId, now.body).catch(() => null)
    asked.current = { key: mine, answer }
    void answer.then((look) => (latest.current.key === mine ? setShown({ key: mine, look }) : undefined))
    return answer
  }, [api, styleId])

  useEffect(() => {
    if (key === null) {
      asked.current = null
      setShown(null)
      return
    }
    const timer = setTimeout(() => void ask(), PAUSE_MS)
    return () => clearTimeout(timer)
  }, [ask, key])

  return {
    look: key === null ? null : (shown?.look ?? null),
    reading: key !== null && shown?.key !== key,
    now: async () => {
      const onScreen = shown !== null && shown.key === latest.current.key
      return { look: onScreen ? shown.look : await ask(), onScreen }
    },
  }
}
