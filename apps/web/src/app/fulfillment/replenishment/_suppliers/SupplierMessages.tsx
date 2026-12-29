'use client'

/** Suppliers › a supplier › Messages: mails, answers on the order page, and what a person wrote down after a call. */
import { useState } from 'react'
import { useToast } from '@/design-system/components'
import { PartnerThread } from '@/design-system/patterns/PartnerThread'
import { Button, Input, Select } from '@/design-system/primitives'
import { SUPPLIERS_API, request, wordsOf } from '../_buying/api'
import { clock, relativeDay } from '../_buying/buyingWords'
import type { SupplierWindowRead } from './supplierTypes'
import s from '../_buying/buying.module.css'

const NOT_SENT: Record<string, string> = { FAILED: 'the mail did not arrive', OFF: 'not mailed: sending is off', NO_ADDRESS: 'not mailed: no address', WAITING: 'going out now' }
const HOW: Record<string, string> = { CALL: 'by phone', WHATSAPP: 'on WhatsApp', NOTE: 'written down' }

export function SupplierMessages({ w, narrow, held, onChanged, onPo }: { w: SupplierWindowRead; narrow: boolean; held: string | null; onChanged: () => void; onPo: (id: string) => void }) {
  const { toast } = useToast()
  const x = w.supplier
  const people = [...new Map([...(x.email ? [[x.email.toLowerCase(), { email: x.email, name: x.contactName ?? x.email, id: null as string | null }] as const] : []), ...w.contacts.flatMap((c) => (c.email ? [[c.email.toLowerCase(), { email: c.email, name: c.name, id: c.id }] as const] : []))]).values()]
  const [to, setTo] = useState(people[0]?.email ?? '')
  const [subject, setSubject] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [how, setHow] = useState('CALL')
  const [who, setWho] = useState('IN')
  const [note, setNote] = useState('')
  const run = async (work: () => Promise<void>) => { setBusy(true); try { await work(); onChanged() } catch (e) { toast(wordsOf(e), 'danger', { duration: 9000 }) } finally { setBusy(false) } }
  const send = () => void run(async () => {
    const { delivery } = await request<{ delivery?: { ok: boolean; dryRun?: boolean } }>('POST', `${SUPPLIERS_API}/${x.id}/comms/email`, { to, body: text, ...(subject.trim() ? { subject } : {}), contactId: people.find((p) => p.email === to)?.id ?? undefined })
    setText(''); setSubject('')
    toast(!delivery?.ok ? 'The mail did not go out. It stands here as not sent.' : delivery.dryRun ? 'Not mailed: sending is switched off on this server.' : `Sent to ${to}`, delivery?.ok && !delivery.dryRun ? 'success' : 'warning')
  })
  const orders = [...new Map(w.messages.flatMap((m) => (m.order ? [[m.order.id, m.order] as const] : []))).values()].slice(-6)
  return (
    <>
      <div className={s.tools}>
        {people.length > 1 && <Select size="sm" touch={narrow} aria-label="Send to" value={to} onChange={(e) => setTo(e.target.value)}>{people.map((p) => <option key={p.email} value={p.email}>{p.name} · {p.email}</option>)}</Select>}
        <Input size="sm" touch={narrow} fieldClassName={s.grow} aria-label="Subject" placeholder="Subject (you can leave it empty)" maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} />
        {orders.length > 0 && <span className={s.tools}><span className={s.muted}>About</span>{orders.map((o) => <Button key={o.id} variant="link" inline className={s.tap} onClick={() => onPo(o.id)}>{o.number}</Button>)}</span>}
      </div>
      <PartnerThread
        title={`Mail with ${x.contactName ?? x.name}`} companyName="Us" empty="No mail yet."
        messages={w.messages.map((m) => ({
          id: m.id, side: m.from === 'us' ? 'company' as const : 'partner' as const, channel: m.channel === 'PORTAL' ? 'portal' as const : m.channel === 'EMAIL' ? 'email' as const : 'app' as const, author: { name: m.from === 'us' ? m.by : x.contactName ?? x.name, mine: false }, at: m.at,
          body: [m.subject && m.channel !== 'PORTAL' ? m.subject : null, m.body].filter(Boolean).join('\n'), atText: [`${relativeDay(m.at)}, ${clock(m.at)}`, m.order?.number, HOW[m.channel], m.state ? NOT_SENT[m.state] : null].filter(Boolean).join(' · '),
        }))}
        labels={{ channels: { email: 'By e-mail', portal: 'On the order page', app: 'In Nexus' } } as never}
        composer={{ value: text, onChange: setText, onSend: send, busy, heldReason: held ?? (to ? null : 'No e-mail address yet'), hint: to ? `Goes to ${to}. Their answer comes to your mailbox.` : undefined } as never}
      />
      <form className={s.bar} onSubmit={(e) => { e.preventDefault(); if (note.trim()) void run(async () => { await request('POST', `${SUPPLIERS_API}/${x.id}/comms`, { channel: how, direction: who, body: note }); setNote(''); toast('Written down', 'success') }) }}>
        <h2>Write down a call</h2>
        <Select size="sm" touch={narrow} aria-label="How" value={how} onChange={(e) => setHow(e.target.value)}><option value="CALL">Phone</option><option value="WHATSAPP">WhatsApp</option><option value="NOTE">Note</option></Select>
        <Select size="sm" touch={narrow} aria-label="Who said it" value={who} onChange={(e) => setWho(e.target.value)}><option value="IN">They said</option><option value="OUT">We said</option></Select>
        <Input size="sm" touch={narrow} fieldClassName={s.grow} aria-label="What was said" placeholder="The cartons are closed on Friday" maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} />
        <Button size="sm" touch={narrow} type="submit" heldReason={held ?? (busy ? 'Saving…' : note.trim() ? null : 'Write something first')}>Add</Button>
      </form>
    </>
  )
}
