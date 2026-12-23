'use client'

import { useEffect, useRef, useState } from 'react'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useT } from '../../../lib/i18n/provider'
import { useOfficeApi } from '../../../lib/session/context'
import { useUndo } from '../../../lib/undo/use-undo'
import { WithMessages } from '../../../record-panels/i18n'
import { getBankDetails, saveBankDetails, type BankDetails } from '../../finance/_shared/api'
import { bankBodyOf, type BankDraft } from '../documents/looks/model'
import { BankDialog } from '../documents/looks/view/BankDialog'
import { problemKey } from '../shared/model'
import { isStepUpCancelled, useStepUp } from '../shared/step-up'
import { StepUp } from '../shared/view/parts'
import { NS } from './model'

export interface BankOf {
  readonly id: string
  readonly name: string
}
interface BankWindowProps {
  readonly company: BankOf
  readonly onClose: () => void
  /** Saved: the page reads again. */
  readonly onSaved: () => void
  /** The Undo at the foot of the page; not while another window lies under this one. */
  readonly undo?: boolean
}

/** The bank account of one company, from wherever it is said to be missing: read when it opens, saved with a fresh code (the server asks it). */
export function BankWindow(props: BankWindowProps) {
  return (
    <WithMessages namespaces={[NS, 'admin', 'admin-looks']}>
      <Window {...props} />
    </WithMessages>
  )
}

function Window({ company, onClose, onSaved, undo = false }: BankWindowProps) {
  const t = useT(NS)
  const api = useOfficeApi()
  const { doneWithUndo } = useUndo()
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const [details, setDetails] = useState<BankDetails | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const key = useRef<{ readonly draft: BankDraft; readonly key: string } | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    getBankDetails(api, company.id, controller.signal).then(setDetails, (error: unknown) => (controller.signal.aborted ? undefined : setProblem(problemKey(error))))
    return () => controller.abort()
  }, [api, company.id])

  const save = async (draft: BankDraft) => {
    if (busy || !details) return
    setBusy(true)
    setProblem(null)
    // The same words again are the same request; other words are another one.
    if (key.current?.draft !== draft) key.current = { draft, key: newIdempotencyKey() }
    const idempotencyKey = key.current.key
    try {
      const saved = await guard('stepUp.sentence.default', () => saveBankDetails(api, company.id, { version: details.version, ...bankBodyOf(draft) }, idempotencyKey))
      onClose()
      onSaved()
      if (undo) {
        doneWithUndo({
          message: t(saved.bank ? 'bank.saved' : 'bank.taken', { name: company.name }),
          undo: async (undoKey) => {
            const was = details.bank ?? { accountHolder: null, iban: null, bic: null, bankName: null }
            await saveBankDetails(api, company.id, { version: saved.version, ...was }, undoKey)
          },
          onAnswer: onSaved,
        })
      }
    } catch (error) {
      if (!isStepUpCancelled(error)) setProblem(problemKey(error))
    } finally {
      setBusy(false)
    }
  }

  // The form starts from what is kept: it is drawn once that is read.
  return (
    <>
      {(details || problem) && <BankDialog key={details ? 'read' : 'failed'} details={details} companyName={company.name} title={t('bank.title', { name: company.name })} busy={busy || !details} problem={problem} onClose={onClose} onSave={(draft) => void save(draft)} />}
      <StepUp model={stepUp} onSubmit={(code) => void submitStepUp(code)} onClose={cancelStepUp} />
    </>
  )
}
