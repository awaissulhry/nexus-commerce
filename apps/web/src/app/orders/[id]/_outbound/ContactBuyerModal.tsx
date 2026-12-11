'use client'

/**
 * Outbound v2 (U18) — "Contact buyer…" on the order page (board O35OrderDetail `mContact`): writes a DRAFT, never sends.
 * Save draft → POST /api/orders/:id/buyer-messages/draft { template?, message? }, keyed per opening of the window
 * (sendCommand): an unknown answer keeps the key, so pressing again cannot save a second draft. The API's refusal (an
 * Amazon order needs a kind of message, an opted-out buyer, no e-mail on file, words Amazon or eBay refuse) shows here
 * in its own sentence. A person sends the draft from Messages. Shipments › Exceptions opens this same modal (R8).
 */
import { useRef, useState } from 'react'
import { Banner, Field, Modal, useNarrow } from '@/design-system/components'
import { Button, Select, Textarea } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import { BUYER_TEMPLATES, contactHeld, contactView, type ContactOrder } from './orderDetailOutbound'
import styles from './orderDetail.module.css'

export interface ContactBuyerModalProps {
  order: ContactOrder
  onClose: () => void
  onSaved: (flash: { tone: 'success' | 'warning'; title: string; desc: string }) => void
  /** The message the box starts with (Shipments › Exceptions: the exception's draft); none = an empty box. */
  draft?: string
  /** The Message field's hint in place of the order's own (Exceptions: the draft is English, it says so). */
  hint?: string
}

export function ContactBuyerModal({ order, onClose, onSaved, draft, hint }: ContactBuyerModalProps) {
  const v = contactView(order)
  const touch = useNarrow() // R9: 44 px select on a phone
  const [template, setTemplate] = useState('')
  const [text, setText] = useState(draft ?? '')
  const [saving, setSaving] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  // One draft intent per (kind, words), like noteIntent: the same draft pressed again reuses its key (an unknown answer
  // cannot make a second draft); a changed kind or text is a new draft with a new key.
  const intent = useRef<{ template: string; text: string; name: string } | null>(null)
  const held = contactHeld({ amazon: v.templateRequired, template, text, saving })

  const save = async () => {
    if (held) return
    setSaving(true)
    setRefusal(null)
    const words = text.trim()
    if (!intent.current || intent.current.template !== template || intent.current.text !== words) {
      intent.current = { template, text: words, name: `buyer-message-draft:${order.id}:${crypto.randomUUID()}` }
    }
    const slot = commandKeyFor(intent.current.name)
    try {
      const { response, body } = await sendCommand<{ error?: string }>(slot, `${getBackendUrl()}/api/orders/${encodeURIComponent(order.id)}/buyer-messages/draft`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(template ? { template } : {}), ...(text.trim() ? { message: text } : {}) }),
      })
      if (slot.pending !== null) throw new Error('unknown')
      if (!response.ok) { setRefusal(body?.error ?? `The server said ${response.status}. No draft was saved.`); return }
      onSaved({ tone: 'success', title: 'Draft saved', desc: 'It waits in Messages. Nothing is sent until a person presses Send there.' })
    } catch {
      setRefusal('Nexus is not sure the draft was saved: the server did not answer. Press Save draft again: it cannot make a second draft.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open onClose={onClose} size="md" title={v.title} subtitle={v.sub}
      footer={<>
        <Button data-autofocus onClick={onClose}>Cancel</Button>
        <Button variant="primary" heldReason={held} onClick={() => void save()}>Save draft</Button>
      </>}>
      {refusal && <Banner tone="danger" title="No draft saved yet">{refusal}</Banner>}
      <div className={styles.form}>
        <Field label="Kind of message" hint={v.templateRequired ? 'Amazon allows only its own kinds of message; your words are added below it.' : 'Optional: a ready-made opening in the buyer’s language.'}>
          <Select touch={touch} value={template} onChange={(e) => setTemplate(e.target.value)}>
            <option value="">{v.templateRequired ? 'Pick one…' : 'Only my own words'}</option>
            {BUYER_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </Select>
        </Field>
        <Field label="Message" hint={hint ?? v.hint}>
          <Textarea rows={7} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
      </div>
    </Modal>
  )
}
