import { useEffect, useRef, useState } from 'react'
import type { AskBody } from './api'
import type { ImpactView } from './ask-model'

/** What an ask means: null while nothing can be asked yet. `problem`: the ask itself was refused (said in the window). */
export interface LiveImpact {
  readonly state: 'loading' | 'error' | 'ready'
  readonly view: ImpactView | null
  readonly problem: string | null
}

/** What the meaning hangs on: the ask without its words and its files. */
export const impactKeyOf = (body: AskBody): string => {
  const { note: _note, fileIds: _files, ...rest } = body as AskBody & { note?: unknown; fileIds?: unknown }
  return JSON.stringify(rest)
}

const WAIT_MS = 250

/**
 * What an ask means, read while it is filled in: it stands under the form, and the ONE button sends. One read per ask (a word typed in the
 * note reads nothing again), the newest alone counts. `refused`: a no to the ask itself, in a key; null: it could not be read.
 */
export function useLiveImpact(input: { readonly body: AskBody | null; readonly read: (body: AskBody, signal: AbortSignal) => Promise<ImpactView>; readonly refused: (error: unknown) => string | null }): {
  readonly impact: LiveImpact | null
  readonly again: () => void
} {
  const key = input.body ? impactKeyOf(input.body) : null
  const [answer, setAnswer] = useState<(LiveImpact & { readonly key: string }) | null>(null)
  const [round, setRound] = useState(0)
  const now = useRef(input)
  now.current = input
  useEffect(() => {
    if (key === null) return
    const control = new AbortController()
    const wait = setTimeout(() => {
      const { body, read, refused } = now.current
      if (!body) return
      read(body, control.signal)
        .then((view) => {
          if (!control.signal.aborted) setAnswer({ key, state: 'ready', view, problem: null })
        })
        .catch((error: unknown) => {
          if (!control.signal.aborted) setAnswer({ key, state: 'error', view: null, problem: refused(error) })
        })
    }, WAIT_MS)
    return () => {
      clearTimeout(wait)
      control.abort()
    }
  }, [key, round])
  const again = () => {
    setAnswer(null)
    setRound((value) => value + 1)
  }
  if (key === null) return { impact: null, again }
  return { impact: answer?.key === key ? answer : { state: 'loading', view: null, problem: null }, again }
}
