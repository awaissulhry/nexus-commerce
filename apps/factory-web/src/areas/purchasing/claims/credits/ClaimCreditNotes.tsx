'use client'

import { useCallback, useEffect, useState } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi } from '../../../../lib/session/context'
import { refusalCode } from '../../../_shared/record-thread/state'
import type { Claim } from '../api'
import { isForClaim, isNotForClaim, readClaimCredits, type ClaimCredits } from './api'
import { CreditNotesNote } from './view/CreditNotesNote'

const PROBLEMS: Readonly<Record<string, string>> = { IN_PAYMENT_LIST: 'credit.ask.inList', REST_DONE: 'credit.ask.restDone', CLAIM_HAS_CREDIT: 'credit.ask.hasCredit' }

/** The supplier's credit notes beside a claim for a credit: which one it is, said with one press, and the way back. */
export function ClaimCreditNotes({ claim, prefix, onSaid }: { readonly claim: Claim; readonly prefix: string; readonly onSaid: () => void }) {
  const api = useOfficeApi()
  const t = useT('purchasing-claims')
  const { toast } = useToast()
  const [credits, setCredits] = useState<ClaimCredits | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const read = useCallback(async () => {
    try {
      setCredits(await readClaimCredits(api, claim.id))
    } catch {
      // Beside the claim, never in its way.
      setCredits(null)
    }
  }, [api, claim.id])
  useEffect(() => {
    void read()
  }, [read, claim.version, claim.status])
  if (!credits) return null
  const press = (act: () => Promise<string>) => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    act()
      .then((said) => {
        toast(said, 'success')
        onSaid()
      })
      .catch((error: unknown) => setProblem(PROBLEMS[refusalCode(error) ?? ''] ?? 'credit.ask.failed'))
      .finally(() => {
        setBusy(false)
        void read()
      })
  }
  return (
    <CreditNotesNote
      model={{ prefix, status: claim.status, currency: claim.credit.currency, credits, busy, problem }}
      onYes={(credit) => press(async () => t((await isForClaim(api, credit, claim.id, newIdempotencyKey())).claimClosed ? 'credit.ask.done' : 'credit.ask.doneClosed', { number: credit.number }))}
      onNo={(credit) => press(async () => t((await isNotForClaim(api, credit, claim.id, newIdempotencyKey())).claimOpened ? 'credit.ask.opened' : 'credit.ask.saidNo', { number: credit.number }))}
    />
  )
}
