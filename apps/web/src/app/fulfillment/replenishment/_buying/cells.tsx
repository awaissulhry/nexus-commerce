'use client'

/** Buying — the small cells the lists and windows share. */
import type { ReactNode } from 'react'
import { AlertTriangle, Check, CheckCircle2, CircleHelp, Mail, MailOpen, XCircle } from 'lucide-react'
import { withLock } from '@/app/_shared/hidden/Hidden'
import { Thumbnail } from '@/design-system/components'
import { Pill } from '@/design-system/primitives'
import { answerLines, dueLine, HIDDEN_WHY, invoiceWords, longDay, mailLines, STATE_TONE, STATE_WORDS } from './buyingWords'
import type { OrderRow, Photo } from './types'
import s from './buying.module.css'

export const StatePill = ({ o, size = 'sm' }: { o: Pick<OrderRow, 'state'>; size?: 'sm' | 'md' }) => <Pill tone={STATE_TONE[o.state]} size={size} dot>{STATE_WORDS[o.state]}</Pill>

/** The photos of the products of an order, a supplier or a list. */
export function Thumbs({ products, count, max = 3 }: { products: readonly Photo[]; count: number; max?: number }) {
  const rest = count - Math.min(max, products.length)
  return (
    <span className={s.thumbs}>
      {products.slice(0, max).map((p, i) => <Thumbnail key={`${p.name}-${p.colour}-${i}`} src={p.photoUrl} alt={[p.name, p.colour].filter(Boolean).join(', ')} />)}
      {rest > 0 && <span className={s.sub}>+{rest}</span>}
    </span>
  )
}
export function DueCell({ o }: { o: OrderRow }) {
  const { late, words } = dueLine(o)
  return (
    <span className={s.stack}>
      <span className={late ? s.strong : o.due.date ? undefined : s.warn}>{longDay(o.due.date)}</span>
      {late > 0 ? <span className={s.late}>{words}<span className={s.lateBar} aria-hidden><span style={{ width: `${Math.min(100, late * 10)}%` }} /></span></span> : words ? <span className={s.sub} title={words}>{words}</span> : null}
    </span>
  )
}
export function MailCell({ o }: { o: OrderRow }) {
  const m = mailLines(o)
  const tone = m.tone === 'danger' ? s.bad : m.tone === 'warning' ? s.warn : s.muted
  const Icon = m.tone === 'ok' ? MailOpen : m.tone === 'danger' ? AlertTriangle : Mail
  return (
    <span className={s.stack}>
      <span>{m.first}</span>
      <span className={`${s.sub} ${tone} ${s.mark}`} title={o.mail.reason ?? m.second}><Icon size={11} aria-hidden /><span className={s.cut}>{m.second}</span></span>
    </span>
  )
}
export function AnswerCell({ o }: { o: OrderRow }) {
  const a = answerLines(o)
  const Icon = a.tone === 'success' ? CheckCircle2 : a.tone === 'danger' ? XCircle : a.tone === 'warning' ? AlertTriangle : CircleHelp
  const tone = a.tone === 'success' ? s.good : a.tone === 'danger' ? s.bad : a.tone === 'warning' ? s.warn : s.muted
  return (
    <span className={s.stack}>
      <span className={`${tone} ${s.mark}`}><Icon size={13} aria-hidden /><span className={s.cut}>{a.first}</span></span>
      {a.second && <span className={s.sub} title={a.second}>{a.second}</span>}
    </span>
  )
}
export function InvoiceLine({ o }: { o: OrderRow }) {
  if (!o.invoice) return null
  const i = invoiceWords(o.invoice, o.currency)
  return <span className={`${s.sub} ${s.mark} ${i.tone === 'good' ? '' : i.tone === 'bad' ? s.bad : s.warn}`}>{i.tone === 'good' ? <Check size={11} aria-hidden /> : <AlertTriangle size={11} aria-hidden />}<span className={s.cut}>{i.words}</span></span>
}
/** An amount with its second line; hidden amounts say why. */
export function TwoLines({ first, second, right, hidden }: { first: ReactNode; second?: ReactNode; right?: boolean; hidden?: boolean }) {
  return <span className={right ? `${s.stack} ${s.right}` : s.stack} title={hidden ? HIDDEN_WHY : undefined}><b>{typeof first === 'string' ? withLock(first, HIDDEN_WHY) : first}</b>{second ? <span className={s.sub}>{second}</span> : null}</span>
}
