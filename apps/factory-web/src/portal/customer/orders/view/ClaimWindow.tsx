'use client'

import { AlertTriangle, Check, Undo2 } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Input, Select } from '@nexus/ui/primitives'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { usePageWords } from '../page-words'
import './order-tabs.css'
import { Loading, ReadFailed } from './parts'

/**
 * owr-s2-6 (P7, coverage 2026-11-30; prototype ship.js `claimModal`) — "Report a complaint or a return": the order's window, opened from
 * Shipments › Complaints & returns (it was a link to the Returns page). A complaint (something is wrong with a piece or a parcel) or a
 * return (a piece goes back to the factory), "What is wrong? Say which piece.", Cancel · Tell the factory. The SAME commands as the
 * Returns page (POST /portal/complaints, POST /portal/returns). Kept beside the design (the server's rules, data integrity): a complaint
 * names one piece the customer received and a return its reason from the factory's list — the piece is asked only when the order has
 * more than one, the reason only for a return. Draws its model; fetches nothing.
 */

export type ClaimKind = 'COMPLAINT' | 'RETURN'

export interface ClaimWindowModel {
  readonly open: boolean
  /** "Your order 12 · <subject>" — the customer's own number, never an office series. */
  readonly title: string
  readonly kind: ClaimKind
  /** The pieces of this order the customer received (a return: those still returnable), in the customer's words. */
  readonly pieces: { readonly state: 'loading' | 'error' | 'ready'; readonly rows: readonly { readonly key: string; readonly words: string }[] }
  readonly pieceKey: string
  /** The factory's reasons for a return (its own list, in the reader's language). */
  readonly reasons: readonly { readonly code: string; readonly words: string }[]
  readonly reasonCode: string
  readonly text: string
  /** Why "Tell the factory" waits (words), or null. */
  readonly held: string | null
  readonly busy: boolean
  /** A refusal in our words, or null. */
  readonly failed: string | null
}

export interface ClaimWindowActions {
  readonly onKind?: (kind: ClaimKind) => void
  readonly onPiece?: (key: string) => void
  readonly onReason?: (code: string) => void
  readonly onText?: (text: string) => void
  readonly onSend?: () => void
  readonly onRetry?: () => void
  readonly onClose: () => void
}

/** The words a customer types: at most 300 characters (the design's field). */
export const CLAIM_TEXT_MAX = 300

export function ClaimWindow({ model, actions }: { model: ClaimWindowModel; actions: ClaimWindowActions }) {
  const t = usePageWords()
  return (
    <WindowShell
      open={model.open}
      onClose={actions.onClose}
      title={t('claim.title')}
      subtitle={model.title}
      icon={AlertTriangle}
      tone="red"
      size="md"
      width={520} // owr-s2-28 (look C-P7): P/ship.js claimModal `.modal.paymodal` = 520 px
      act={{ words: t('claim.send'), icon: <Check size={14} aria-hidden />, onAct: () => actions.onSend?.(), held: model.held, busy: model.busy }}
      closeHeld={model.busy ? t('held.busy') : null}
    >
      <ClaimWindowBody model={model} actions={actions} />
    </WindowShell>
  )
}

/** The window's body (exported for the tests: a server render draws no dialog). */
export function ClaimWindowBody({ model, actions }: { model: ClaimWindowModel; actions: ClaimWindowActions }) {
  const t = usePageWords()
  // owr-s2-17 (look C-P7; P/ship.js claimModal `.choice` + v2.css:856-858): the icon tile on the LEFT (filled when picked), the title and
  // its small line, the radio on the RIGHT — the design's choice card (the DS RadioCard puts its radio first).
  const choice = (kind: ClaimKind, icon: typeof AlertTriangle) => {
    const Icon = icon
    const on = model.kind === kind
    return (
      <label className={`fw-pord-choice${on ? ' is-on' : ''}`} data-kind={kind}>
        <span className="fw-pord-choice-i" aria-hidden="true">
          <Icon size={17} />
        </span>
        <span className="fw-pord-choice-t">
          <b>{t(`claim.kind.${kind}.title`)}</b>
          <span>{t(`claim.kind.${kind}.hint`)}</span>
        </span>
        <input type="radio" className="fw-pord-choice-r" name="claim-kind" value={kind} checked={on} onChange={() => actions.onKind?.(kind)} />
      </label>
    )
  }
  return (
    <div className="fw-pord-stack">
      <div className="fw-pord-choices" role="radiogroup" aria-label={t('claim.what')}>
        {choice('COMPLAINT', AlertTriangle)}
        {choice('RETURN', Undo2)}
      </div>
      {model.pieces.state === 'loading' ? <Loading rows={1} height={40} /> : null}
      {model.pieces.state === 'error' ? <ReadFailed title={t('claim.piecesFailed')} onRetry={actions.onRetry} /> : null}
      {model.pieces.state === 'ready' && model.pieces.rows.length > 1 ? (
        <Field label={t('claim.piece')}>
          <Select value={model.pieceKey} onChange={(event) => actions.onPiece?.(event.target.value)}>
            <option value="">{t('claim.piecePick')}</option>
            {model.pieces.rows.map((row) => (
              <option key={row.key} value={row.key}>
                {row.words}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {model.kind === 'RETURN' && model.reasons.length > 0 ? (
        <Field label={t('claim.reason')}>
          <Select value={model.reasonCode} onChange={(event) => actions.onReason?.(event.target.value)}>
            <option value="">{t('claim.reasonPick')}</option>
            {model.reasons.map((reason) => (
              <option key={reason.code} value={reason.code}>
                {reason.words}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      <Field label={t('claim.text')}>
        <Input value={model.text} maxLength={CLAIM_TEXT_MAX} placeholder={t('claim.textPh')} aria-label={t('claim.textAria')} onChange={(event) => actions.onText?.(event.target.value)} />
      </Field>
      {model.failed ? <Banner tone="danger" title={model.failed} /> : null}
    </div>
  )
}
