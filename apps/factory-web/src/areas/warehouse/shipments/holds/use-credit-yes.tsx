'use client'

import { useState, type ReactElement } from 'react'
import { HOLD_REFUSALS } from '@nexus/factory-domain/shipping/holds/holds'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { StepUpModal } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { useUndo } from '../../../../lib/undo/use-undo'
import { useReadFirst } from '../../../../lib/read-first/read-first'
import { isStepUpCancelled, useStepUp } from '../../../quality/_shared/hooks'
import { useAskAgain } from '../../leaving/ask-again'
import { askCredit } from '../api'
import { letGo, takeYesBack, type Hold } from './api'
import { CREDIT_NS, type CreditYesActions, type CreditYesState } from './view/CreditYes'

/**
 * "Yes, let it go" where the app's own hold for credit stands: one press is the yes to the credit (as in Home › Approvals) and the hold goes with it;
 * Undo takes it back while the goods are here. Who sends the goods asks for the yes with one press; after a no, with a word. The words are of
 * CREDIT_NS: whoever calls this draws inside them, and puts `windows` on the page.
 */
export interface CreditGoods {
  readonly id: string
  readonly number: string
  readonly customer?: string | undefined
}

/** The refusal in the reader's words: the code first (a hold's, or nobody to ask), else that nothing was changed. */
export function creditProblem(error: unknown): string {
  const paths = isApiError(error) ? error.issues.map((issue) => issue.path) : []
  const code = HOLD_REFUSALS.find((entry) => paths.includes(`refusal/${entry}`))
  if (code && code !== 'ALREADY_HELD' && code !== 'MAY_NOT_RELEASE' && code !== 'NEEDS_A_YES') return `refusal.${code}`
  return paths.includes('credit/NOBODY') ? 'refusal.NOBODY' : 'refusal.failed'
}

export function useCreditYes(goods: CreditGoods | null, hold: Pick<Hold, 'id' | 'yes'> | null, mayAsk: boolean, onChanged: () => void): { readonly state: CreditYesState; readonly actions: CreditYesActions; readonly windows: ReactElement } {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const prefix = session.company ? companyPrefix(session.company.code) : null
  const t = useT(CREDIT_NS)
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const again = useAskAgain(onChanged)
  const { waits } = useReadFirst(goods && hold?.yes ? hold.id : null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const run = async (work: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      await work()
    } catch (error) {
      if (isStepUpCancelled(error)) return
      setProblem(t(creditProblem(error)))
    } finally {
      setBusy(false)
      onChanged()
    }
  }

  return {
    state: {
      busy,
      waits,
      problem,
      mayAsk,
      ways: {
        limit: prefix && hold?.yes?.raiseLimitOf ? `${prefix}/sales/customers/${encodeURIComponent(hold.yes.raiseLimitOf)}?tab=money` : null,
        second: prefix && session.permissions.includes('users.invite') ? `${prefix}/admin/users?new=invite` : null,
      },
    },
    actions: {
      onYes: () =>
        void run(async () => {
          if (!goods || !hold || waits) return
          const key = newIdempotencyKey()
          const { holds, said } = await guard('stepUp.title', () => letGo(api, goods.id, hold.id, hold.yes!.seen, key))
          // Not by this press: somebody else said it in the same moment, or the credit is fine again. There is nothing of theirs to take back.
          if (!said?.mine) {
            // Pieces came on in this very moment: a yes was said, and they are new to it.
            const added = holds.holds.find((entry) => entry.inForce && entry.yes?.added)?.yes?.added
            if (added) return void toast(t('added', { count: added }), 'warning')
            const word = said?.by ? (holds.held ? 'alreadyStill' : 'already') : holds.held ? 'freeStill' : 'FREE'
            return void toast(t(`done.${word}`, { name: said?.by ?? '', number: goods.number }), holds.held ? 'warning' : 'success')
          }
          doneWithUndo({
            message: t(holds.held ? 'done.yesStill' : 'done.yes', { number: goods.number }),
            undone: t('done.undone', { number: goods.number }),
            undo: (undoKey) => takeYesBack(api, goods.id, hold.id, undoKey).then(({ left }) => void (left > 0 && toast(t('done.left', { count: left }), 'warning'))),
            refusal: (error) => t(creditProblem(error)),
            onAnswer: onChanged,
          })
        }),
      onAsk: () => {
        if (!goods || !hold?.yes) return
        if (hold.yes.no) return again.ask([{ id: goods.id, number: goods.number, customer: goods.customer, no: hold.yes.no }])
        void run(async () => {
          const answer = await askCredit(api, goods.id, null, newIdempotencyKey())
          toast(t(`done.${answer}`, { number: goods.number }), 'success')
        })
      },
    },
    windows: (
      <>
        {again.window}
        {stepUp.open ? (
          <StepUpModal
            open
            title={t('code.title')}
            sentence={t('code.sentence')}
            busy={stepUp.busy}
            error={stepUp.problem ? t(`code.problem.${stepUp.problem.split('.').at(-1)!}`) : null}
            confirmLabel={t('code.confirm')}
            onSubmit={(code) => void submitStepUp(code)}
            onClose={cancelStepUp}
          />
        ) : null}
      </>
    ),
  }
}
