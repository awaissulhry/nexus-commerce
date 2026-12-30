'use client'

import { createElement, useCallback } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useToast } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { isApiError } from '../../../../lib/api/errors'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { useUndo } from '../../../../lib/undo/use-undo'
import { useFlowWords } from '../record/flow-words'
import { messageStands } from '../record/take-back/standing'
import { orderUndone } from '../record/take-back/undone-here'
import { depthCanOf } from '../depth/model'
import { sendConfirmationHref } from '../record/send-door'
import { takeConfirmBack } from './look-api'

interface Made {
  readonly orderId: string
  readonly number: string
  readonly told: boolean
  /** false: it waits, for whom `waitsFor` says. */
  readonly confirmed: boolean
  readonly waitsFor: 'CREDIT' | 'YES' | 'MEASUREMENTS' | null
}

/**
 * "SO-0108 is confirmed. The customer hears it in 10 seconds. · Undo" — said at the foot of the page once the window is gone, by every page that
 * opens it. Undo is the server's own take-back of the confirm: the order waits for our yes again. The customer's news waits on the server a little
 * longer than the button, so an Undo is never followed by it. Nobody of the customer reads the portal: the sentence says only what is true, and
 * who may send our confirmation has the button for it beside.
 */
export function useConfirmUndo(onAnswer?: () => void): (made: Made) => void {
  const api = useOfficeApi()
  const f = useFlowWords()
  const { doneWithUndo } = useUndo()
  const { toast } = useToast()
  const router = useRouter()
  const prefix = /^\/w\/[^/]+/.exec(usePathname() ?? '')?.[0] ?? ''
  const can = depthCanOf(useOfficeSession().permissions)
  const sends = can.manage && can.price
  return useCallback(
    (made) => {
      // It is made and waits for somebody: never "confirmed", and the customer hears nothing of it yet. Nothing to take back: it waits.
      if (!made.confirmed) return toast(f(`cf.waits.${made.waitsFor ?? 'YES'}`, { number: made.number }), 'warning')
      const message = doneWithUndo({
        message: f(made.told ? 'cf.done.toast' : 'cf.done.toastQuiet', { number: made.number }),
        undo: async (key) => {
          await takeConfirmBack(api, made.orderId, {}, key)
          // The order's own page stands open by now: it reads itself again.
          orderUndone(made.orderId)
        },
        ...(!made.told && sends ? { act: createElement(Button, { size: 'sm', onClick: () => router.push(sendConfirmationHref(prefix, made.orderId)) }, f('cf.done.sendIt')) } : {}),
        undone: f('cf.done.undone', { number: made.number }),
        // The seconds are over and the customer was told: the order's own "Take back…" asks why.
        refusal: (error) => (isApiError(error) && error.kind === 'invalid' ? f('cf.done.told') : null),
        ...(onAnswer ? { onAnswer } : {}),
      })
      messageStands('CONFIRM', made.orderId, message)
    },
    [api, f, doneWithUndo, onAnswer, toast, router, prefix, sends],
  )
}
