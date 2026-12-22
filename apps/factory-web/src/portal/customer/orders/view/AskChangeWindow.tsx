'use client'

import NextLink from 'next/link'
import type { ReactNode } from 'react'
import { ArrowLeftRight, ChevronRight, Columns3, MessageSquare, X } from 'lucide-react'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { usePageWords } from '../page-words'
import './order-tabs.css'
import '../../../../lib/order-claim/claim-window.css' // owr-s2-33: the choice cards live with the ONE claim window

/**
 * owr-s2-17 (look S2-6, walk 40; prototype app.js `askchg` window: `micon t-blue` swap, "Ask for a change", "Your order 14 · <subject>")
 * — the band's ONE "Ask for a change…" opens this window as the design draws it: one sentence ("The factory confirmed this order. So a
 * change is an ask: the factory says yes or no. Nothing changes before that.") and three doors, each a choice card with its icon tile,
 * its words and a chevron — Change a line (THIS order's Lines tab: type the new value) · Ask a question (the chat of this order) · Ask to cancel the
 * order (the cancel ask). No steps, no foot, no "Make it urgent", no "Report a problem" (the design's band has none: a problem with a
 * parcel is Shipments' "Report a complaint or a return…"). A door that is not this person's says why on the card (a colleague who may
 * order asks). Draws its model; fetches nothing.
 */

export interface AskChangeWindowModel {
  readonly open: boolean
  /** "Your order 14 · <subject>" — the customer's own number, never an office series. */
  readonly subtitle: string
  /** This order's Lines tab, where a confirmed line's new value is typed (an ask). */
  readonly linesHref: string
  /** Why "Change a line" / "Ask to cancel the order" are not this person's (words), or null. */
  readonly askHeld: string | null
  /** Why "Ask to cancel the order" cannot be asked now (the order's own rule, in words), or null. */
  readonly cancelHeld: string | null
}

export interface AskChangeWindowActions {
  readonly onClose: () => void
  /** "Change a line": this order's Lines tab opens (a link; the window closes on the way). */
  readonly onLines?: () => void
  /** "Ask a question": the chat panel at this order. */
  readonly onChat?: () => void
  /** "Ask to cancel the order": the cancel ask (its own window with the fee and the lines). */
  readonly onCancel?: () => void
}

export function AskChangeWindow({ model, actions }: { model: AskChangeWindowModel; actions: AskChangeWindowActions }) {
  const t = usePageWords()
  return (
    <Modal open={model.open} onClose={actions.onClose} icon={ArrowLeftRight} tone="blue" title={t('askChange.title')} subtitle={model.subtitle} size="md" width={520 /* owr-s2-28 (look S2-6): P/app.js askchg `.modal.paymodal` */} sheet>
      <AskChangeBody model={model} actions={actions} />
    </Modal>
  )
}

/** The window's body (exported for the tests: a server render draws no dialog). */
export function AskChangeBody({ model, actions }: { model: AskChangeWindowModel; actions: AskChangeWindowActions }) {
  const t = usePageWords()
  const door = (key: 'line' | 'question' | 'cancel', icon: ReactNode, held: string | null, onPick: (() => void) | undefined, href?: string) => {
    const body = (
      <>
        <span className="fw-pord-choice-i" aria-hidden="true">
          {icon}
        </span>
        <span className="fw-pord-choice-t">
          <b>{t(`askChange.${key}.title`)}</b>
          <span>{held ?? t(`askChange.${key}.hint`)}</span>
        </span>
        <ChevronRight size={16} className="fw-pord-choice-go" aria-hidden />
      </>
    )
    if (href && !held) {
      return (
        <NextLink className="fw-pord-choice" href={href} data-choice={key} onClick={() => onPick?.()}>
          {body}
        </NextLink>
      )
    }
    return (
      <button type="button" className="fw-pord-choice" data-choice={key} aria-disabled={held ? 'true' : undefined} onClick={() => (held ? undefined : onPick?.())}>
        {body}
      </button>
    )
  }
  return (
    <div className="fw-pord-stack">
      <p className="fw-pord-choice-lead">{t('askChange.lead')}</p>
      <div className="fw-pord-choices">
        {/* owr-s2-36 (look round 6 M-40; P/app.js askchg `ic('kanban')`: a box with two lines down) — the columns icon. */}
        {door('line', <Columns3 size={17} />, model.askHeld, actions.onLines, model.linesHref)}
        {door('question', <MessageSquare size={17} />, null, actions.onChat)}
        {door('cancel', <X size={17} />, model.askHeld ?? model.cancelHeld, actions.onCancel)}
      </div>
    </div>
  )
}
