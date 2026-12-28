'use client'

/**
 * Outbound v2 — the one confirm for a bulk step (P1 §1b): "Cancel 3 shipments?" over a DS Modal, Cancel then the
 * confirm button "Cancel 3 shipments" (+ " · €x"). `typed="DELETE"` adds the DS ConfirmPhraseField and holds the
 * button, with its reason, until the phrase is typed exactly; `busy` holds it while the request runs. Words in
 * `countConfirmWords.ts`. The body: `subtitle`, a list of `lines` (one per row), `asides` and/or any `body`. On a phone
 * (DS useNarrow) both footer buttons take the DS touch size, 44 px (R9).
 *
 * `waits`: some of the orders wait for a person first (`_lib/askFirst.ts`). The same one question names each of them with its reason; its main
 * button is then "Leave them out" (`onLeaveOut`), and "Take them along" beside it is `onConfirm`: all of them. X and Esc do nothing at all, as in
 * the same question of Orders and Messages. On a phone every question is a sheet at the bottom, where the thumb is.
 */
import { useId, useState, type ReactNode } from 'react'
import { ConfirmPhraseField, Modal, useNarrow } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import type { CountNoun, Money } from './moneyButtonWords'
import type { AskRow } from '../_lib/askFirst'
import { WaitList } from '../../../orders/_parts/WaitWindow'
import s from './askLine.module.css'
import { CONFIRM_WORDS, countConfirmHeld, countConfirmLabel, countConfirmTitle, type TypedPhrase } from './countConfirmWords'

export interface CountConfirmProps {
  open: boolean
  /** "cancel", "Retry", "Buy". */
  verb: string
  count: number
  noun: CountNoun
  /** What it costs; shown on the confirm button. */
  amount?: Money | null
  /** The title and button words, when the "<Verb> <n> <noun>" form does not fit ("Send tracking for 3 shipments?"). */
  title?: string
  confirmLabel?: string
  /** The keep button's words when "Cancel" would read as the step itself ("Keep the batch" next to "Cancel batch"). */
  cancelLabel?: string
  subtitle?: ReactNode
  /** One line per row the step touches. */
  lines?: readonly ReactNode[]
  /** Notes under the list ("Etsy keeps the first tracking number …"). */
  asides?: readonly string[]
  body?: ReactNode
  /** Orders in it that a person must look at first; none = the question as always. */
  waits?: { rows: readonly AskRow[]; onLeaveOut: () => void }
  /** `danger` = the red confirm button. A typed confirm is always danger. */
  tone?: 'default' | 'danger'
  typed?: TypedPhrase
  busy?: boolean
  /** The held reason while busy ("Sending…"). */
  busyWords?: string
  onConfirm: () => void
  onCancel: () => void
}

export function CountConfirm(props: CountConfirmProps) {
  const { open, verb, count, noun, amount, subtitle, lines, asides, body, tone = 'default', typed, busy, busyWords, onConfirm, onCancel } = props
  const id = useId()
  const [text, setText] = useState('')
  const [wasOpen, setWasOpen] = useState(open)
  if (wasOpen !== open) {
    // Every opening starts with an empty field: a phrase typed for the last question never arms the next.
    setWasOpen(open)
    setText('')
  }
  const touch = useNarrow()
  const held = countConfirmHeld({ busy, busyWords, typed, typedText: text })
  const danger = tone === 'danger' || !!typed
  const waits = props.waits?.rows.length ? props.waits : null
  const them = waits?.rows.length === 1 ? 'it' : 'them'
  const footer = waits ? (
    <>
      <Button touch={touch} heldReason={held} onClick={() => { if (!held) onConfirm() }}>Take {them} along</Button>
      <Button touch={touch} variant="primary" data-autofocus heldReason={held} onClick={() => { if (!held) waits.onLeaveOut() }}>Leave {them} out</Button>
    </>
  ) : (
    <>
      <Button touch={touch} data-autofocus={typed ? undefined : true} onClick={onCancel}>{props.cancelLabel ?? CONFIRM_WORDS.cancel}</Button>
      <Button touch={touch} variant={danger ? 'danger' : 'primary'} heldReason={held} onClick={() => { if (!held) onConfirm() }}>
        {props.confirmLabel ?? countConfirmLabel(verb, count, noun, amount)}
      </Button>
    </>
  )
  return (
    <Modal open={open} onClose={onCancel} title={props.title ?? countConfirmTitle(verb, count, noun)} subtitle={subtitle} size="md" sheet
      footer={footer} closeHeld={busy ? (busyWords || CONFIRM_WORDS.busy) : null}>
      {lines?.length ? <ul className="nds-grid-confirm-list">{lines.map((line, i) => <li key={i}>{line}</li>)}</ul> : null}
      {asides?.map((aside) => <div key={aside} className="nds-grid-confirm-aside spaced">{aside}</div>)}
      {body}
      {waits && (
        <div className={s.waiting}>
          <div className="nds-confirm-h">{waits.rows.length === 1 ? 'One order waits' : `${waits.rows.length} orders wait`} for you first</div>
          <WaitList lines={waits.rows.map((row) => ({ id: row.id, number: row.ref, why: row.why }))} />
        </div>
      )}
      {typed && (
        <div className="nds-confirm-block">
          <ConfirmPhraseField id={`${id}-phrase`} phrase={typed} value={text} onChange={setText} autoFocus disabled={busy} />
        </div>
      )}
    </Modal>
  )
}
