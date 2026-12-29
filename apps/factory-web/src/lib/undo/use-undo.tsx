'use client'

import { useCallback, useMemo, type ReactNode } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../api/client'
import { takeActs } from '../api/recent-acts'
import { useLocale } from '../i18n/provider'
import { sayHere } from './keep'
import { UNDO_SECONDS, undoLost, undoRefusalSaid } from './model'
import { useToastPlace } from './place'
import { useUndoWords } from './words'
import { InTopWindow } from './view/InTopWindow'
import { SaidLine, UndoBar } from './view/UndoBar'

/**
 * `doneWithUndo`: an act went, so say it at the foot of the page with its Undo. Written at once, taken back by the server: the act is on the
 * server before this is called, and `undo` calls the server's OWN take-back of it. An act with no way back on the server says a plain
 * message (`useToast`) and never "Undo".
 *
 *   one key       the take-back gets the same Idempotency-Key on every press: pressed again after a lost answer, it is never done twice
 *   no answer     the bar stays, also when its time is up: "Not undone yet · Try again"
 *   the server's no   something newer stands on it: each by its name, with the link; else the page's own words (`refusal`) or a plain sentence
 *   a person at it   the seconds stop while the mouse is over it or the keyboard in it, and the server waits with what goes outside (./keep.ts,
 *                 ./clock.ts); ⌥ Z brings the keyboard to it (./reach.ts)
 *   a window      while one is open, the bar and what is said after it stand inside the top one, above its buttons; when it closes they are at
 *                 the foot of the page, with the seconds that are left (./windows.ts). Nothing to do for the page that calls this
 *
 * The message lives in the shell, so it outlives the page that said it.
 */

/** What became of a press, when the page says it itself: `said` it is over; `kept` the page's window asks something first; `lost` no answer. */
export type UndoEnd = 'undone' | 'said' | 'kept' | 'lost'

export interface UndoAsk {
  /** What was done, in one short sentence: "SO-0108 is confirmed. The customer hears it in 10 seconds." */
  readonly message: ReactNode
  /** A button for what comes next ("Print"), beside Undo. */
  readonly act?: ReactNode
  /** The server's take-back. Send `key` as the Idempotency-Key. Nothing answered = undone; an error is read here. `say`: how far it is, where it is many acts. */
  readonly undo: (key: string, say: (words: ReactNode) => void) => Promise<UndoEnd | void>
  /** How long the button stands (10). */
  readonly seconds?: number
  /** What is said when it is undone ("Undone."). */
  readonly undone?: string
  /** The page's own words for a refusal it knows; null: the plain sentence. What stands on the act is always said first. */
  readonly refusal?: (error: unknown) => string | null
  /** The server answered (undone, or no): the page reads again. */
  readonly onAnswer?: () => void
}

/** The bar on the page; `end` takes it away (the act's own window finished the take-back). */
export interface UndoHandle {
  readonly end: () => void
}

/** Longer than anybody waits: the bar ends itself, and one with no answer stays to be tried again. */
const STANDS_MS = 10 * 60_000
/** A no is read before it goes: it names what to do first. */
const REFUSED_MS = 10_000

export interface UndoTools {
  readonly doneWithUndo: (ask: UndoAsk) => UndoHandle
}

export function useUndo(): UndoTools {
  const { toast } = useToast()
  const locale = useLocale()
  const t = useUndoWords()
  const { hrefOf } = useToastPlace()
  const words = useMemo(() => ({ undo: t('undo'), lost: t('lost'), again: t('again'), leave: t('leave') }), [t])

  const doneWithUndo = useCallback(
    (ask: UndoAsk): UndoHandle => {
      const key = newIdempotencyKey()
      const requests = takeActs()
      let ended = false
      let endBar: (() => void) | null = null

      const onUndo = async (far: (words: ReactNode) => void): Promise<'lost' | 'kept' | 'end'> => {
        try {
          const end = (await ask.undo(key, far)) ?? 'undone'
          if (end === 'lost' || end === 'kept') return end
          if (end === 'undone') toast(<InTopWindow tone="success" text="said">{ask.undone ?? t('undone')}</InTopWindow>, 'success')
        } catch (error) {
          if (undoLost(error)) return 'lost'
          toast(
            <InTopWindow tone="danger" text="said">
              <SaidLine parts={undoRefusalSaid(error, locale, t, ask.refusal?.(error) ?? null)} hrefOf={hrefOf} />
            </InTopWindow>,
            'danger',
            { duration: REFUSED_MS },
          )
        }
        ask.onAnswer?.()
        return 'end'
      }

      toast(
        <UndoBar
          message={ask.message}
          act={ask.act}
          words={words}
          ms={(ask.seconds ?? UNDO_SECONDS) * 1000}
          onHere={(here) => sayHere(requests, here)}
          onUndo={onUndo}
          onReady={(end) => {
            endBar = end
            if (ended) end()
          }}
        />,
        'success',
        { duration: STANDS_MS },
      )
      return {
        end: () => {
          ended = true
          endBar?.()
        },
      }
    },
    [toast, locale, t, words, hrefOf],
  )
  return useMemo(() => ({ doneWithUndo }), [doneWithUndo])
}
