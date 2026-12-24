'use client'

/** The address Amazon must know as ours. Another address means one more visit to Amazon, so the window says it first. */
import { useState } from 'react'
import type { SourceView } from '@nexus/shared/messages'
import { Field, Modal } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'

export function SendingAddress({ source, onClose, onSave }: { source: SourceView; onClose: () => void; onSave: (address: string) => Promise<boolean> }) {
  const [text, setText] = useState(source.sendingAddress ?? '')
  const [busy, setBusy] = useState(false)
  const whole = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text.trim())
  const save = async () => {
    if (!whole || busy) return
    setBusy(true)
    if (await onSave(text.trim())) onClose()
    else setBusy(false)
  }
  return (
    <Modal open sheet onClose={onClose} size="sm" title="Our sending address" subtitle={`Amazon · ${source.place ?? source.label}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={busy ? 'Saving…' : whole ? null : 'Type a whole e-mail address first.'} onClick={() => void save()}>Save</Button></>}>
      <Field label="Answers to Amazon buyers leave from" hint="It must be an address of your own mail domain. Then add it at Amazon under Messaging Permissions, or Amazon refuses every answer.">
        <Input type="email" autoComplete="off" value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void save() }} />
      </Field>
    </Modal>
  )
}
