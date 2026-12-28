'use client'

/**
 * "Skip and snooze": which SKUs, why, and what it means — asked once, before anything is written. It says when Amazon had none
 * left of one of them. Words: `snoozeModel.ts`; the view does the write and keeps the window open when it fails.
 */
import { useState } from 'react'

import { Banner, Field, Listbox, Modal } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { useFootStays } from '@/app/_shared/foot-stays/footStays'

import type { SkipTarget } from './proposalRows'
import { COPY } from './proposalsModel'
import { OTHER_REASON, SNOOZE_REASONS, snoozeReason, snoozeWords } from './snoozeModel'
import s from './proposals.module.css'

export function SnoozeWindow({ targets, phone, busy, problem, returnFocusTo, onClose, onSnooze }: {
  targets: readonly SkipTarget[]
  phone: boolean
  busy: boolean
  /** What went wrong at the last press; what was chosen stays. */
  problem: string | null
  /** The card's first button: the menu that asked is drawn new after the skip. */
  returnFocusTo?: () => HTMLElement | null
  onClose: () => void
  onSnooze: (reason: string) => void
}) {
  const w = snoozeWords(targets)
  const [why, setWhy] = useState<string>(SNOOZE_REASONS[0])
  const [note, setNote] = useState('')
  const foot = useFootStays<HTMLParagraphElement>(problem)
  const reason = snoozeReason(why, note)
  const held = busy ? 'One moment…' : reason === null ? 'Say why in the note' : null
  return (
    <Modal
      open
      onClose={onClose}
      returnFocusTo={returnFocusTo}
      closeHeld={busy ? 'One moment…' : null}
      size="sm"
      sheet
      title={w.title}
      subtitle={w.where}
      footer={
        <>
          <p ref={foot} className={s.wrong} role="alert">{problem}</p>
          <Button touch={phone} onClick={onClose} heldReason={busy ? 'One moment…' : null}>Cancel</Button>
          <Button touch={phone} variant="primary" heldReason={held} onClick={() => { if (reason) onSnooze(reason) }}>{w.press}</Button>
        </>
      }
    >
      <div className={s.form}>
        {w.out && <Banner tone="warning" title={w.out.title}>{w.out.words}</Banner>}
        <Field label="Why"><Listbox value={why} onChange={(v) => setWhy(String(v))} options={SNOOZE_REASONS.map((r) => ({ value: r, label: r }))} ariaLabel="Why" searchable={false} width="100%" /></Field>
        <Field label={why === OTHER_REASON ? 'Note' : 'Note (if you want)'}>
          <Input value={note} onChange={(ev) => setNote(ev.target.value)} placeholder={COPY.otherAsk} maxLength={200} onKeyDown={(ev) => { if (ev.key === 'Enter' && reason && !held) onSnooze(reason) }} />
        </Field>
        <p className={s.muted}>{w.note}</p>
        <ul className={s.sleepers} aria-label="SKUs">
          {w.lines.map((l) => <li key={l.key}><span className={s.sleeperName}>{l.name}{l.name !== l.sku && <span className={s.subSm}> {l.sku}</span>}</span><span className={s.muted}>{l.units}</span></li>)}
        </ul>
      </div>
    </Modal>
  )
}
