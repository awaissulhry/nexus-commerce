'use client'
/**
 * StepUpModal — the one question before a person RAISES something: a fresh 6-digit code from their authenticator app.
 * Raising never happens without it; lowering never asks for it (a brake is easy).
 *
 * Promoted from Settings › AI › Claude (MCP full control C9) when a third screen needed it (ads autonomy W1-4,
 * 2026-10-06): Claude's levels and limits there, the Approvals page's "Automate this kind…" and its code box for a
 * request that raises, and the Control Room's Strategy tab. One dialog, so a code is asked for the same way everywhere.
 *
 * The API checks the code once (lib/auth/step-up.ts) and the permission (settings.security.manage); this dialog only
 * collects it and shows the API's answer (`error`), with the code ready for the next try.
 *
 * The code is the DS `CodeInput` (2026-12-19, ds-controls PR-A): six boxes, the whole code pastes at once, and the sixth
 * digit submits — as the portal sign-in and the approval link ask for a code. Enter submits too; Escape cancels. A code
 * is sent once: Enter right after the sixth digit does not send it again. While the API checks it the boxes and both
 * buttons are HELD (never `disabled`, Button's rule): they keep the focus and say why; the boxes say "Checking…".
 * Confirm is held with the code's hint until six digits are in.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { CodeInput } from '../components/CodeInput/CodeInput'
import { Modal } from '../components/Modal'
import { Button } from '../primitives/Button'
import { mergeLabels } from '../lib/labels'
import { STEP_UP_MODAL_LABELS, type StepUpModalLabels } from './StepUpModalLabels'

export interface StepUpModalProps {
  open: boolean
  title: string
  /** What the code allows, in one sentence. */
  sentence: string
  busy: boolean
  error: string | null
  onSubmit: (code: string) => void
  onClose: () => void
  /** The confirm button's words ("Confirm" when absent): say what happens — "Approve", "Save 3 changes". */
  confirmLabel?: string
  /** Passed to the Modal: a light-pinned surface passes its portal class (the fleet's `fleet-portal`). */
  className?: string
  /** Its words in the person's language (B-W2b-04): buttons, the code field, the close button. Default English;
   *  `confirmLabel` wins. */
  labels?: Partial<StepUpModalLabels>
}

const SIX_DIGITS = /^\d{6}$/

export function StepUpModal({ open, title, sentence, busy, error, onSubmit, onClose, confirmLabel, className, labels }: StepUpModalProps) {
  const words = mergeLabels(STEP_UP_MODAL_LABELS, labels)
  const [code, setCode] = useState('')
  const id = useId()
  // The code last sent and not answered yet: the sixth digit sends it, and an Enter straight after must not send it twice.
  const sent = useRef<string | null>(null)
  useEffect(() => {
    if (open) setCode('')
    sent.current = null
  }, [open])
  // An answer came back (or nothing is being checked): the same code may be sent again (a network failure is worth a retry).
  useEffect(() => {
    if (!busy) sent.current = null
  }, [busy, error])
  // A refused code comes back with the field ready for the next one: the focus may be on Confirm, so it is given back to the
  // code, and the wrong code selected (the next digit typed replaces it).
  useEffect(() => {
    if (open && !busy && error) {
      const field = typeof document === 'undefined' ? null : document.getElementById(id)
      if (field instanceof HTMLInputElement) {
        field.focus()
        field.select()
      }
    }
  }, [open, busy, error, id])
  const ready = !busy && SIX_DIGITS.test(code)
  const submit = (value: string) => {
    if (busy || !SIX_DIGITS.test(value) || sent.current === value) return
    sent.current = value
    onSubmit(value)
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      className={className}
      labels={{ close: words.close }}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} heldReason={busy ? words.checking : null}>{words.cancel}</Button>
          <Button variant="primary" heldReason={busy ? words.checking : ready ? null : words.codeHint} onClick={() => submit(code)}>
            {confirmLabel === undefined ? words.confirm : confirmLabel}
          </Button>
        </>
      }
    >
      <form
        className="nds-stepup"
        onSubmit={(event) => {
          event.preventDefault()
          submit(code)
        }}
      >
        <p className="nds-stepup-note">{sentence}</p>
        <CodeInput
          id={id}
          value={code}
          onChange={setCode}
          onComplete={submit}
          label={words.code}
          hint={words.codeHint}
          error={error}
          busy={busy}
          autoFocus
          labels={{ checking: words.checking }}
        />
      </form>
    </Modal>
  )
}
