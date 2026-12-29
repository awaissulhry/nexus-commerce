'use client'

/**
 * Amazon: the address it must know as ours. Another address means one more visit to Amazon, so the window says it first.
 * WhatsApp: our own number. One Meta app may serve two businesses; only what comes for this number is shown here.
 */
import { useState } from 'react'
import type { SourceView } from '@nexus/shared/messages'
import { Field, Modal } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'

const MAIL = {
  title: 'Our sending address', label: 'Answers to Amazon buyers leave from', hint: 'It must be an address of your own mail domain. Then add it at Amazon under Messaging Permissions, or Amazon refuses every answer.',
  type: 'email', whole: (text: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text), ask: 'Type a whole e-mail address first.',
}
const NUMBER = {
  title: 'Our WhatsApp number', label: 'Buyers write to', hint: 'With the number of the country first, like +39 06 1234567. Only messages to this number come in here.',
  type: 'tel', whole: (text: string) => /^(?:\+|00)/.test(text) && text.replace(/\D/g, '').length >= 8, ask: 'Type the whole number first, with + and the country.',
}

export function SendingAddress({ source, onClose, onSave }: { source: SourceView; onClose: () => void; onSave: (address: string) => Promise<boolean> }) {
  const words = source.kind === 'WHATSAPP_API' ? NUMBER : MAIL
  const [text, setText] = useState(source.sendingAddress ?? '')
  const [busy, setBusy] = useState(false)
  const whole = words.whole(text.trim())
  const save = async () => {
    if (!whole || busy) return
    setBusy(true)
    if (await onSave(text.trim())) onClose()
    else setBusy(false)
  }
  return (
    <Modal open sheet onClose={onClose} size="sm" title={words.title} subtitle={source.kind === 'WHATSAPP_API' ? source.label : `Amazon · ${source.place ?? source.label}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={busy ? 'Saving…' : whole ? null : words.ask} onClick={() => void save()}>Save</Button></>}>
      <Field label={words.label} hint={words.hint}>
        <Input type={words.type} autoComplete="off" value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void save() }} />
      </Field>
    </Modal>
  )
}
