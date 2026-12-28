'use client'

/**
 * Outbound › Tracking to channels › "Send another carrier name" (a failed or stopped upload). The channel refused the name, the number is
 * right: a person chooses a name from the list that this channel knows, and the upload goes back in the queue. The parcel keeps its number.
 */
import { useEffect, useId, useState } from 'react'
import { Banner, Field, Modal } from '@/design-system/components'
import { Button, Input, Select } from '@/design-system/primitives'
import { channelWords } from '../../_lib/outboundWords'
import { OTHER_CARRIER, carrierAsides, carrierHeld, carrierNow, carrierOutcome, readAnswer, sendCarrierName, type AnswerRead } from './trackingAnswer'
import type { Notice, TrackingRowView } from './trackingModel'
import s from './tracking.module.css'

export function CarrierNameModal({ row, channel, mode, onClose, onSent }: {
  row: Pick<TrackingRowView, 'id' | 'orderNumber'>
  channel: string
  /** Why nothing leaves for this channel now (its switch is off, or a dry run); null = it is live. */
  mode: string | null
  onClose: () => void
  onSent: (notice: Notice) => void
}) {
  const id = useId()
  const [read, setRead] = useState<AnswerRead | null>(null)
  const [carrier, setCarrier] = useState('')
  const [other, setOther] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ title: string; words: string } | null>(null)
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    const c = new AbortController()
    setRead(null)
    readAnswer(row.id, c.signal).then(setRead, () => undefined)
    return () => c.abort()
  }, [row.id, turn])

  const name = channelWords(channel, null)
  const held = carrierHeld({ busy, read, carrier, other })
  const send = async () => {
    if (held || !read || 'error' in read) return
    setBusy(true); setProblem(null)
    const a = await sendCarrierName(row.id, { carrier, ...(carrier === OTHER_CARRIER ? { carrierOther: other.trim() } : {}), seen: read.data.carrierNow })
    setBusy(false)
    const out = carrierOutcome(a.status, a.body, row.orderNumber, name)
    if (out.kind === 'done') onSent(out.notice)
    else if (out.kind === 'unsure') setProblem({ title: 'Nexus did not answer', words: 'It may be queued already. Press again: it cannot be queued twice.' })
    else setProblem({ title: 'Nothing was sent', words: out.words })
  }
  return (
    <Modal
      open size="md" sheet onClose={onClose} title={`Another carrier name for ${row.orderNumber}`} subtitle={`The tracking number stays. ${name} gets the new name, and the upload is sent again.`}
      closeHeld={busy ? 'Sending…' : null}
      footer={(
        <>
          <Button onClick={onClose} heldReason={busy ? 'Sending…' : null}>Cancel</Button>
          <Button variant="primary" onClick={() => void send()} heldReason={held}>Send with this name</Button>
        </>
      )}
    >
      <div className={s.detailBody}>
        {problem && <Banner tone="danger" title={problem.title}>{problem.words}</Banner>}
        {read && 'error' in read && <Banner tone="danger" title="The carriers could not be read" action={<Button size="sm" onClick={() => setTurn((n) => n + 1)}>Try again</Button>}>{read.error}</Banner>}
        <Field label="Carrier" htmlFor={`${id}-carrier`} hint={read && 'data' in read ? `Now: ${carrierNow(read.data)}` : `The names that ${name} knows`}>
          <Select id={`${id}-carrier`} data-autofocus value={carrier} onChange={(e) => { setCarrier(e.target.value); setProblem(null) }}>
            <option value="">{read ? 'Choose the carrier…' : 'Reading the carriers…'}</option>
            {read && 'data' in read && read.data.carriers.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </Select>
        </Field>
        {carrier === OTHER_CARRIER && <Field label="Name of the carrier" htmlFor={`${id}-other`}><Input id={`${id}-other`} value={other} autoComplete="off" maxLength={100} onChange={(e) => setOther(e.target.value)} /></Field>}
        {[...carrierAsides(channel, carrier), ...(mode ? [mode] : [])].map((words) => <p key={words} className={s.note}>{words}</p>)}
      </div>
    </Modal>
  )
}
