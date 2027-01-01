'use client'

import { isSelfInvoiceDocType } from '@nexus/factory-domain/invoicing/self-invoices/self-invoices'
import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { AlertTriangle, Banknote, Check, CircleAlert, Copy, Pencil, Plus, RotateCcw, Send } from 'lucide-react'
import { Banner, Card, Field, PressableRow } from '@nexus/ui/components'
import { Button, Select, Spinner } from '@nexus/ui/primitives'
import { DateField, Modal, Textarea, Timeline } from '../../../../../../lib/i18n/ds-parts'
import { formatDate, formatTime } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import type { Invoice, Related } from '../../../../_shared/api'
import { creditHeld, dayInstant, dueDateOf, money, PAYABLE, type FinanceAbilities, type Phrase } from '../../../../_shared/model'
import type { Look, MailState, PaperFrame, Press } from '../../../desk/api'
import { fixLink, mailProblemKey, pressProblemOf, type Before } from '../../../desk/model'
import { GoesTo } from '../../../desk/view/GoesTo'
import { WhoSelect } from '../../../desk/view/WhoSelect'
import { noPricesFor, offered, type NoPrices } from '../../../../../../lib/no-prices/model'
import { NoPricesStop } from '../../../../../../lib/no-prices/NoPrices'
import { PaperBeside } from '../../../desk/view/InvoicePanel'
import { PaperWays } from '../../../desk/view/OtherPanels'
import type { InvoiceLanguage } from '../api'
import type { CameIn, CheckRow, HappenedRow, TaxOffice, TheirPrice } from '../model'
import { FirstRead } from '../../../../../../lib/stand-still/FirstRead'
import '../front.css'

export type FrontWindow = { readonly kind: 'mail' } | { readonly kind: 'off'; readonly row: CameIn }
export interface FrontModel {
  readonly prefix: string
  readonly can: FinanceAbilities
  readonly invoice: Invoice
  readonly paper: { readonly document: Record<string, unknown>; readonly language: 'it' | 'en'; readonly frame: PaperFrame } | null
  /** The reader sees no prices, so no paper. */
  readonly paperHidden: boolean
  /** The paper is still read, or could not be. */
  readonly paperRead?: 'reading' | 'failed' | null
  readonly checks: readonly CheckRow[]
  readonly checksRead: boolean
  readonly theirPrices: readonly TheirPrice[]
  /** What the customer says it costs could not be asked. */
  readonly pricesUnread?: boolean
  readonly look: Look | null
  readonly before: Before | null
  /** Undefined: not read yet. */
  readonly taxOffice: TaxOffice | undefined
  readonly language: InvoiceLanguage | null
  /** The press on this draft: on its way, or refused. */
  readonly waiting: Press | null
  readonly happened: readonly HappenedRow[]
  readonly cameIn: readonly CameIn[]
  readonly related: Related | null
  readonly mail: MailState | null
  /** Who of the customer sees no prices. */
  readonly noPrices?: NoPrices | null
  readonly link: string | null
  readonly busy: string | null
  readonly problem: Phrase | null
  readonly window: FrontWindow | null
  readonly mayRemoveMoney: boolean
  /** A late one: this reader may look at its reminder, among what waits on the page Invoices. */
  readonly mayRemind?: boolean
}
export interface FrontActions {
  onReadAgain?: () => void
  onBefore?: (next: Before) => void
  onUndo?: () => void
  onEdit?: () => void
  onWords?: () => void
  /** A collective draft that is too late becomes an ordinary invoice of today. */
  onNormalNow?: () => void
  onFix?: () => void
  onDue?: (day: string) => void
  onLanguage?: (code: string) => void
  onOpen?: (window: FrontWindow | null) => void
  onGiveBack?: () => void
  onDebit?: () => void
  /** "Money came in…" for this invoice. */
  onMoney?: () => void
  onMail?: (contactId: string, message: string) => void
  onCopy?: () => void
  onDownload?: () => void
  onWhatsApp?: () => void
  onTakeOff?: (row: CameIn, why: string) => void
}

/** The paper in front, at reading size; beside it what is not right yet, who it goes to, its money, its look; later what happened. Fetches nothing. */
export function FrontView({ model, actions, slots, said }: { readonly model: FrontModel; readonly actions?: FrontActions; readonly slots?: { readonly precheck?: ReactNode; readonly look?: ReactNode }; readonly said?: Phrase | null }) {
  const t = useT('finance-desk')
  const f = useT('finance')
  const words = (phrase: Phrase) => (phrase.key.startsWith('finance:') ? f(phrase.key.slice(8), phrase.params) : t(phrase.key, phrase.params))
  const draft = model.invoice.status === 'DRAFT'
  // Our own document about a supplier's bill (TD16 to TD19): nobody pays it, and nobody is paid back.
  const own = isSelfInvoiceDocType(model.invoice.docType)
  return (
    <>
      {model.problem && !model.window && <Banner tone="danger" title={words(model.problem)} />}
      {said && <Banner tone="success" title={words(said)} />}
      {model.waiting && <OnItsWay press={model.waiting} busy={model.busy !== null} onUndo={actions?.onUndo} />}
      <div className="fw-ivf">
        <div className="fw-ivf-paper">
          {model.paper ? (
            <PaperBeside frame={model.paper.frame} paper={{ document: model.paper.document, language: model.paper.language, lookId: null }} docType={model.invoice.docType} label={t('side.paper', { customer: model.invoice.party.legalName })} />
          ) : model.paperRead === 'reading' ? (
            <div className="fw-ivf-comes" role="status" aria-label={f('common.working')} />
          ) : model.paperRead === 'failed' ? (
            <Banner tone="warning" title={t('find.failed')} action={actions?.onReadAgain ? <Button size="sm" onClick={actions.onReadAgain}>{f('common.retry')}</Button> : undefined} />
          ) : (
            <p className="fw-fin-hint">{model.paperHidden ? t('side.noPrice') : t(own ? 'front.ownPaper' : 'front.noPaper')}</p>
          )}
          {draft && model.can.manageInvoices && (
            <div className="fw-ivd-acts">
              <Button size="sm" onClick={actions?.onEdit}>
                <Pencil size={14} aria-hidden /> {t('front.lines')}
              </Button>
              <Button size="sm" onClick={actions?.onWords}>
                <Plus size={14} aria-hidden /> {t('front.words')}
              </Button>
            </div>
          )}
        </div>
        <div className="fw-ivf-cards fw-stand-still">
          {draft ? (
            <>
              <BeforeCard model={model} actions={actions} precheck={slots?.precheck} />
              {model.look && model.before && model.can.issueInvoices && (
                <Card header={t('front.goesTo')} headingLevel={2} className="fw-ivf-card">
                  <GoesTo look={model.look} before={model.before} noPrices={model.noPrices} onBefore={actions?.onBefore} />
                  <p className="fw-fin-hint">{t(own ? 'go.finalOwn' : model.invoice.docType === 'TD04' ? 'go.finalCredit' : 'go.final')}</p>
                </Card>
              )}
              {!own && <DraftMoney model={model} actions={actions} />}
              {slots?.look}
            </>
          ) : (
            <>
              <Happened model={model} />
              {model.mail === null ? <FirstRead /> : null}
              {!own && <Money model={model} actions={actions} />}
              {!own && <Wrong model={model} actions={actions} />}
            </>
          )}
        </div>
      </div>
      {model.window?.kind === 'mail' && <MailWindow model={model} actions={actions} words={words} />}
      {model.window?.kind === 'off' && <OffWindow model={model} row={model.window.row} actions={actions} words={words} />}
    </>
  )
}

/** It goes in some seconds, as it is: a change now would stop it. Undo stands above, for who wants to change something first. */
const onItsWay = (press: Press | null): boolean => press !== null && press.status !== 'REFUSED'

function OnItsWay({ press, busy, onUndo }: { readonly press: Press; readonly busy: boolean; readonly onUndo?: () => void }) {
  const t = useT('finance-desk')
  const f = useT('finance')
  if (press.status === 'REFUSED') {
    const why = press.problems[0] ? pressProblemOf(press.problems[0]) : null
    return <Banner tone="danger" title={t('front.notGone')}>{why ? (why.from === 'finance' ? f(why.key, why.params) : t(why.key)) : null}</Banner>
  }
  return (
    <Banner
      tone="info"
      title={t(press.late ? 'press.late' : 'front.going', { number: press.number ?? '—' })}
      action={
        press.mayUndo && onUndo ? (
          <Button size="sm" disabled={busy} onClick={onUndo}>
            {t('undo.go')}
          </Button>
        ) : undefined
      }
    />
  )
}

function BeforeCard({ model, actions, precheck }: { readonly model: FrontModel; readonly actions?: FrontActions; readonly precheck?: ReactNode }) {
  const t = useT('finance-desk')
  const f = useT('finance')
  const { invoice, prefix, can } = model
  const linkOf = (fix: CheckRow['fix']) => fixLink(fix, { prefix, partyId: invoice.buyerPartyId, companyId: invoice.companyId, draft: null, can })
  return (
    <Card header={t('front.before')} headingLevel={2} className="fw-ivf-card">
      {!model.checksRead ? (
        <p className="fw-fin-hint" role="status">
          <Spinner size={14} /> {t('side.reading')}
        </p>
      ) : (
        <ul className="fw-ivf-checks">
          {model.checks.map((row) => {
            const link = linkOf(row.fix)
            return (
              <li key={row.key} className={`is-${row.state}${row.fix === 'late' ? ' is-long' : ''}`}>
                {row.state === 'ok' ? <Check size={16} aria-hidden /> : row.state === 'warning' ? <AlertTriangle size={16} aria-hidden /> : <CircleAlert size={16} aria-hidden />}
                <span>{row.words.from === 'finance' ? f(row.words.key, row.words.params) : t(row.words.key, row.words.params)}</span>
                {row.state !== 'ok' &&
                  (link ? (
                    <a className="fw-fin-link" href={link.href}>
                      {t(link.key)}
                    </a>
                  ) : (row.fix === 'lines' || row.fix === 'text') && can.manageInvoices ? (
                    <Button size="sm" onClick={row.fix === 'lines' ? actions?.onEdit : actions?.onWords}>
                      {t(row.fix === 'lines' ? 'front.lines' : 'front.wordsFix')}
                    </Button>
                  ) : row.fix === 'late' && can.manageInvoices && actions?.onNormalNow ? (
                    <Button size="sm" variant="primary" disabled={model.busy !== null} onClick={actions.onNormalNow}>
                      {t('front.normalNow')}
                    </Button>
                  ) : null)}
              </li>
            )
          })}
          {model.pricesUnread && (
            <li className="is-warning">
              <AlertTriangle size={16} aria-hidden />
              <span>{t('front.theirPriceUnread')}</span>
            </li>
          )}
          {model.theirPrices.map((row) => (
            <li key={row.lineId} className="is-warning">
              <AlertTriangle size={16} aria-hidden />
              <span>{t('front.theirPrice', { what: row.label, theirs: row.theirs, ours: row.ours })}</span>
              {model.related?.orders[0] && (
                <a className="fw-fin-link" href={`${prefix}/sales/orders/${model.related.orders[0].id}?tab=money`}>
                  {t('front.look')}
                </a>
              )}
            </li>
          ))}
          {model.checks.every((row) => row.state === 'ok') && <li className="is-ok"><Check size={16} aria-hidden /> <b>{t('front.ready')}</b></li>}
        </ul>
      )}
      {precheck}
    </Card>
  )
}

const LANGUAGES = ['it', 'en', 'de', 'fr', 'es'] as const
function DraftMoney({ model, actions }: { readonly model: FrontModel; readonly actions?: FrontActions }) {
  const t = useT('finance-desk')
  const locale = useLocale()
  const { invoice, related, language, can, prefix } = model
  const order = related?.orders[0] ?? null
  const ddt = related?.ddts[0] ?? null
  const deposit = invoice.lines.filter((line) => line.kind === 'DEPOSIT_DEDUCTION').reduce((sum, line) => sum + Math.abs(line.grossAmount ?? line.netAmount ?? 0), 0)
  const day = (value: string) => formatDate(dayInstant(value), { locale })
  const credit = invoice.docType === 'TD04'
  return (
    <Card header={t('front.money')} headingLevel={2} className="fw-ivf-card">
      <div className="fw-fin-two">
        {!credit && (
          <Field label={t('front.payBy')}>
            <DateField whenLeft value={dueDateOf(invoice) ?? ''} disabled={!can.manageInvoices || model.busy !== null || onItsWay(model.waiting)} onChange={(next) => actions?.onDue?.(next)} />
          </Field>
        )}
        {language && (
          <Field label={t('front.language')}>
            <Select value={language.code} disabled={!can.manageInvoices || model.busy !== null || onItsWay(model.waiting)} onChange={(event) => actions?.onLanguage?.(event.target.value)}>
              {[...new Set([language.code, ...LANGUAGES])].map((code) => (
                <option key={code} value={code}>
                  {(LANGUAGES as readonly string[]).includes(code) ? t(`front.languages.${code}`) : code}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </div>
      <dl className="fw-ivf-facts">
        {order && (
          <div>
            <dt>{t('front.order')}</dt>
            <dd>{can.viewOrders ? <Link className="fw-fin-link" href={`${prefix}/sales/orders/${order.id}`}>{order.number}</Link> : order.number}</dd>
          </div>
        )}
        {ddt && (
          <div>
            <dt>{t('front.left')}</dt>
            <dd>
              {day(ddt.date)} · {ddt.number}
            </dd>
          </div>
        )}
        {!credit && can.price && (
          <div>
            <dt>{t('front.deposit')}</dt>
            <dd>{deposit > 0 ? `− ${money(deposit, invoice.currency, locale)}` : t('front.none')}</dd>
          </div>
        )}
      </dl>
    </Card>
  )
}

const TONE = { done: 'success', now: 'info', next: 'neutral', bad: 'danger' } as const
function Happened({ model }: { readonly model: FrontModel }) {
  const t = useT('finance-desk')
  const locale = useLocale()
  return (
    <Card header={t('front.happened')} headingLevel={2}>
      <Timeline
        label={t('front.happened')}
        steps={model.happened.map((row) => ({
          key: row.key,
          label: t(row.words.key, row.words.params),
          tone: TONE[row.state],
          // The day and hour in words of the page; a ring for what has not happened.
          at: row.state === 'next' ? null : (row.at ?? ''),
          when: row.at ? `${formatDate(row.at, { locale })} ${formatTime(row.at, { locale })}` : row.day ? t('front.until', { day: formatDate(dayInstant(row.day), { locale }) }) : ' ',
          detail: row.by ?? undefined,
        }))}
      />
      {model.happened.some((row) => row.key === 'wait' && row.state === 'bad') && model.mayRemind && (
        <p className="fw-ivf-remind">
          <a className="fw-fin-link" href={`${model.prefix}/finance/invoices?pick=${encodeURIComponent(`late|${model.invoice.id}`)}`}>
            {t('front.remind')}
          </a>
        </p>
      )}
    </Card>
  )
}

function Money({ model, actions }: { readonly model: FrontModel; readonly actions?: FrontActions }) {
  const t = useT('finance-desk')
  const f = useT('finance')
  const locale = useLocale()
  const { invoice, can } = model
  if (!can.price) return null
  const m = (value: number | undefined) => money(value, invoice.currency, locale)
  const payable = PAYABLE.includes(invoice.docType)
  const open = (invoice.openAmount ?? 0) > 0
  return (
    <Card header={t('front.money')} headingLevel={2} className="fw-ivf-card">
      <dl className="fw-ivf-facts">
        <div>
          <dt>{t('side.total')}</dt>
          <dd>{m(invoice.grossTotal)}</dd>
        </div>
        {(invoice.creditedAmount ?? 0) > 0 && (
          <div>
            <dt>{t('front.credited')}</dt>
            <dd>− {m(invoice.creditedAmount)}</dd>
          </div>
        )}
        {model.cameIn.map((row) => (
          <div key={row.allocationId}>
            <dt>{t('front.cameIn', { day: formatDate(dayInstant(row.day), { locale }) })}</dt>
            <dd>
              − {m(row.amount)}{' '}
              {model.mayRemoveMoney && (
                <Button size="sm" variant="link" inline onClick={() => actions?.onOpen?.({ kind: 'off', row })}>
                  {t('front.takeBack')}
                </Button>
              )}
            </dd>
          </div>
        ))}
        {(invoice.writtenOffAmount ?? 0) > 0 && (
          <div>
            <dt>{t('front.writtenOff')}</dt>
            <dd>− {m(invoice.writtenOffAmount)}</dd>
          </div>
        )}
        {payable && (
          <div className="is-sum">
            <dt>{t('front.open')}</dt>
            <dd>{m(invoice.openAmount)}</dd>
          </div>
        )}
      </dl>
      {invoice.docType === 'TD02' && <p className="fw-fin-hint">{f('money.td02PaidBy')}</p>}
      {payable && open && can.recordPayments && (
        <span>
          <Button onClick={actions?.onMoney}>
            <Banknote size={14} aria-hidden /> {t('late.money')}
          </Button>
        </span>
      )}
    </Card>
  )
}

function Wrong({ model, actions }: { readonly model: FrontModel; readonly actions?: FrontActions }) {
  const t = useT('finance-desk')
  const f = useT('finance')
  const { invoice, can } = model
  const credit = creditHeld(invoice, can)
  const say = (title: string, line: string) => (
    <span className="fw-ivd-what">
      <b>{title}</b>
      <span className="fw-fin-hint">{line}</span>
    </span>
  )
  return (
    <Card header={t('front.wrong')} headingLevel={2}>
      <div className="fw-ivf-doors">
        {invoice.status === 'REJECTED' && can.issueInvoices && <PressableRow leading={<Pencil size={16} aria-hidden />} onClick={() => actions?.onFix?.()} label={say(t('refused.go'), t('refused.keeps'))} />}
        {invoice.docType !== 'TD04' && (credit ? <p className="fw-fin-hint">{f(credit.key)}</p> : <PressableRow leading={<RotateCcw size={16} aria-hidden />} onClick={() => actions?.onGiveBack?.()} label={say(t('front.give'), t('front.giveLine'))} />)}
        {actions?.onDebit && <PressableRow leading={<Plus size={16} aria-hidden />} onClick={actions.onDebit} label={say(t('front.more'), t('front.moreLine'))} />}
        <PressableRow leading={<Send size={16} aria-hidden />} onClick={() => actions?.onOpen?.({ kind: 'mail' })} label={model.mail && model.mail.sent.length === 0 ? say(t('front.sendIt'), t('front.sendItLine')) : say(t('front.again'), t('front.againLine'))} />
      </div>
    </Card>
  )
}

function MailWindow({ model, actions, words }: { readonly model: FrontModel; readonly actions?: FrontActions; readonly words: (phrase: Phrase) => string }) {
  const t = useT('finance-desk')
  const [to, setTo] = useState('')
  const [message, setMessage] = useState('')
  const { mail } = model
  const noPrices = model.noPrices ?? null
  const people = offered(mail?.contacts ?? [], noPrices)
  const contact = people.find((entry) => entry.reader.id === to)?.reader ?? mail?.contacts[0] ?? null
  const held = noPricesFor(noPrices, { contactId: contact?.id }) ?? (mail && mail.contacts.length === 0 ? (noPrices?.people[0] ?? null) : null)
  const close = () => actions?.onOpen?.(null)
  return (
    <Modal
      open
      onClose={close}
      title={t(mail && mail.sent.length === 0 ? 'front.sendIt' : 'front.again')}
      size="sm"
      footer={
        <>
          <Button onClick={close}>{t('front.close')}</Button>
          {mail?.maySend && contact ? (
            <Button variant="primary" heldReason={held ? t('held.noPrices') : null} disabled={model.busy !== null} aria-busy={model.busy === 'mail' || undefined} onClick={() => actions?.onMail?.(contact.id, message)}>
              <Send size={14} aria-hidden /> {t('unsent.send', { name: contact.name })}
            </Button>
          ) : (
            <Button variant="primary" disabled={model.busy !== null} onClick={actions?.onCopy}>
              <Copy size={14} aria-hidden /> {t(model.link ? 'unsent.copied' : 'unsent.copy')}
            </Button>
          )}
        </>
      }
    >
      <div className="fw-fin-stack">
        {model.problem && <Banner tone="danger" title={words(model.problem)} />}
        {!mail ? (
          <p className="fw-fin-hint" role="status">
            <Spinner size={14} /> {t('side.reading')}
          </p>
        ) : mail.maySend ? (
          <>
            <Field label={t('mail.who')}>
              <WhoSelect people={people} value={contact?.id ?? ''} size={undefined} onPick={setTo} />
            </Field>
            {held && noPrices && <NoPricesStop person={held} noPrices={noPrices} others={mail.contacts} onPick={setTo} />}
            <Field label={t('front.message')}>
              <Textarea rows={3} maxLength={1000} value={message} onChange={(event) => setMessage(event.target.value)} />
            </Field>
          </>
        ) : (
          <>
            {/* Why, once: the line about the person says it better than the state of the mail. */}
            {held && noPrices ? <NoPricesStop person={held} noPrices={noPrices} others={[]} /> : <Banner tone="warning" title={t(mailProblemKey(mail.problem))} />}
          </>
        )}
        <PaperWays link={model.link} busy={model.busy} onCopy={mail?.maySend ? actions?.onCopy : undefined} onDownload={actions?.onDownload} onWhatsApp={actions?.onWhatsApp} />
      </div>
    </Modal>
  )
}

function OffWindow({ model, row, actions, words }: { readonly model: FrontModel; readonly row: CameIn; readonly actions?: FrontActions; readonly words: (phrase: Phrase) => string }) {
  const t = useT('finance-desk')
  const locale = useLocale()
  const [why, setWhy] = useState('')
  const close = () => actions?.onOpen?.(null)
  return (
    <Modal
      open
      onClose={close}
      title={t('front.off.title')}
      size="sm"
      footer={
        <>
          <Button onClick={close}>{t('front.close')}</Button>
          <Button variant="primary" disabled={model.busy !== null} aria-busy={model.busy === 'off' || undefined} onClick={() => actions?.onTakeOff?.(row, why.trim() || t('front.off.noWord'))}>
            <RotateCcw size={14} aria-hidden /> {t('front.off.go')}
          </Button>
        </>
      }
    >
      <div className="fw-fin-stack">
        {model.problem && <Banner tone="danger" title={words(model.problem)} />}
        <p>{t('front.off.body', { amount: money(row.amount, model.invoice.currency, locale), number: model.invoice.number ?? '—' })}</p>
        <Field label={t('front.off.why')}>
          <Textarea rows={2} maxLength={500} value={why} onChange={(event) => setWhy(event.target.value)} />
        </Field>
      </div>
    </Modal>
  )
}
