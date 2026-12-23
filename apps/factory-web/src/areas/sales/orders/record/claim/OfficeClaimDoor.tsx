'use client'

import { useEffect, useRef, useState } from 'react'
import { newIdempotencyKey } from '../../../../../lib/api/client'
import { useLocale } from '../../../../../lib/i18n/provider'
import { useOfficeApi } from '../../../../../lib/session/context'
import { ClaimWindow, type ClaimKind, type ClaimWindowModel } from '../../../../../lib/order-claim/view/ClaimWindow'
import { useClaimWords } from '../../../../../lib/order-claim/words'
import { orderTitleWith } from '../../../../../lib/order-cells/order-title' // owr-s2-36 step 2: the ONE "<number> · <subject>" rule
import { logComplaint, OFFICE_CHANNELS, type OfficeChannel } from '../../../../quality/complaints/api'
import { createReturn, listReturnable, listReturnReasons } from '../../../returns/api'
import { returnableKey } from '../../../returns/model'
import type { Order } from '../../api'
import { claimHeldOf, claimMissingOf, claimPieceOf, claimPiecesOf, claimRefusalOf, claimStartOf, complaintBodyOf, pieceWordsOf, reasonWordsOf, returnBodyOf, type OfficeClaimCan, type OfficeClaimState } from './model'

/** What was saved: the complaint (Quality's) or the return (Returns'), with its number. */
export interface OfficeClaimDone {
  readonly kind: ClaimKind
  readonly id: string
  readonly number: string
}

/**
 * owr-s2-33 (W-14f; prototype ship.js:188-193) — the office order's "Log a complaint or a return…": the container of the ONE window
 * (lib/order-claim, the portal's part), mounted only while open (use-shipments-acts). It reads what may come back of this order (and the
 * factory's return reasons) for who may open a return, and saves through the EXISTING commands — POST /quality/complaints or POST
 * /sales/returns (./model.ts) — with ONE Idempotency-Key per body. Saved, the opener says where it went; Cancel closes it.
 */
export function OfficeClaimDoor({ order, subject, shipmentId, can, onDone, onClose }: { order: Pick<Order, 'id' | 'companyId' | 'partyId' | 'number'>; subject: string | null; shipmentId: string | null; can: OfficeClaimCan; onDone: (done: OfficeClaimDone) => void; onClose: () => void }) {
  const api = useOfficeApi()
  const locale = useLocale()
  const t = useClaimWords()
  const [state, setState] = useState<OfficeClaimState>(() => claimStartOf(can))
  const [attempt, setAttempt] = useState(0)
  const writeKey = useRef<{ readonly body: string; readonly key: string } | null>(null)
  const keyFor = (body: unknown): string => {
    const text = JSON.stringify(body)
    if (writeKey.current?.body !== text) writeKey.current = { body: text, key: newIdempotencyKey() }
    return writeKey.current.key
  }

  // What may come back of THIS order (of the row's shipment, when it came from one) — only for who may open a return.
  const mayReturn = can.returnsManage === true
  useEffect(() => {
    if (!mayReturn) return
    let live = true
    setState((now) => ({ ...now, returnable: { state: 'loading', lines: now.returnable.lines } }))
    listReturnable(api, { companyId: order.companyId, partyId: order.partyId, salesOrderId: order.id, ...(shipmentId ? { shipmentId } : {}) })
      .then((read) => live && setState((now) => ({ ...now, returnable: { state: 'ready', lines: read.lines } })))
      .catch(() => live && setState((now) => ({ ...now, returnable: { state: 'error', lines: now.returnable.lines } })))
    return () => {
      live = false
    }
  }, [api, mayReturn, order.companyId, order.partyId, order.id, shipmentId, attempt])
  // The factory's return reasons (signed in, no right), once.
  useEffect(() => {
    if (!mayReturn) return
    let live = true
    listReturnReasons(api)
      .then((reasons) => live && setState((now) => ({ ...now, reasons })))
      .catch(() => live && setState((now) => ({ ...now, reasons: [] })))
    return () => {
      live = false
    }
  }, [api, mayReturn])

  const set = (patch: Partial<OfficeClaimState>) => setState((now) => ({ ...now, ...patch, failed: null }))
  const send = () => {
    if (state.busy || claimHeldOf(state, can, order.id)) return
    const missing = claimMissingOf(state, order.id)
    if (missing) {
      setState({ ...state, failed: missing })
      return
    }
    let written: Promise<OfficeClaimDone>
    if (state.kind === 'COMPLAINT') {
      const body = complaintBodyOf(order, state, shipmentId)
      written = logComplaint(api, body, keyFor(body)).then((answer) => ({ kind: 'COMPLAINT' as const, id: answer.complaint.id, number: answer.complaint.number }))
    } else {
      const line = claimPieceOf(state, order.id)
      if (!line) return
      const body = returnBodyOf(order, line, state)
      written = createReturn(api, body, keyFor(body)).then((answer) => ({ kind: 'RETURN' as const, id: answer.return.id, number: answer.return.number }))
    }
    setState({ ...state, busy: true, failed: null })
    written
      .then((done) => {
        writeKey.current = null
        onDone(done)
      })
      .catch((error: unknown) => setState((now) => ({ ...now, busy: false, failed: claimRefusalOf(error) })))
  }

  const rows = claimPiecesOf(state.returnable.lines, order.id)
  const piece = claimPieceOf(state, order.id)
  const held = claimHeldOf(state, can, order.id)
  const model: ClaimWindowModel = {
    open: true,
    // owr-s2-36 step 2 (look round 6 "No-subject"; P/ship.js:191 + rec.js:80): "SEED-SO-0002 · <subject>", no subject "· New order".
    title: orderTitleWith(order.number, subject),
    kind: state.kind,
    // A complaint names its piece in the line ("Say which piece."): no pick. A return: this order's pieces still to come back.
    pieces:
      state.kind === 'RETURN' && mayReturn && state.returnable.state !== 'idle'
        ? { state: state.returnable.state === 'error' ? 'error' : state.returnable.state === 'ready' ? 'ready' : 'loading', rows: rows.map((line) => ({ key: returnableKey(line), words: pieceWordsOf(line, (size) => t('size', { size })) })) }
        : { state: 'ready', rows: [] },
    pieceKey: piece ? returnableKey(piece) : state.pieceKey,
    reasons: (state.reasons ?? []).map((reason) => ({ code: reason.code, words: reasonWordsOf(reason, locale) })),
    reasonCode: state.reasonCode,
    channel: state.kind === 'COMPLAINT' ? { codes: OFFICE_CHANNELS, value: state.channel } : null,
    text: state.text,
    here: state.kind === 'RETURN' && mayReturn ? state.here : null,
    held: held ? t(held) : null,
    busy: state.busy,
    failed: state.failed ? t(state.failed) : null,
  }
  return (
    <ClaimWindow
      model={model}
      actions={{
        onKind: (kind) => set({ kind }),
        onChannel: (code) => set({ channel: code as OfficeChannel | '' }),
        onPiece: (key) => set({ pieceKey: key }),
        onReason: (code) => set({ reasonCode: code }),
        onText: (text) => set({ text }),
        onHere: (here) => set({ here }),
        onSend: send,
        onRetry: () => setAttempt((count) => count + 1),
        onClose: () => {
          if (!state.busy) onClose()
        },
      }}
    />
  )
}
