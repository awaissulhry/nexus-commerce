'use client'

/** "Send to accountant": a person reads the mail and what is missing, then presses "Send now". While mails are switched off, the window says so and offers the ZIP. */
import { useEffect, useState } from 'react'
import { Banner, Field, Modal } from '@/design-system/components'
import { Button, Input, Textarea } from '@/design-system/primitives'
import { useCommandKey } from '@/lib/command-key'
import { keptLong } from '@/lib/workspaces/kept'
import { browserWorkspaceId } from '@/lib/workspaces/paths'
import type { TaxAnswer } from '../_lib/answers'
import { send, tabPath } from '../_lib/api'
import { plural, rangeWords } from '../_lib/words'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { useOffer } from '../_shell/InsightsShell'
import f from '../_parts/insights.module.css'
import s from './tax.module.css'

const KEPT = 'insights:accountant'
const DAY = (day: string) => day.split('-').reverse().join('/')

export function SendWindow({ a, query, words, onClose, onZip }: { a: TaxAnswer; query: Record<string, string>; words: string; onClose: () => void; onZip: () => void }) {
  const offer = useOffer()
  const key = useCommandKey()
  const [to, setTo] = useState('')
  const [message, setMessage] = useState(`Buongiorno,\nin allegato i dati IVA dal ${DAY(a.period.firstDay)} al ${DAY(a.period.lastDay)}.\nGrazie`)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => setTo(keptLong.get(KEPT, `nexus:insights:accountant:${browserWorkspaceId() ?? ''}`) ?? ''), [])
  const missing = a.papers.filter((p) => !p.ready && p.file).length
  const held = !a.mail.on ? 'Mail to the accountant is switched off here' : busy ? 'Sending…' : !/^\S+@\S+\.\S+$/.test(to.trim()) ? 'Write the e-mail address first' : !message.trim() ? 'Write a message first' : null
  const go = async () => {
    if (held) return
    setBusy(true)
    const answer = await send<{ sent: boolean; why: string | null }>('POST', tabPath('/tax/export/send', query), { to: to.trim(), message }, key)
    setBusy(false)
    if (answer.error !== null) { setProblem(answer.error); return }
    if (!answer.data.sent) { setProblem(answer.data.why ?? 'The mail was not sent.'); return }
    keptLong.set(KEPT, to.trim())
    onClose()
    offer(`Sent to ${to.trim()}.`)
  }
  return (
    <Modal open onClose={onClose} size="md" sheet title="Send to accountant" subtitle={a.part ? `${words}: one ZIP, only ${a.part}` : `${words}: one ZIP with all papers`}
      footer={<><Button onClick={onClose}>Cancel</Button>{!a.mail.on && <Button onClick={onZip}>Download ZIP</Button>}<Button variant="primary" heldReason={held} onClick={() => void go()}><SteadyWords now={busy ? 'Sending…' : 'Send now'} all={['Send now', 'Sending…']} /></Button></>}>
      <div className={s.form}>
        {problem && <Banner tone="danger" title={problem} />}
        {!a.mail.on && <Banner tone="info" title="Mail is switched off">{a.mail.why}</Banner>}
        {a.part && <Banner tone="warning" title={`Only ${a.part}: not the whole business`}>The name of the ZIP and its first lines say so too.</Banner>}
        {!a.period.over && <Banner tone="warning" title="This period is not over">The numbers still change.</Banner>}
        {missing > 0 && <Banner tone="warning" title={`${plural(missing, 'paper')} not complete`}>You can send now. A text in the ZIP says what is missing.</Banner>}
        <Field label="To"><Input type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@accountant.example" autoComplete="off" data-autofocus /></Field>
        <Field label="Message"><Textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
        <p className={f.small}>The first words in English: &quot;Good morning, here are the VAT numbers from {rangeWords(a.period.firstDay, a.period.lastDay, { year: true })}. Thank you.&quot;</p>
      </div>
    </Modal>
  )
}
