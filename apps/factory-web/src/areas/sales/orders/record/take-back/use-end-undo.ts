'use client'

import { useCallback } from 'react'
import { useToast } from '@nexus/ui/components'
import { isApiError } from '../../../../../lib/api/errors'
import { useOfficeApi } from '../../../../../lib/session/context'
import { useUndo } from '../../../../../lib/undo/use-undo'
import { takeEndBack, takeRefusalBack } from '../../draft/look-api'
import { useFlowWords } from '../flow-words'
import { messageStands } from './standing'

export interface Ended {
  readonly kind: 'CANCEL' | 'CLOSE' | 'REFUSE'
  /** The order; REFUSE: the order the customer sent, not confirmed yet. */
  readonly id: string
  readonly number: string
  /** Nothing takes it back: a cancel that took pieces off work orders in the same press. The message is a plain one, never with an Undo that is refused. */
  readonly forGood?: boolean
}

/**
 * "SO-0108 is cancelled. · Undo" — the message after a cancel, a close and a no, said by every page that does one. Undo is the server's own
 * take-back, so the order has the step it had. When the seconds are over and the customer was told, the server asks why: the sentence sends the
 * person to the order's own "Take back…".
 */
export function useEndUndo(onAnswer?: () => void): (ended: Ended) => void {
  const api = useOfficeApi()
  const f = useFlowWords()
  const { doneWithUndo } = useUndo()
  const { toast } = useToast()
  return useCallback(
    (ended) => {
      if (ended.forGood) return toast(f(`tb.ended.${ended.kind}`, { number: ended.number }), 'success')
      const message = doneWithUndo({
        message: f(`tb.ended.${ended.kind}`, { number: ended.number }),
        undo: async (key) => void (ended.kind === 'REFUSE' ? await takeRefusalBack(api, ended.id, {}, key) : await takeEndBack(api, ended.id, ended.kind === 'CANCEL' ? 'cancel' : 'close', {}, key)),
        undone: f(`tb.done.${ended.kind}`, { number: ended.number }),
        refusal: (error) => (isApiError(error) && error.kind === 'invalid' ? f('cf.done.told') : null),
        ...(onAnswer ? { onAnswer } : {}),
      })
      messageStands(ended.kind, ended.id, message)
    },
    [api, f, doneWithUndo, onAnswer, toast],
  )
}
