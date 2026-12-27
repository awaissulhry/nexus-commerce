'use client'

/** Purchase orders › an order › Messages and files: what was said about this order, its papers, and notes for us only. */
import { useEffect, useState } from 'react'
import { FileText, X } from 'lucide-react'
import { Card, FileDropzone, FileRow, useToast } from '@/design-system/components'
import { PartnerThread } from '@/design-system/patterns/PartnerThread'
import { Button, Input, Select, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { ORDERS_API, SUPPLIERS_API, openFile, request, wordsOf } from '../_buying/api'
import { clock, fileHeld, relativeDay, shortDay } from '../_buying/buyingWords'
import { isClosedPaper, kindFromName, paperGroups, paperWord, whoOpens } from '../_buying/paperKinds'
import type { OrderFile, OrderWindow } from '../_buying/types'
import s from '../_buying/buying.module.css'

const NOT_SENT: Record<string, string> = { FAILED: 'the mail did not arrive', OFF: 'not mailed: sending is off', NO_ADDRESS: 'not mailed: no address', WAITING: 'going out now' }
const when = (at: string) => `${relativeDay(at)}, ${clock(at)}`

export function MessagesTab({ w, narrow, held, onChanged, onFail }: { w: OrderWindow; narrow: boolean; held: string | null; onChanged: () => void; onFail: (words: string | null) => void }) {
  const { toast } = useToast()
  const { status, has } = useAuth()
  const mayMail = status === 'authed' && has('suppliers.manage')
  const seesWhatWePay = status !== 'authed' || has('financials.suppliers.view')
  const [text, setText] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  // The kind that was just chosen stands there until the order is read again.
  const [chosen, setChosen] = useState<{ id: string; kind: string } | null>(null)
  useEffect(() => setChosen(null), [w.files])
  const who = w.supplierCard?.contact ?? w.supplier?.name ?? 'the supplier'
  const to = w.details.emailTo
  const run = async (work: () => Promise<void>) => { setBusy(true); onFail(null); try { await work(); onChanged() } catch (e) { onFail(wordsOf(e)) } finally { setBusy(false) } }
  const send = () => void run(async () => {
    const { delivery } = await request<{ delivery?: { ok: boolean; dryRun?: boolean } }>('POST', `${SUPPLIERS_API}/${w.supplier!.id}/comms/email`, { to, subject: `Order ${w.number}`, body: text, purchaseOrderId: w.id })
    setText('')
    toast(!delivery?.ok ? 'The mail did not go out. It stands here as not sent.' : delivery.dryRun ? 'Not mailed: sending is switched off on this server.' : `Sent to ${to}`, delivery?.ok && !delivery.dryRun ? 'success' : 'warning')
  })
  const upload = (files: File[]) => void run(async () => { for (const file of files) { const form = new FormData(); form.append('file', file); const kind = kindFromName(file.name, seesWhatWePay); await request('POST', `${ORDERS_API}/${w.id}/attachments${kind ? `?kind=${kind}` : ''}`, form) } toast(files.length === 1 ? `${files[0].name} is added` : `${files.length} files are added`, 'success') })
  const setKind = (f: OrderFile, kind: string) => void run(async () => {
    setChosen({ id: f.id, kind })
    try { await request('PATCH', `${ORDERS_API}/${w.id}/attachments/${f.id}`, { kind }) } catch (e) { setChosen(null); throw e }
    toast(`${f.name ?? paperWord(kind)}: ${isClosedPaper(kind) ? 'only people who may see what we pay can open it' : 'everybody can open it'} now`, 'success')
  })
  /** A paper with who can open it. Who may change it chooses its kind here; a closed one only who may see what we pay. */
  const paper = (f: OrderFile) => {
    const kind = chosen?.id === f.id ? chosen.kind : f.kind
    const name = f.name ?? paperWord(kind)
    const choice = !held && (seesWhatWePay || !isClosedPaper(kind))
    return (
      <FileRow
        key={f.id} name={name} size={f.bytes ?? undefined}
        status={<>{[!choice && paperWord(kind), f.by ? `added by ${f.by}` : 'added', shortDay(f.at)].filter(Boolean).join(', ')}<br />{whoOpens(kind)}</>}
        onRemove={held ? undefined : () => void run(async () => { await request('DELETE', `${ORDERS_API}/${w.id}/attachments/${f.id}`); toast(`${f.name ?? 'The file'} is removed`, 'info') })}
        actions={<>
          {choice && (
            <Select size="sm" touch={narrow} aria-label={`What ${name} is`} value={kind} onChange={(e) => setKind(f, e.target.value)}>
              {paperGroups(f.kind, seesWhatWePay).map((g) => <optgroup key={g.label} label={g.label}>{g.kinds.map((k) => <option key={k.code} value={k.code}>{k.word}</option>)}</optgroup>)}
            </Select>
          )}
          <Button size="sm" touch={narrow} heldReason={fileHeld(f)} onClick={() => { if (f.href) openFile(f.href) }}>Open</Button>
        </>}
      />
    )
  }
  return (
    <div className={s.two}>
      <PartnerThread
        title={w.supplier ? `Mail with ${who}` : 'Mail'} companyName="Us" empty={w.group === 'to-send' ? 'No mail yet. The order was not sent.' : 'No mail about this order yet.'}
        messages={w.messages.map((m) => ({ id: m.id, side: m.from === 'us' ? 'company' as const : 'partner' as const, channel: m.channel === 'PORTAL' ? 'portal' as const : m.channel === 'EMAIL' ? 'email' as const : 'app' as const, author: { name: m.from === 'us' ? m.by : who, mine: false }, body: m.body, at: m.at, atText: `${when(m.at)}${m.state && NOT_SENT[m.state] ? ` · ${NOT_SENT[m.state]}` : ''}` }))}
        labels={{ channels: { email: 'By e-mail', portal: 'On the order page', app: 'Told us, written here' } } as never}
        composer={{ value: text, onChange: setText, onSend: send, busy, heldReason: !mayMail ? 'You need the right to write to suppliers.' : !w.supplier ? 'Pick a supplier first' : !to ? 'No e-mail address yet' : null, hint: to ? (w.mailOn ? `Goes to ${to}. Their answer comes to your mailbox.` : `Sending mail is switched off now: what you write stands here as not sent. Write to ${to} yourself.`) : undefined } as never}
      />
      <div className={s.col}>
        <Card header="Files" headerAction={<Tag>{w.files.length + 1}</Tag>}>
          <div className={s.col}>
            <FileRow name={`${w.number}.pdf`} status={w.group === 'to-send' ? 'Goes out with the order' : 'The order as it is now'} actions={<Button size="sm" touch={narrow} onClick={() => openFile(w.pdfHref)}><FileText size={13} aria-hidden /> Open</Button>} />
            {w.files.map(paper)}
            {!held && <FileDropzone onFiles={upload} multiple disabled={busy} hint="Any file up to 20 MB" />}
          </div>
        </Card>
        <Card header="Notes for us" headerAction={<Tag>the supplier does not see them</Tag>}>
          <div className={s.col}>
            {w.comments.length > 0 && <div className={s.list}>{w.comments.map((c) => <div key={c.id} className={s.item}><span className={s.stack}><span className={s.whole}>{c.body}</span><span className={s.sub}>{[c.by, when(c.at)].filter(Boolean).join(' · ')}</span></span><span className={s.grow} />{!held && <Button variant="quiet" size="sm" touch={narrow} aria-label="Remove this note" onClick={() => void run(async () => { await request('DELETE', `${ORDERS_API}/${w.id}/comments/${c.id}`) })}><X size={13} aria-hidden /></Button>}</div>)}</div>}
            <form className={s.row} onSubmit={(e) => { e.preventDefault(); if (note.trim()) void run(async () => { await request('POST', `${ORDERS_API}/${w.id}/comments`, { body: note }); setNote('') }) }}>
              <Input size="sm" touch={narrow} fieldClassName={s.grow} maxLength={4000} aria-label="A note for us" placeholder="Write a note" value={note} onChange={(e) => setNote(e.target.value)} />
              <Button size="sm" touch={narrow} type="submit" heldReason={held ?? (busy ? 'Saving…' : note.trim() ? null : 'Write something first')}>Add</Button>
            </form>
          </div>
        </Card>
      </div>
    </div>
  )
}
