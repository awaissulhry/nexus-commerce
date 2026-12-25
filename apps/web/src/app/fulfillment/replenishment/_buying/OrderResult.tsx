'use client'

/** Buying — after the press: one line for each supplier, what happened and what helps, and the text they got. */
import { useState } from 'react'
import { AlertTriangle, Check, CheckCircle2, Clock3, Copy, FileText, Link2, RotateCcw } from 'lucide-react'
import { Card, useToast } from '@/design-system/components'
import { Button, Input, Tag } from '@/design-system/primitives'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { useAuth } from '@/lib/auth/AuthProvider'
import { copyWords } from '@/app/messages/_lib/clipboard'
import { ORDERS_API, openFile, request, wordsOf } from './api'
import { amount, LANGUAGES, plural } from './buyingWords'
import { EMAIL } from './orderModel'
import type { MailResult, SendResult } from './types'
import s from './buying.module.css'

/** "Send again" (or to another address) is the answer itself: never a second send to learn how it went. */
export const afterMail = (r: SendResult, mail: MailResult): SendResult => (mail.state === 'SENT' ? { ...r, mail, outcome: 'SENT', code: null, title: `Sent to ${mail.to}`, words: 'We tell you when they open it and when they say yes.' } : { ...r, mail, outcome: 'NOT_SENT', code: mail.reason ?? mail.state, words: mail.reasonWords ?? r.words })

const LOOK = {
  SENT: { icon: CheckCircle2, tone: s.good }, WAITS_FOR_YES: { icon: Clock3, tone: s.warn }, NOT_SENT: { icon: AlertTriangle, tone: s.bad }, REFUSED: { icon: AlertTriangle, tone: s.bad }, DRAFT: { icon: FileText, tone: s.muted },
} as const

/** The PDF knows no Chinese letters: that supplier gets the English one (server: order-words › pdfLanguage). */
export const pdfLocale = (language: string) => (language === 'it' ? 'it' : 'en')

export function OrderResult({ rows, sent, narrow, onChange, onAgain, onOpenOrder }: {
  rows: SendResult[]; sent: boolean; narrow: boolean; onChange: (row: SendResult) => void; onAgain?: (key: string) => Promise<void>; onOpenOrder: (id: string | null) => void
}) {
  const texts = rows.filter((r) => r.mail && (r.outcome === 'SENT' || r.outcome === 'NOT_SENT'))
  return (
    <div className={s.body}>
      <Card><div>{rows.map((r, i) => <Row key={r.key ?? r.orderId ?? i} row={r} narrow={narrow} onChange={onChange} onAgain={onAgain} onOpenOrder={onOpenOrder} />)}</div></Card>
      {sent && texts.length > 0 && <div className={s.half}>{texts.map((r) => <MailText key={r.orderId} number={r.number} name={r.supplier?.name ?? 'the supplier'} orderId={r.orderId} mail={r.mail!} sent={r.outcome === 'SENT'} />)}</div>}
    </div>
  )
}

function Row({ row: r, narrow, onChange, onAgain, onOpenOrder }: { row: SendResult; narrow: boolean; onChange: (row: SendResult) => void; onAgain?: (key: string) => Promise<void>; onOpenOrder: (id: string | null) => void }) {
  const { toast } = useToast()
  const { status, has } = useAuth()
  const mayApprove = status === 'authed' && has('po.approve')
  const [busy, setBusy] = useState(false)
  const [email, setEmail] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const { icon: Icon, tone } = LOOK[r.outcome]
  const run = async (work: () => Promise<void>) => { setBusy(true); try { await work() } catch (e) { toast(wordsOf(e), 'danger') } finally { setBusy(false) } }
  const copy = async () => { if (await copyWords(r.mail!.link!)) { setCopied(true); toast('Link copied', 'success') } else toast(r.mail!.link!, 'info', { duration: 20_000 }) }
  const sendTo = (emailTo?: string) => run(async () => {
    const mail = await request<MailResult>('POST', `${ORDERS_API}/${r.orderId}/send-again`, emailTo ? { emailTo } : {})
    setEmail(null)
    onChange(afterMail(r, mail))
  })
  const failed = r.mail?.state === 'FAILED'
  return (
    <div className={s.result}>
      <Icon size={20} className={tone} aria-hidden />
      <span className={s.stack}><b>{r.supplier?.name ?? 'No supplier'}</b><span className={`${s.sub} ${s.whole}`}>{[r.number, plural(r.pieces, 'piece'), amount(r.totalCents, r.currency)].filter(Boolean).join(' · ')}</span></span>
      <span className={s.stack} role="status"><b className={tone}>{r.title}</b><span className={`${s.sub} ${s.whole}`}>{r.words}</span></span>
      <span className={`${s.row} ${s.resultButtons}`}>
        {r.outcome === 'NOT_SENT' && r.mail?.link && <Button variant="primary" size="sm" touch={narrow} onClick={() => void copy()}><Copy size={13} aria-hidden /> <SteadyWords now={copied ? 'Link copied' : 'Copy the link'} all={['Copy the link', 'Link copied']} /></Button>}
        {failed && email === null && <Button size="sm" touch={narrow} heldReason={busy ? 'One moment' : null} onClick={() => void sendTo()}><RotateCcw size={13} aria-hidden /> Send again</Button>}
        {r.outcome === 'NOT_SENT' && r.mail && email === null && r.mail.state !== 'OFF' && <Button size="sm" touch={narrow} onClick={() => setEmail(r.mail?.to ?? '')}>{r.mail.to ? 'Other e-mail' : 'Add e-mail'}</Button>}
        {r.outcome === 'WAITS_FOR_YES' && r.orderId && mayApprove && <Button variant="primary" size="sm" touch={narrow} heldReason={busy ? 'One moment' : null} onClick={() => void run(async () => { const { results } = await request<{ results: SendResult[] }>('POST', `${ORDERS_API}/send`, { ids: [r.orderId] }); onChange({ ...results[0], key: r.key }) })}><Check size={13} aria-hidden /> Say yes and send</Button>}
        {r.outcome === 'WAITS_FOR_YES' && r.orderId && <Button size="sm" touch={narrow} heldReason={busy ? 'One moment' : null} onClick={() => void run(async () => { const a = await request<{ words: string; sent: boolean }>('POST', `${ORDERS_API}/${r.orderId}/remind`); toast(a.words, a.sent ? 'success' : 'warning') })}>Remind the approver</Button>}
        {r.code === 'SAME_ORDER' && r.key && onAgain && <Button size="sm" touch={narrow} heldReason={busy ? 'One moment' : null} onClick={() => void run(() => onAgain(r.key!))}>Order again on purpose</Button>}
        {r.orderId && <Button size="sm" touch={narrow} onClick={() => onOpenOrder(r.orderId)}>Open order</Button>}
      </span>
      {email !== null && (
        <form className={s.addMail} onSubmit={(e) => { e.preventDefault(); if (EMAIL.test(email.trim())) void sendTo(email.trim()) }}>
          <Input size="sm" touch={narrow} type="email" autoFocus aria-label={`E-mail of ${r.supplier?.name ?? 'the supplier'}`} placeholder="name@supplier.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Button size="sm" variant="primary" type="submit" touch={narrow} heldReason={busy ? 'One moment' : EMAIL.test(email.trim()) ? null : 'Write a whole e-mail address'}>Send</Button>
          <Button size="sm" touch={narrow} onClick={() => setEmail(null)}>Cancel</Button>
        </form>
      )}
    </div>
  )
}

/** The words of the mail, in their language, with English below. */
export function MailText({ number, name, orderId, mail, sent }: { number: string | null; name: string; orderId: string | null; mail: MailResult; sent: boolean }) {
  const { toast } = useToast()
  const days = Math.max(0, Math.round((Date.parse(mail.linkUntil) - Date.now()) / 86_400_000))
  const copyAll = async () => { toast((await copyWords([mail.fullText ?? mail.text, mail.link].filter(Boolean).join('\n'))) ? (mail.link ? 'Text and link copied' : 'Text copied') : 'Mark the text and copy it by hand', 'info') }
  return (
    <Card header={sent ? `The mail ${name} got` : `The text for ${name}`} headerAction={<Tag>{LANGUAGES[mail.language] ?? mail.language}</Tag>}>
      <div className={s.mail} lang={mail.language}>{mail.fullText ?? mail.text}</div>
      {mail.english && mail.language !== 'en' && <div className={`${s.english} ${s.gapTop}`}>English: {mail.fullEnglish ?? mail.english}</div>}
      <div className={`${s.tools} ${s.gapTop}`}>
        {orderId && <Button size="sm" onClick={() => openFile(`${ORDERS_API}/${orderId}/factory.pdf?locale=${pdfLocale(mail.language)}`)}><FileText size={12} aria-hidden /> {number}.pdf</Button>}
        <Tag><span className={s.mark}><Link2 size={12} aria-hidden /> Link, good for {plural(days, 'day')}</span></Tag>
        {!sent && <Button size="sm" onClick={() => void copyAll()}><Copy size={12} aria-hidden /> {mail.link ? 'Copy text and link' : 'Copy the text'}</Button>}
      </div>
    </Card>
  )
}
