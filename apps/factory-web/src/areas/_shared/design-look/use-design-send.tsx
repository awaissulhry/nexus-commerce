'use client'

import { useCallback, useState, type ReactNode } from 'react'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { ApiClient } from '../../../lib/api/client'
import { overrideWarningsOf, type OverrideWarning } from '../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../lib/window-shell/view/DoItAnywayWindow'
import { askApproval } from '../../../record-panels/approvals/api'
import { bringDesignWords, designQuestion, useFlowWords } from '../../sales/orders/record/flow-words'
import { designAskBodyOf, flowProblemOf } from '../../sales/orders/record/band/model'
import { confirmationRecipient } from '../../sales/orders/depth/model'
import { getParty } from '../../sales/quotes/api'
import { DesignLook } from './DesignLook'
import { inItsPlace, onlyReplaces } from './replaces'

/**
 * The office's send of a design, for the pages that show a design and are not its order's page (the chat's card, the design desk): the look, then
 * the ONE ask (the order page's rule: designAskBodyOf, the confirmation's recipient, "Do it anyway…" when a design already waits).
 */
export interface DesignToSend {
  readonly record: { readonly type: 'SalesOrder' | 'PortalOrderRequest'; readonly id: string }
  readonly number: string | null
  readonly fileId: string
  /** The other files that were handed over with it: all of them are looked at and go. */
  readonly others?: readonly string[]
  /** The customer said no to exactly this one: when. */
  readonly saidNoAt?: string | null
  readonly language: 'it' | 'en'
  readonly customer: string
  /** The customer's id where the page has it: its confirmation address is read; without it the ask goes to its portal. */
  readonly partyId: string | null
  /** The order as the page names it. */
  readonly order: string
}

export function useDesignSend(input: { readonly api: ApiClient; readonly today: () => string; /** It went: `url` a link to hand on once (null: none), `withOffice` the office has it, not the customer. */ readonly onSent: (answer: { readonly url: string | null; readonly withOffice: boolean }) => void; readonly onMoved?: () => void }): { readonly look: (design: DesignToSend) => void; readonly busy: string | null; readonly windows: ReactNode } {
  const { api, today, onSent, onMoved } = input
  const flow = useFlowWords()
  const [design, setDesign] = useState<DesignToSend | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [warnings, setWarnings] = useState<readonly OverrideWarning[] | null>(null)
  const [replaces, setReplaces] = useState(false)

  const look = useCallback((next: DesignToSend) => {
    setProblem(null)
    setWarnings(null)
    setReplaces(false)
    setDesign(next)
  }, [])
  const close = () => {
    if (busy) return
    setDesign(null)
    setWarnings(null)
  }
  const send = (override?: OverrideInput) => {
    if (!design || busy) return
    setBusy(true)
    setProblem(null)
    const recipient = design.partyId ? getParty(api, design.partyId).then((party) => confirmationRecipient(party.contacts, null)).catch(() => null) : Promise.resolve(null)
    bringDesignWords()
      .then(() => recipient)
      .then((to) => askApproval(api, { ...designAskBodyOf({ orderId: design.record.id, recordType: design.record.type, number: design.number, pictureFileId: design.fileId, others: design.others ?? [], language: design.language, today: today(), question: designQuestion, recipient: to }), ...(override ? { override } : {}) }))
      .then((answer) => {
        setDesign(null)
        setWarnings(null)
        onSent({ url: answer.url, withOffice: answer.request === null })
      })
      .catch((error: unknown) => {
        const found = overrideWarningsOf(error)
        if (!override && onlyReplaces(found)) return setReplaces(true)
        if (found && !override) return setWarnings(found.map((warning) => (warning.code === 'REPLACES_WAITING' ? { ...warning, words: flow('design.replaces') } : warning)))
        const said = flowProblemOf(error, 'design.failed')
        setProblem(flow(said.key))
        if (said.reread) onMoved?.()
      })
      .finally(() => setBusy(false))
  }

  return {
    look,
    busy: busy ? (design?.record.id ?? null) : null,
    windows: (
      <>
        <DesignLook api={api} open={design !== null && warnings === null} fileId={design?.fileId ?? null} others={design?.others ?? []} saidNoAt={design?.saidNoAt ?? null} customer={design?.customer ?? ''} order={design?.order ?? ''} busy={busy} problem={problem} replaces={replaces} onSend={() => send(replaces ? inItsPlace(flow('design.replacedBy')) : undefined)} onClose={close} />
        <DoItAnywayWindow open={warnings !== null} onClose={() => setWarnings(null)} warnings={warnings ?? []} act={{ words: flow('design.send'), run: send, busy }} problem={warnings ? problem : null} />
      </>
    ),
  }
}
