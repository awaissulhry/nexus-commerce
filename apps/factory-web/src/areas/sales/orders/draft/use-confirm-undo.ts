'use client'

import { useCallback } from 'react'
import { isApiError } from '../../../../lib/api/errors'
import { useOfficeApi } from '../../../../lib/session/context'
import { useUndo } from '../../../../lib/undo/use-undo'
import { useFlowWords } from '../record/flow-words'
import { takeConfirmBack } from './look-api'

/**
 * "SO-0108 is confirmed. The customer hears it in 10 seconds. · Undo" — said at the foot of the page once the window is gone, by every page that
 * opens it. Undo is the server's own take-back of the confirm: the order waits for our yes again. The customer's news waits on the server a little
 * longer than the button, so an Undo is never followed by it. Nobody of the customer reads the portal: the sentence says only what is true.
 */
export function useConfirmUndo(onAnswer?: () => void): (made: { readonly orderId: string; readonly number: string; readonly told: boolean }) => void {
  const api = useOfficeApi()
  const f = useFlowWords()
  const { doneWithUndo } = useUndo()
  return useCallback(
    (made) => {
      doneWithUndo({
        message: f(made.told ? 'cf.done.toast' : 'cf.done.toastQuiet', { number: made.number }),
        undo: async (key) => void (await takeConfirmBack(api, made.orderId, {}, key)),
        undone: f('cf.done.undone', { number: made.number }),
        // The seconds are over and the customer was told: the order's own "Take back…" asks why.
        refusal: (error) => (isApiError(error) && error.kind === 'invalid' ? f('cf.done.told') : null),
        ...(onAnswer ? { onAnswer } : {}),
      })
    },
    [api, f, doneWithUndo, onAnswer],
  )
}
