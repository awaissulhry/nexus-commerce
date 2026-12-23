'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useToast } from '@nexus/ui/components'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { ApiClient } from '../../../../lib/api/client'
import { overrideWarningsOf, type OverrideWarning } from '../../../../lib/window-shell/override'
import { inItsPlace, onlyReplaces } from '../../../_shared/design-look/replaces'
import { askApproval, readRecordRequests, type OfficeRequest } from '../../../../record-panels/approvals/api'
import { getParty } from '../../quotes/api'
import { confirmationRecipient } from '../depth/model'
import { romeToday } from '../model'
import { bringDesignWords, designQuestion, useFlowWords } from '../record/flow-words'
import type { RequestBand } from '../record/band/api'
import { designAskBodyOf, designStateOf, designWithHelpOf, flowProblemOf, maySendDesign, readsDesignState, type DesignState } from '../record/band/model'
import { isDesigner } from '../../../../lib/session/designer' // the designer's wall

/**
 * owr-s1-r5-3 (no-stops row 5; plan-S1 § "Row 5" r5-3; P rec.js:505-510, office.js:62, core.js:749 designAsk) — the design of a Draft / Sent
 * order on its office page, the confirmed order's own rules (band/model.ts, use-order-flow.ts), on its request (r5-1 asks an ARTWORK there):
 *
 *   state     its ARTWORK requests (GET /approvals-out?recordType=PortalOrderRequest: who reads the design, readsDesignState — the designer
 *             on it too), else HELP while its customer's Factory designer is on it (the band's withDesigner): designWithHelpOf
 *   waiting   the open request a design WAITS on (the "Decide for <customer>…" door's, the shared CustomerOverride part)
 *   send      "Send the design for approval" (maySendDesign): the band's `send` (the request's own chosen picture, its customer's language),
 *             to the customer's known recipient (the confirmation's rule: its first active orders contact with an e-mail), else the portal
 *             task and the link once; one of the same kind waiting → the ONE "Do it anyway…" window (REPLACES_WAITING); held in words
 *             while no picture is chosen or a send runs
 */

export interface RequestDesign {
  /** The view's facts (null: nothing to say — not a Draft or Sent order). */
  readonly model: {
    readonly state: DesignState | null
    readonly reads: boolean
    readonly waitingId: string | null
    /** `toOffice` (the designer's wall): the press gives the design to the office. */
    readonly send: { readonly held: string | null; readonly onSend: () => void; readonly toOffice?: boolean } | null
    readonly mayDecide: boolean
    /** The office designer (orders.view.own without orders.view): the band's main act is the send (P office.js:62). */
    readonly designer: boolean
    readonly problem: string | null
    readonly linkOnce: string | null
    /** The designer's wall: the office has the design now (it sends it to the customer). */
    readonly withOffice?: boolean
  } | null
  /** The REPLACES_WAITING window: its warnings (null: closed), send again with the reason, close. */
  readonly override: { readonly warnings: readonly OverrideWarning[] | null; readonly busy: boolean; readonly onSend: (override: OverrideInput) => void; readonly onClose: () => void }
  /** Read the design again (after "Decide for <customer>…" or a live change). */
  readonly reread: () => void
  /** "Look and send…": the design before it goes to the customer (areas/_shared/design-look). */
  readonly look: { readonly open: boolean; readonly fileId: string | null; /** The other files that go with it. */ readonly others: readonly string[]; readonly busy: boolean; /** An older one still waits: this one takes its place. */ readonly replaces: boolean; readonly onSend: () => void; readonly onClose: () => void }
}

/** What the look shows, and its send takes. */
interface DesignShown {
  readonly fileIds: readonly string[]
  readonly language: 'it' | 'en'
}

const OPEN_STATES: readonly string[] = ['DRAFT', 'SENT']

export function useRequestDesign(input: { readonly api: ApiClient; readonly permissions: readonly string[]; readonly requestId: string | null; readonly status: string | null; readonly band: RequestBand | null; readonly partyId: string | null; readonly words: string }): RequestDesign {
  const { api, permissions, requestId, status, band, partyId, words } = input
  const office = useFlowWords()
  const live = requestId !== null && status !== null && OPEN_STATES.includes(status)
  const reads = live && readsDesignState(permissions)
  const maySend = live && maySendDesign(permissions)
  const [requests, setRequests] = useState<readonly OfficeRequest[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [linkOnce, setLinkOnce] = useState<string | null>(null)
  const [warnings, setWarnings] = useState<readonly OverrideWarning[] | null>(null)
  // The designer's wall: whether this reader's design goes to the office (the read says it), and whether it has it.
  const [toOffice, setToOffice] = useState(isDesigner(permissions))
  const [withOffice, setWithOffice] = useState(false)
  const { toast } = useToast()
  const [looking, setLooking] = useState(false)
  const [replaces, setReplaces] = useState(false)
  // A drawing the designer handed over goes before the order's own picture, which may be the one the customer refused.
  const [handedOver, setHandedOver] = useState(false)
  const [shown, setShown] = useState<DesignShown | null>(null)

  const reread = useCallback(() => {
    if (!reads || !requestId) return
    readRecordRequests(api, { type: 'PortalOrderRequest', id: requestId })
      .then((answer) => {
        setRequests(answer.requests)
        setHandedOver(answer.handedOver !== undefined)
        if (answer.toOffice !== undefined) setToOffice(answer.toOffice)
      })
      .catch(() => undefined)
  }, [api, reads, requestId])
  useEffect(() => {
    setRequests(null)
    setHandedOver(false)
    setShown(null)
    reread()
  }, [reread])

  const send = band?.send ?? null
  const own = useMemo<DesignShown | null>(() => (send ? { fileIds: [send.pictureFileId], language: send.language } : null), [send])
  const onSend = useCallback(
    (override?: OverrideInput, look: DesignShown | null = shown) => {
      if (!requestId || !look || busy || !maySend) return
      setBusy(true)
      setProblem(null)
      setLinkOnce(null)
      setWithOffice(false)
      // The confirmation's recipient (a party read refused or failed: none — the portal task, and the link once).
      const recipient = partyId ? getParty(api, partyId).then((party) => confirmationRecipient(party.contacts, null)).catch(() => null) : Promise.resolve(null)
      bringDesignWords()
        .then(() => recipient)
        .then((to) => askApproval(api, { ...designAskBodyOf({ orderId: requestId, recordType: 'PortalOrderRequest', number: words, pictureFileId: look.fileIds[0]!, others: look.fileIds.slice(1), language: look.language, today: romeToday(), question: designQuestion, recipient: to }), ...(override ? { override } : {}) }))
        .then((answer) => {
          setWarnings(null)
          setLooking(false)
          setLinkOnce(answer.url)
          setWithOffice(answer.request === null)
          toast(office(answer.request === null ? 'design.withOffice' : 'design.sent'), 'success')
          reread()
        })
        .catch((error: unknown) => {
          const found = overrideWarningsOf(error)
          if (!override && onlyReplaces(found)) return setReplaces(true) // the look says it, and its own act sends it in the old one's place
          if (found && !override) setLooking(false)
          if (found && !override) return setWarnings(found.map((warning) => (warning.code === 'REPLACES_WAITING' ? { ...warning, words: office('design.replaces') } : warning)))
          setProblem(flowProblemOf(error, 'design.failed').key)
        })
        .finally(() => setBusy(false))
    },
    [api, requestId, shown, busy, maySend, partyId, words, office, reread, toast],
  )

  /** Read at the press: what the designer handed over last is what is looked at. Not read: nothing is shown in its place. */
  const lookFirst = () => {
    if (busy || !requestId) return
    setProblem(null)
    setBusy(true)
    readRecordRequests(api, { type: 'PortalOrderRequest', id: requestId })
      .then(
        (answer) => {
          const next = answer.handedOver ?? own
          setRequests(answer.requests)
          setHandedOver(answer.handedOver !== undefined)
          if (!next) return setProblem('design.noPicture')
          setShown(next)
          setReplaces(designStateOf(answer.requests) === 'WAITS')
          setLooking(true)
        },
        (error: unknown) => setProblem(flowProblemOf(error, 'design.failed').key),
      )
      .finally(() => setBusy(false))
  }

  const approvals = reads && requests !== null ? designStateOf(requests) : null
  const latest = [...(requests ?? [])].filter((request) => request.kind === 'ARTWORK').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
  return {
    model: live
      ? {
          state: designWithHelpOf(approvals, band?.withDesigner ?? null),
          reads: reads && requests !== null,
          waitingId: latest && latest.status === 'OPEN' ? latest.id : null,
          send: maySend ? { held: busy ? office('design.busy') : send || (handedOver && !toOffice) ? null : office('design.noPicture'), onSend: () => (toOffice ? onSend(undefined, own) : lookFirst()), toOffice } : null,
          mayDecide: permissions.includes('production.brand.override'),
          designer: isDesigner(permissions),
          problem: problem ? office(problem) : null,
          linkOnce,
          withOffice,
        }
      : null,
    override: { warnings, busy, onSend: (override: OverrideInput) => onSend(override), onClose: () => setWarnings(null) },
    reread,
    look: { open: looking, fileId: shown?.fileIds[0] ?? null, others: shown?.fileIds.slice(1) ?? [], busy, replaces, onSend: () => onSend(replaces ? inItsPlace(office('design.replacedBy')) : undefined), onClose: () => setLooking(false) },
  }
}
