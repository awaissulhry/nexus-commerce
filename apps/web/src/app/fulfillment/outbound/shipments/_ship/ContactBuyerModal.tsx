'use client'

/**
 * Outbound › Shipments — "Message to <buyer>" (board O20Exceptions, Contact buyer…): a draft a person reads and sends;
 * Nexus never sends it by itself. The info banner says sending from this screen is coming later (ask Claude, a person
 * approves), "Goes through" names the channel's route, the message starts as the board's delay note and can be edited.
 * Close, and Send held: Coming later (the web has no send route yet). Nothing is written from here.
 */
import { useEffect, useId, useState } from 'react'
import { Info, Send } from 'lucide-react'
import { Banner, Field, Modal } from '@/design-system/components'
import { Button, Input, Textarea } from '@/design-system/primitives'
import { CONTACT_WORDS, contactDraft, contactRoute, contactTitle } from './exceptionsModel'
import type { ShipRow } from './shipmentsModel'
import s from './shipments.module.css'

export function ContactBuyerModal({ row, onClose }: { row: ShipRow | null; onClose: () => void }) {
  const id = useId()
  const [text, setText] = useState('')
  useEffect(() => { setText(row ? contactDraft(row) : '') }, [row])
  const footer = (
    <>
      <Button onClick={onClose}>Close</Button>
      <Button variant="primary" heldReason={CONTACT_WORDS.sendHeld}><Send size={14} aria-hidden /> Send</Button>
    </>
  )
  return (
    <Modal open={!!row} onClose={onClose} size="md" title={row ? contactTitle(row) : ''} subtitle={CONTACT_WORDS.subtitle} footer={footer}>
      {row && (
        <div className={s.modalStack}>
          <Banner tone="info" icon={<Info size={18} aria-hidden />} title={CONTACT_WORDS.laterTitle}>{CONTACT_WORDS.laterDesc}</Banner>
          <Field label={CONTACT_WORDS.route} htmlFor={`${id}-to`}>
            <Input id={`${id}-to`} value={contactRoute(row)} disabled readOnly />
          </Field>
          <Field label={CONTACT_WORDS.message} htmlFor={`${id}-msg`} hint={CONTACT_WORDS.messageHint}>
            <Textarea id={`${id}-msg`} rows={5} honourRows value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
        </div>
      )}
    </Modal>
  )
}
