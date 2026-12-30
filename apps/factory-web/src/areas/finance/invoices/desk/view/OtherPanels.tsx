'use client'

import { useState, type ReactNode } from 'react'
import { Copy, Download, ExternalLink, MessageCircle, MoreHorizontal, Send } from 'lucide-react'
import { Banner, Field, Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, Pill, Spinner } from '@nexus/ui/primitives'
import { Textarea } from '../../../../../lib/i18n/ds-parts'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import type { Reminder } from '../../../receivables/api'
import { businessDate } from '@nexus/factory-domain/core/time'
import { dayInstant, money, sdiErrorKey, type Phrase } from '../../../_shared/model'
import type { FreeRow, GoodsRow, LateRow, MailState, NotSentRow, Press, RefusedRow, SaidRow } from '../api'
import { hardHolds, mailProblemKey } from '../model'
import type { OrderVat } from '../../../../_shared/vat-check/api'
import { PanelFrame } from './PanelFrame'
import { noPricesFor, offered, type NoPrices } from '../../../../../lib/no-prices/model'
import { NoPricesStop } from '../../../../../lib/no-prices/NoPrices'
import { WhoSelect } from './WhoSelect'

const Problem = ({ words }: { readonly words: Phrase | null }) => {
  const t = useT('finance-desk')
  const f = useT('finance')
  return words ? <Banner tone="danger" title={words.key.startsWith('finance:') ? f(words.key.slice(8), words.params) : t(words.key, words.params)} /> : null
}
const More = ({ items }: { readonly items: readonly MenuItemDef[] }) => {
  const t = useT('finance-desk')
  return items.length > 0 ? <Menu label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ 'aria-label': t('side.more') }} items={[...items]} /> : null
}

/** Goods whose price is still to follow: the price first, on the order; then they are invoiced. */
export function NoPricePanel({ row, href, onClose }: { readonly row: GoodsRow; readonly href: string | null; readonly onClose?: () => void }) {
  const t = useT('finance-desk')
  return (
    <PanelFrame
      title={t('side.invoice', { customer: row.party.name })}
      line={row.orders.map((order) => order.number).join(', ')}
      onClose={onClose}
      foot={
        href && (
          <div className="fw-ivd-go">
            <Button variant="primary" asChild>
              <a href={href}>{t('goods.setPrice')}</a>
            </Button>
          </div>
        )
      }
    >
      <Banner tone="warning" title={t('goods.noPrice')}>
        {t('goods.noPriceWhy')}
      </Banner>
    </PanelFrame>
  )
}

/** Who may see what waits but not make an invoice: who does it. */
export function WaitsForFinance({ name, href, onClose }: { readonly name: string; readonly href: string | null; readonly onClose?: () => void }) {
  const t = useT('finance-desk')
  return (
    <PanelFrame title={t('side.invoice', { customer: name })} onClose={onClose}>
      <p className="fw-fin-hint">{t('held.manage')}</p>
      {href && (
        <a className="fw-fin-link" href={href}>
          {t('side.openInvoice')}
        </a>
      )}
    </PanelFrame>
  )
}

/** A late invoice: the reminder as it goes, to read and to change; or the money came. */
export function LatePanel({
  row,
  noPrices = null,
  reminder,
  reading,
  text,
  busy,
  problem,
  mayRemind,
  mayWrite,
  asOf,
  off = false,
  invoiceHref,
  onMoney,
  more,
  onText,
  onSend,
  onWrite,
  onClose,
  abroad = false,
}: {
  readonly row: LateRow
  /** Who of the customer sees no prices. */
  readonly noPrices?: NoPrices | null
  /** The reminder that is ready; null: none is. */
  readonly reminder: Reminder | null
  readonly reading: boolean
  readonly text: { readonly subject: string; readonly body: string } | null
  readonly busy: boolean
  readonly problem: Phrase | null
  readonly mayRemind: boolean
  readonly mayWrite: boolean
  /** The day of the list: one reminder a day is enough. */
  readonly asOf?: string
  /** The Owner's switch is off: only one a person writes goes. */
  readonly off?: boolean
  readonly invoiceHref: string
  /** "Money came in…" opens in place; null: not for this person. */
  readonly onMoney: (() => void) | null
  /** A company outside Italy: no Italian law gives the days when nobody agreed on one. */
  readonly abroad?: boolean
  readonly more: readonly MenuItemDef[]
  readonly onText?: (next: { subject: string; body: string }) => void
  readonly onSend?: () => void
  readonly onWrite?: () => void
  readonly onClose?: () => void
}) {
  const t = useT('finance-desk')
  const locale = useLocale()
  const day = (value: string) => formatDate(value.length === 10 ? dayInstant(value) : value, { locale })
  const mail = reminder?.action === 'EMAIL' && reminder.status === 'PREPARED'
  const held = reminder?.held ?? []
  const today = row.remindedAt !== null && asOf !== undefined && businessDate(new Date(row.remindedAt)) === asOf
  return (
    <PanelFrame
      title={`${row.number} · ${row.party.name}`}
      line={[t('late.days', { count: row.daysLate }), ...(row.dueDateKnown === false ? [t(abroad ? 'late.weCount' : 'late.byLaw')] : []), row.reminded > 0 ? t('late.reminded', { count: row.reminded, day: day(row.remindedAt!) }) : t('late.never')].join(' · ')}
      action={row.lateOpen !== undefined ? <Pill tone="danger">{t('late.open', { amount: money(row.lateOpen, row.currency, locale) })}</Pill> : undefined}
      onClose={onClose}
      foot={
        <>
          <Problem words={problem} />
          <div className="fw-ivd-go">
            <More items={more} />
            {onMoney && (
              <Button disabled={busy} onClick={onMoney}>
                {t('late.money')}
              </Button>
            )}
            {mail ? (
              <Button variant="primary" heldReason={mayRemind ? (hardHolds(held).length > 0 ? t('late.held') : null) : t('held.remind')} disabled={busy} aria-busy={busy || undefined} onClick={onSend}>
                <Send size={14} aria-hidden /> {t('late.send')}
              </Button>
            ) : reminder ? null : (
              <Button variant="primary" heldReason={!mayWrite ? t('held.remind') : today ? t('late.why.SENT_TODAY') : null} disabled={busy} aria-busy={busy || undefined} onClick={onWrite}>
                {t('late.write')}
              </Button>
            )}
          </div>
          {mail && <p className="fw-fin-hint">{t('late.undo')}</p>}
          {off && (mail || !reminder) && <p className="fw-fin-hint">{t('late.off')}</p>}
        </>
      }
    >
      {reading ? (
        <p className="fw-fin-hint" role="status">
          <Spinner size={14} /> {t('side.reading')}
        </p>
      ) : mail && text ? (
        <div className="fw-ivd-letter">
          <span className="fw-fin-hint">{t('late.ready')}</span>
          <Textarea aria-label={t('late.text')} rows={9} honourRows value={text.body} disabled={!mayRemind} onChange={(event) => onText?.({ ...text, body: event.target.value })} />
        </div>
      ) : reminder && !mail ? (
        <p>{t(reminder.action === 'CALL' ? 'late.call' : reminder.action === 'LETTER' ? 'late.letter' : 'late.approved')}</p>
      ) : (
        <p className="fw-fin-hint">{t('late.none')}</p>
      )}
      {row.open !== undefined && row.lateOpen !== undefined && row.open > row.lateOpen && <p className="fw-fin-hint">{t('late.notDue', { amount: money(row.open - row.lateOpen, row.currency, locale) })}</p>}
      {held.length > 0 && (
        <Banner tone="warning" title={t('late.held')}>
          <ul className="fw-fin-list">
            {held.map((entry) => (
              <li key={entry.code}>{t(`late.why.${entry.code}`)}</li>
            ))}
          </ul>
        </Banner>
      )}
      {held.some((entry) => entry.code === 'NO_CONTACT') && noPrices?.people[0] && <NoPricesStop person={noPrices.people[0]} noPrices={noPrices} others={[]} />}
      <a className="fw-fin-link" href={invoiceHref}>
        {t('side.openInvoice')}
      </a>
    </PanelFrame>
  )
}

/** A customer says "I paid": the money is here, or it is not. The answer goes to the customer; it books no money by itself. */
export function SaidPanel({ row, busy, problem, mayAnswer, onMoney, orderHref, onAnswer, onClose }: { readonly row: SaidRow; readonly busy: boolean; readonly problem: Phrase | null; readonly mayAnswer: boolean; readonly onMoney: (() => void) | null; readonly orderHref: string | null; readonly onAnswer?: (state: 'RECORDED' | 'DISMISSED', words: string) => void; readonly onClose?: () => void }) {
  const t = useT('finance-desk')
  const locale = useLocale()
  const [words, setWords] = useState('')
  const [no, setNo] = useState(false)
  const held = mayAnswer ? null : t('held.answer')
  return (
    <PanelFrame
      title={t('said.title', { customer: row.party.name })}
      line={t('said.line', { order: row.order.number, day: formatDate(dayInstant(row.paidOn), { locale }) })}
      action={row.amount !== undefined ? <Pill tone="info">{money(row.amount, row.currency, locale)}</Pill> : undefined}
      onClose={onClose}
      foot={
        <>
          <Problem words={problem} />
          {no && (
            <Field label={t('said.words')}>
              <Textarea rows={2} value={words} onChange={(event) => setWords(event.target.value)} />
            </Field>
          )}
          <div className="fw-ivd-go">
            <Button heldReason={held} disabled={busy} onClick={() => (no ? onAnswer?.('DISMISSED', words) : setNo(true))}>
              {t(no ? 'said.tellNo' : 'said.no')}
            </Button>
            {!no && onMoney && (
              <Button disabled={busy} onClick={onMoney}>
                {t('said.book')}
              </Button>
            )}
            {no ? (
              <Button variant="quiet" onClick={() => setNo(false)}>
                {t('said.back')}
              </Button>
            ) : (
              <Button variant="primary" heldReason={held} disabled={busy} aria-busy={busy || undefined} onClick={() => onAnswer?.('RECORDED', '')}>
                {t('said.yes')}
              </Button>
            )}
          </div>
          <p className="fw-fin-hint">{t('said.final')}</p>
        </>
      }
    >
      {row.note && <blockquote className="fw-ivd-quote">“{row.note}”</blockquote>}
      {row.method && <p className="fw-fin-hint">{t('said.how', { how: row.method })}</p>}
      {row.hasFile && <p className="fw-fin-hint">{t('said.file')}</p>}
      {orderHref && (
        <a className="fw-fin-link" href={orderHref}>
          {t('said.order')}
        </a>
      )}
    </PanelFrame>
  )
}

/** Money on a deposit that no invoice takes any more: one press takes it off, and it can be given back or put on another bill. */
export function FreePanel({ row, busy, problem, href, onFree, onClose }: { readonly row: FreeRow; readonly busy: boolean; readonly problem: Phrase | null; readonly href: string | null; readonly onFree: (() => void) | null; readonly onClose?: () => void }) {
  const t = useT('finance-desk')
  const locale = useLocale()
  return (
    <PanelFrame
      title={`${row.order.number} · ${row.party.name}`}
      onClose={onClose}
      foot={
        onFree && (
          <div className="fw-ivd-go">
            <Button variant="primary" disabled={busy} onClick={onFree}>
              {busy && <Spinner size={14} />} {t('free.go')}
            </Button>
          </div>
        )
      }
    >
      <Problem words={problem} />
      <p>{row.amount === undefined ? t('free.whyPlain') : t('free.why', { amount: money(row.amount, row.currency, locale) })}</p>
      <p>{t('free.after')}</p>
      <p className="fw-fin-hint">{t(onFree ? 'free.noBack' : 'free.ask')}</p>
      {href && (
        <a className="fw-fin-link" href={href}>
          {t('deposit.order')}
        </a>
      )}
    </PanelFrame>
  )
}

/** A deposit whose VAT is not the one its order says: `children` say why and hold both ways on (areas/_shared/vat-check). */
export function VatPanel({ row, href, onClose, children }: { readonly row: OrderVat; readonly href: string; readonly onClose?: () => void; readonly children?: ReactNode }) {
  const t = useT('finance-desk')
  return (
    <PanelFrame title={`${row.order.number} · ${row.party.name}`} line={t(`vat.${row.stand}`)} onClose={onClose}>
      {children}
      <a className="fw-fin-link" href={href}>
        {t('vat.order')}
      </a>
    </PanelFrame>
  )
}

/** The tax office refused the file: what it says, and the page that repairs it. */
export function RefusedPanel({ row, href, onClose }: { readonly row: RefusedRow; readonly href: string; readonly onClose?: () => void }) {
  const t = useT('finance-desk')
  const f = useT('finance')
  const locale = useLocale()
  const key = row.code ? sdiErrorKey(row.code) : null
  return (
    <PanelFrame
      title={`${row.number ?? '—'} · ${row.party.name}`}
      line={row.until ? t('refused.until', { day: formatDate(dayInstant(row.until), { locale }) }) : t('refused.again')}
      action={row.gross !== undefined ? <Pill tone="danger">{money(row.gross, row.currency, locale)}</Pill> : undefined}
      onClose={onClose}
      foot={
        <div className="fw-ivd-go">
          <Button variant="primary" asChild>
            <a href={href}>{t('refused.go')}</a>
          </Button>
        </div>
      }
    >
      <Banner tone="danger" title={t(row.state === 'ERROR' ? 'refused.error' : 'refused.no')}>
        {row.code ? (key ? f(key) : (row.words ?? row.code)) : row.words}
      </Banner>
      <p className="fw-fin-hint">{t('refused.keeps')}</p>
    </PanelFrame>
  )
}

/**
 * An invoice that has its number and is not at the tax office: why, until when, and the one press for it. Without a connection the bookkeeper
 * sends the file, and a person says so; with one, it goes now.
 */
export function NotSentPanel({
  row,
  others,
  busy,
  problem,
  mayIssue,
  mayManage,
  href,
  onSend,
  onElsewhere,
  onFile,
  onClose,
}: {
  readonly row: NotSentRow
  /** How many more wait for the same bookkeeper: they can be said together. */
  readonly others: number
  readonly busy: boolean
  readonly problem: Phrase | null
  readonly mayIssue: boolean
  readonly mayManage: boolean
  readonly href: string
  readonly onSend?: () => void
  readonly onElsewhere?: (all: boolean) => void
  readonly onFile?: () => void
  readonly onClose?: () => void
}) {
  const t = useT('finance-desk')
  const locale = useLocale()
  const byHand = row.why === 'NO_LINK'
  const until = formatDate(dayInstant(row.until), { locale })
  const more: MenuItemDef[] = byHand
    ? others > 0
      ? [{ id: 'all', label: t('notSent.all', { count: others + 1 }), onSelect: () => onElsewhere?.(true) }]
      : []
    : [{ id: 'elsewhere', label: t('notSent.elsewhere'), onSelect: () => onElsewhere?.(false) }]
  return (
    <PanelFrame
      title={`${row.number ?? '—'} · ${row.party.name}`}
      line={row.daysLeft < 0 ? t('until.over', { day: until }) : t('until.day', { day: until })}
      action={row.gross !== undefined ? <Pill tone="warning">{money(row.gross, row.currency, locale)}</Pill> : undefined}
      onClose={onClose}
      foot={
        <>
          <Problem words={problem} />
          <div className="fw-ivd-go">
            {mayManage && <More items={more} />}
            {byHand && (
              <Button disabled={busy} onClick={onFile}>
                <Download size={14} aria-hidden /> {t('notSent.file')}
              </Button>
            )}
            {byHand ? (
              <Button variant="primary" heldReason={mayManage ? null : t('notSent.ask')} disabled={busy} aria-busy={busy || undefined} onClick={() => onElsewhere?.(false)}>
                {t('notSent.done')}
              </Button>
            ) : (
              <Button variant="primary" heldReason={mayIssue ? null : t('held.issue')} disabled={busy} aria-busy={busy || undefined} onClick={onSend}>
                <Send size={14} aria-hidden /> {t('notSent.go')}
              </Button>
            )}
          </div>
        </>
      }
    >
      <Banner tone="warning" title={t(`notSent.why.${row.why}`)}>
        {t(byHand ? 'notSent.byHand' : 'notSent.goes')}
      </Banner>
      <p className="fw-fin-hint">{t('notSent.adviser')}</p>
      <a className="fw-fin-link" href={href}>
        {t('side.openInvoice')}
      </a>
    </PanelFrame>
  )
}

/** An invoice that has its number and whose mail did not go: why, and the ways without a mailbox. */
export function UnsentPanel({ press, mail, link, busy, problem, invoiceHref, whatsApp, noPrices = null, onDownload, onSend, onCopy, onClose }: { readonly press: Press; readonly mail: MailState | null; readonly noPrices?: NoPrices | null; readonly link: string | null; readonly busy: string | null; readonly problem: Phrase | null; readonly invoiceHref: string; readonly whatsApp?: () => void; readonly onDownload?: () => void; readonly onSend?: (contactId: string) => void; readonly onCopy?: () => void; readonly onClose?: () => void }) {
  const t = useT('finance-desk')
  const [to, setTo] = useState('')
  const people = offered(mail?.contacts ?? [], noPrices)
  const contact = people.find((entry) => entry.reader.id === to)?.reader ?? mail?.contacts[0] ?? null
  const held = noPricesFor(noPrices, { contactId: contact?.id }) ?? (mail && mail.contacts.length === 0 ? (noPrices?.people[0] ?? null) : null)
  return (
    <PanelFrame
      title={`${press.number ?? '—'} · ${press.party.name}`}
      line={t('unsent.line')}
      action={<Pill tone="warning">{t('unsent.state')}</Pill>}
      onClose={onClose}
      foot={
        <>
          <Problem words={problem} />
          <div className="fw-ivd-go">
            {mail?.maySend && contact ? (
              <Button variant="primary" heldReason={held ? t('held.noPrices') : null} disabled={busy !== null} aria-busy={busy === 'send' || undefined} onClick={() => onSend?.(contact.id)}>
                <Send size={14} aria-hidden /> {t('unsent.send', { name: contact.name })}
              </Button>
            ) : (
              <Button variant="primary" disabled={busy !== null} aria-busy={busy === 'copy' || undefined} onClick={onCopy}>
                <Copy size={14} aria-hidden /> {t(link ? 'unsent.copied' : 'unsent.copy')}
              </Button>
            )}
          </div>
        </>
      }
    >
      <Banner tone="warning" title={t(mailProblemKey(mail?.problem ?? press.mail.problem))}>
        {t('unsent.stands', { number: press.number ?? '—' })}
      </Banner>
      {mail?.maySend && people.length > 1 && <WhoSelect people={people} value={contact?.id ?? ''} onPick={setTo} />}
      {held && noPrices && <NoPricesStop person={held} noPrices={noPrices} others={mail?.contacts ?? []} onPick={setTo} />}
      {/* The link is the main button while no mail can go. */}
      <PaperWays link={link} busy={busy} onDownload={onDownload} onCopy={mail?.maySend ? onCopy : undefined} onWhatsApp={whatsApp} />
      <a className="fw-fin-link" href={invoiceHref}>
        <ExternalLink size={14} aria-hidden /> {t('side.openInvoice')}
      </a>
    </PanelFrame>
  )
}

/** The paper without a mail: a link to hand on, the PDF, WhatsApp with the text ready (the person presses Send there). */
export function PaperWays({ link, busy, onDownload, onCopy, onWhatsApp }: { readonly link: string | null; readonly busy: string | null; readonly onDownload?: () => void; readonly onCopy?: () => void; readonly onWhatsApp?: () => void }) {
  const t = useT('finance-desk')
  return (
    <div className="fw-ivd-ways">
      {onCopy && (
        <Button size="sm" disabled={busy !== null} aria-busy={busy === 'copy' || undefined} onClick={onCopy}>
          <Copy size={14} aria-hidden /> {t(link ? 'unsent.copied' : 'unsent.copy')}
        </Button>
      )}
      <Button size="sm" disabled={busy !== null} aria-busy={busy === 'download' || undefined} onClick={onDownload}>
        <Download size={14} aria-hidden /> {t('unsent.download')}
      </Button>
      {onWhatsApp && (
        <Button size="sm" disabled={busy !== null} aria-busy={busy === 'whatsapp' || undefined} onClick={onWhatsApp}>
          <MessageCircle size={14} aria-hidden /> {t('unsent.whatsapp')}
        </Button>
      )}
    </div>
  )
}
