'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../lib/api/client'
import { UNDO_SECONDS } from '../../../lib/undo/model'
import { useUndo, type UndoHandle } from '../../../lib/undo/use-undo'
import { beforeSignOut } from '../../shell/before-sign-out'
import { usePortalApi } from '../../shell/frame'
import { answerClaim, type AnswerBody, type Claim } from './api'
import { goesSoon, refusalOf } from './model'
import type { ClaimWords } from './words'

/**
 * The answer to a claim cannot be taken back once we have it, so the press waits here for ten seconds with Undo and goes then. It goes at once when
 * the page is left or closed, and on a phone when it is put away, so an answer that was given is never lost; the browser finishes the call by itself. On a
 * computer another tab may be looked at meanwhile. The same answer keeps its key: pressed again after a lost
 * connection it is the same answer.
 */
export type AnswerState = { readonly state: 'idle' } | { readonly state: 'soon' | 'going' } | { readonly state: 'failed'; readonly key: string; readonly again: boolean }

/** A phone or a tablet ends a page that is put away, often without a word. */
const putAway = (): boolean => window.matchMedia('(pointer: coarse)').matches

interface Waiting {
  readonly body: AnswerBody
  readonly key: string
  readonly timer: ReturnType<typeof setTimeout>
  readonly bar: UndoHandle
}

export function useClaimAnswer(claimId: string, words: ClaimWords, onAnswered: (claim: Claim | null) => void, /** It did not go: taken back (null), or refused and why (a key of the words). */ onBack: (why: string | null) => void): { readonly now: AnswerState; readonly press: (body: AnswerBody) => void; readonly again: () => void } {
  const api = usePortalApi()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const [now, setNow] = useState<AnswerState>({ state: 'idle' })
  const waiting = useRef<Waiting | null>(null)
  const last = useRef<{ readonly body: AnswerBody; readonly key: string } | null>(null)
  const here = useRef(true)
  const said = useRef({ words, onAnswered, onBack })
  said.current = { words, onAnswered, onBack }

  const send = useCallback(
    async (body: AnswerBody, key: string) => {
      last.current = { body, key }
      if (here.current) setNow({ state: 'going' })
      try {
        const claim = await answerClaim(api, claimId, body, key)
        if (here.current) setNow({ state: 'idle' })
        said.current.onAnswered(claim)
      } catch (error) {
        const refused = refusalOf(error)
        if (here.current) {
          setNow({ state: 'failed', ...refused })
          if (!refused.again) said.current.onBack(refused.key)
        }
        else toast(said.current.words.t('problem.left'), 'danger')
        if (!refused.again) said.current.onAnswered(null)
      }
    },
    [api, claimId, toast],
  )

  /** What waits goes now. */
  const flush = useCallback(async (): Promise<void> => {
    const entry = waiting.current
    if (!entry) return
    waiting.current = null
    clearTimeout(entry.timer)
    entry.bar.end()
    await send(entry.body, entry.key)
  }, [send])

  useEffect(() => {
    here.current = true
    const go = () => void flush()
    const hidden = () => (document.visibilityState === 'hidden' && putAway() ? go() : undefined)
    const signedOut = beforeSignOut(flush)
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('pagehide', go)
    return () => {
      here.current = false
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('pagehide', go)
      signedOut()
      go()
    }
  }, [flush])

  const press = useCallback(
    (body: AnswerBody) => {
      if (waiting.current) return
      const { t, say, day } = said.current.words
      const bar = doneWithUndo({
        message: say(goesSoon(body, day)),
        seconds: UNDO_SECONDS,
        undone: t('soon.undone'),
        undo: () => {
          const entry = waiting.current
          if (!entry) {
            toast(t('soon.late'), 'info')
            return Promise.resolve('said' as const)
          }
          waiting.current = null
          clearTimeout(entry.timer)
          setNow({ state: 'idle' })
          said.current.onBack(null)
          return Promise.resolve('undone' as const)
        },
      })
      waiting.current = { body, key: newIdempotencyKey(), bar, timer: setTimeout(() => void flush(), UNDO_SECONDS * 1000) }
      setNow({ state: 'soon' })
    },
    [doneWithUndo, flush, toast],
  )
  const again = useCallback(() => {
    if (last.current) void send(last.current.body, last.current.key)
  }, [send])
  return { now, press, again }
}
