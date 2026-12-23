'use client'

import type { ReactNode } from 'react'
import { AlertTriangle, Check, RotateCcw } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, CheckboxCard, Input, Select, Skeleton } from '@nexus/ui/primitives'
import { WindowShell } from '../../window-shell/view/WindowShell'
import { useClaimWords, useComplaintWords } from '../words'
import { ChoiceCard } from './ChoiceCard'
import '../claim-window.css'

/**
 * owr-s2-6 (P7) → owr-s2-33 (W-14f; prototype ship.js:188-193 `claimModal`) — THE "complaint or return" window of an order, ONE part for
 * both doors (it moved here from the portal's order page; the portal and the office import it, never a copy). The design's window at
 * 520: two choice cards (A complaint | A return), one line "What is wrong? Say which piece.", Cancel · the act. Its words follow the
 * reader (./words.ts): the office reads "Log a complaint or a return", "The customer says something is wrong." and Save; the portal
 * "Report a complaint or a return", "Something is wrong with a piece or a parcel." and "Tell the factory" — the only words the design
 * changes. Kept beside the design (the commands' rules, each door's own): a piece is asked only when the order has more than one, a
 * return's reason from the factory's list, and — the office's complaint — how it came in (`channel`, POST /quality/complaints; no
 * default). Draws its model; fetches nothing: each door's container reads the pieces and writes through its EXISTING commands.
 */

export type ClaimKind = 'COMPLAINT' | 'RETURN'

export interface ClaimWindowModel {
  readonly open: boolean
  /** "<number> · <subject>": the door's own name of the order (the portal "Your order 12", never an office series; the office its number). */
  readonly title: string
  readonly kind: ClaimKind
  /** The pieces this kind may name, in the reader's words (the portal: received / still returnable; the office: still returnable). */
  readonly pieces: { readonly state: 'loading' | 'error' | 'ready'; readonly rows: readonly { readonly key: string; readonly words: string }[] }
  readonly pieceKey: string
  /** The factory's reasons for a return (its own list, in the reader's language). */
  readonly reasons: readonly { readonly code: string; readonly words: string }[]
  readonly reasonCode: string
  /**
   * owr-s2-33 (W-14f): the office's complaint — how it came in, one of the channels the office logs by hand (OFFICE_CHANNELS: PHONE,
   * EMAIL, RETURN, VISIT), '' until picked (no default). Absent or null: not asked (the portal; a return).
   */
  readonly channel?: { readonly codes: readonly string[]; readonly value: string } | null
  readonly text: string
  /** The office's return: the parcel lies here already. Absent or null: not asked (the portal; a complaint). */
  readonly here?: boolean | null
  /** Photos of it, as the page draws them (the portal; absent: none here). */
  readonly photos?: ReactNode
  /** Why the act waits (words), or null. */
  readonly held: string | null
  readonly busy: boolean
  /** A refusal in our words, or what is still to fill (said on the press), or null. */
  readonly failed: string | null
}

export interface ClaimWindowActions {
  readonly onKind?: (kind: ClaimKind) => void
  readonly onPiece?: (key: string) => void
  readonly onReason?: (code: string) => void
  /** owr-s2-33: the office's complaint channel picked. */
  readonly onChannel?: (code: string) => void
  readonly onText?: (text: string) => void
  readonly onHere?: (here: boolean) => void
  readonly onSend?: () => void
  readonly onRetry?: () => void
  readonly onClose: () => void
}

/** The words a person types: at most 300 characters (the design's field). */
export const CLAIM_TEXT_MAX = 300

export function ClaimWindow({ model, actions }: { model: ClaimWindowModel; actions: ClaimWindowActions }) {
  const t = useClaimWords()
  return (
    <WindowShell
      open={model.open}
      onClose={actions.onClose}
      title={t('title')}
      subtitle={model.title}
      icon={AlertTriangle}
      tone="red"
      size="md"
      width={520} // owr-s2-28 (look C-P7) / owr-s2-33 (W-14f): P/ship.js claimModal `.modal.paymodal` = 520 px, both doors
      act={{ words: t('send'), icon: <Check size={14} aria-hidden />, onAct: () => actions.onSend?.(), held: model.held, busy: model.busy }}
      closeHeld={model.busy ? t('busy') : null}
    >
      <ClaimWindowBody model={model} actions={actions} />
    </WindowShell>
  )
}

/** The window's body (exported for the tests: a server render draws no dialog). */
export function ClaimWindowBody({ model, actions }: { model: ClaimWindowModel; actions: ClaimWindowActions }) {
  const t = useClaimWords()
  // owr-s2-17 (look C-P7; P/ship.js claimModal `.choice` + v2.css:856-858): the icon tile on the LEFT (filled when picked), the title and
  // its small line, the radio on the RIGHT — the design's choice card. ds-controls 2026-12-19 (PR-C): on the DS RadioCard (./ChoiceCard),
  // its radio the DS's own (was a hand-drawn one).
  const choice = (kind: ClaimKind, icon: typeof AlertTriangle) => (
    <ChoiceCard name="claim-kind" value={kind} on={model.kind === kind} icon={icon} title={t(`kind.${kind}`)} line={t(`hint.${kind}`)} onPick={() => actions.onKind?.(kind)} />
  )
  return (
    <div className="fw-claim">
      <div className="fw-pord-choices" role="radiogroup" aria-label={t('what')}>
        {choice('COMPLAINT', AlertTriangle)}
        {/* owr-s2-36 step 3 (look round 6 W-14f): the design's `undo` sprite — the round arrow (RotateCcw), not the bent one. */}
        {choice('RETURN', RotateCcw)}
      </div>
      {model.channel ? <ChannelField channel={model.channel} onChannel={actions.onChannel} /> : null}
      {model.pieces.state === 'loading' ? (
        <div className="fw-claim-reading" role="status" aria-busy="true" aria-label={t('reading')}>
          <Skeleton height={40} />
        </div>
      ) : null}
      {model.pieces.state === 'error' ? (
        <Banner
          tone="danger"
          title={t('piecesFailed')}
          action={
            actions.onRetry ? (
              <Button size="sm" onClick={actions.onRetry}>
                {t('retry')}
              </Button>
            ) : undefined
          }
        />
      ) : null}
      {model.pieces.state === 'ready' && model.pieces.rows.length > 1 ? (
        <Field label={t('piece')}>
          <Select value={model.pieceKey} onChange={(event) => actions.onPiece?.(event.target.value)}>
            <option value="">{t('piecePick')}</option>
            {model.pieces.rows.map((row) => (
              <option key={row.key} value={row.key}>
                {row.words}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {model.kind === 'RETURN' && model.reasons.length > 0 ? (
        <Field label={t('reason')}>
          <Select value={model.reasonCode} onChange={(event) => actions.onReason?.(event.target.value)}>
            <option value="">{t('reasonPick')}</option>
            {model.reasons.map((reason) => (
              <option key={reason.code} value={reason.code}>
                {reason.words}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      <Field label={t('text')}>
        {/* owr-s2-36 step 3 (W-14f; the prototype focuses the field on open): the DS window's `[data-autofocus]` takes the first focus. */}
        <Input value={model.text} maxLength={CLAIM_TEXT_MAX} placeholder={t('textPh')} aria-label={t('textAria')} onChange={(event) => actions.onText?.(event.target.value)} data-autofocus="true" />
      </Field>
      {typeof model.here === 'boolean' ? (
        <>
          <CheckboxCard title={t('here')} description={t('hereYes')} checked={model.here} selected={model.here} onChange={(event) => actions.onHere?.(event.target.checked)} />
          {model.here ? null : <p className="fw-claim-note">{t('hereNo')}</p>}
        </>
      ) : null}
      {model.photos ?? null}
      {model.failed ? <Banner tone="danger" title={model.failed} /> : null}
    </div>
  )
}

/** owr-s2-33 (W-14f): the office's complaint — "How it came in", Quality's own words for the four office channels; nothing picked first. */
function ChannelField({ channel, onChannel }: { channel: NonNullable<ClaimWindowModel['channel']>; onChannel: ClaimWindowActions['onChannel'] }) {
  const t = useClaimWords()
  const q = useComplaintWords()
  return (
    <Field label={q('log.channel')}>
      <Select value={channel.value} onChange={(event) => onChannel?.(event.target.value)}>
        <option value="">{t('channelPick')}</option>
        {channel.codes.map((code) => (
          <option key={code} value={code}>
            {q(`channel.${code}`)}
          </option>
        ))}
      </Select>
    </Field>
  )
}
