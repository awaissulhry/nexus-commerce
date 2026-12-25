'use client'

import { useCallback } from 'react'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { useOfficeApi } from '../../../../../lib/session/context'
import { useUndo } from '../../../../../lib/undo/use-undo'
import { takePrintBack } from '../../draft/look-api'
import { messageStands } from '../take-back/standing'

/**
 * The message after "Print and start the work": where the baskets start, and Undo. Undo takes the whole start back (the baskets, the work orders);
 * later the order's own "Take back…" does the same, until the first basket is started: then the server says who holds it, in words.
 */
export function usePrintUndo(onAnswer?: () => void): (done: { readonly orderId: string; /** The print of this press: Undo takes back this one, and no other. */ readonly printId?: string | undefined; readonly departments: readonly string[]; readonly cards: boolean }) => void {
  const api = useOfficeApi()
  const t = useT('print-start')
  const locale = useLocale()
  const { doneWithUndo } = useUndo()
  return useCallback(
    (done) => {
      const departments = new Intl.ListFormat(locale, { type: 'conjunction' }).format(done.departments)
      const message = doneWithUndo({
        message: !done.cards ? t('start.done.atCutting') : departments ? t('start.done.at', { departments }) : t('start.done.plain'),
        undo: async (key) => void (await takePrintBack(api, done.orderId, done.printId ? { printId: done.printId } : {}, key)),
        undone: t('start.done.undone'),
        ...(onAnswer ? { onAnswer } : {}),
      })
      messageStands('PRINT', done.orderId, message)
    },
    [api, t, locale, doneWithUndo, onAnswer],
  )
}
