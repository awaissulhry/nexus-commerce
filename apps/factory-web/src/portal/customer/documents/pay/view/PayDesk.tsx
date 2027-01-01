'use client'

import { useState } from 'react'
import { Banknote, CalendarDays, Check, ChevronRight, CircleCheck, Clock, CreditCard, Ellipsis, FileText, Hourglass, MessageCircle, Undo2 } from 'lucide-react'
import { Banner, EmptyState, Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, Checkbox, Skeleton, Spinner } from '@nexus/ui/primitives'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import { dueWords, isLive, type PayRow } from '../../model'
import { useDocumentWords } from '../../words'
import { isOwed, isTold, type DeskSums, type Transfer } from '../desk'
import { PayFacts } from './PayFacts'
import { FootWaits } from '../../../../shell/FootWaits'
import '../pay-desk.css'

/**
 * "To pay": what the customer owes, each paper in its own line with a tick; beside it where to pay what is ticked (the account the paper
 * says, the sum, the words for the transfer, each to copy) and "I paid it". On a phone the sum and "Pay…" stand at the foot, the account
 * opens over the page. What was told waits under its own title, with its way back. Draws its model; sends nothing.
 */
export interface PayDeskModel {
  readonly state: 'loading' | 'error' | 'ready'
  readonly rows: readonly PayRow[]
  readonly ticked: readonly string[]
  readonly papers: number
  readonly late: number
  readonly sums: readonly DeskSums[]
  readonly transfers: readonly Transfer[]
  /** Today in the site's zone (YYYY-MM-DD). */
  readonly today: string
  /** This person may tell the factory that it paid; else why not, in words. */
  readonly tellHeld: string | null
  readonly telling: boolean
  /** The ticked paper that can be paid by card now (one at a time); null: no card here. */
  readonly card: PayRow | null
  /** Why no file opens now, in words; the row whose file opens. */
  readonly fileHeld: string | null
  readonly busy: string | null
  readonly takingBack: string | null
  readonly askHref: (row: PayRow) => string | null
}

export interface PayDeskActions {
  onTick?: (key: string) => void
  onTell?: (rows: readonly PayRow[]) => void
  onTakeBack?: (row: PayRow) => void
  onCard?: (row: PayRow) => void
  onFile?: (row: PayRow, fileId: string, contentType: string) => void
  onCopy?: (text: string) => void
  onChat?: () => void
  /** "I paid it" for an invoice of no order: opens the chat with these words copied. Not given: this person does not read the chat. */
  readonly onChatPaid?: (message: string) => void
  onRetry?: () => void
}

export function PayDesk({ model, actions }: { readonly model: PayDeskModel; readonly actions?: PayDeskActions }) {
  const { t, money, day } = useDocumentWords()
  const [open, setOpen] = useState(false)
  if (model.state === 'loading')
    return (
      <div className="fw-pdesk" role="status" aria-label={t('state.loading')}>
        <FootWaits />
        <Skeleton height={76} />
        <Skeleton height={220} />
      </div>
    )
  if (model.state === 'error')
    return <EmptyState title={t('pay.failed')} description={t('pay.failedBody')} action={<Button size="sm" onClick={() => actions?.onRetry?.()}>{t('state.retry')}</Button>} />
  const told = model.rows.filter(isTold)
  const owed = model.rows.filter((row) => !isTold(row))
  if (model.rows.length === 0) return <EmptyState icon={<CircleCheck size={24} aria-hidden />} title={t('desk.nothing')} description={t('desk.nothingBody')} />
  const count = model.transfers.reduce((sum, transfer) => sum + transfer.rows.length, 0)
  const total = model.transfers.map((transfer) => money(transfer.amount, transfer.currency)).join(' + ')
  const panel = (inSheet: boolean) => <PayPanel model={model} actions={actions} onDone={() => (inSheet ? setOpen(false) : undefined)} />
  return (
    <section className="fw-pdesk" aria-label={t('desk.label')}>
      <Figures model={model} />
      <div className="fw-pdesk-desk">
        <div className="fw-pdesk-lists">
          {owed.length > 0 ? (
            <ul className="fw-pdesk-list" aria-label={t('desk.owed')}>
              {owed.map((row) => (
                <OwedRow key={row.key} row={row} model={model} actions={actions} />
              ))}
            </ul>
          ) : (
            <p className="fw-pdesk-calm">
              <CircleCheck size={18} aria-hidden /> {t('desk.allTold')}
            </p>
          )}
          {told.length > 0 ? (
            <div className="fw-pdesk-told">
              <h3>
                <Hourglass size={16} aria-hidden /> {t('desk.told')} <small>{t('desk.toldLine')}</small>
              </h3>
              <ul className="fw-pdesk-list">
                {told.map((row) => (
                  <li key={row.key} className="fw-pdesk-row">
                    <Name row={row} />
                    <span className="fw-pdesk-due">{t('desk.paidOn', { date: day(row.told!.paidOn) })}</span>
                    <b className="fw-pdesk-sum">{row.open === null ? '' : money(row.open, row.currency)}</b>
                    <span className="fw-pdesk-acts">
                      {row.told!.mayTakeBack ? (
                        <Button size="sm" heldReason={model.takingBack === row.key ? t('desk.working') : null} onClick={() => actions?.onTakeBack?.(row)}>
                          <Undo2 size={14} aria-hidden /> {t('desk.takeBack')}
                        </Button>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
        {owed.some(isOwed) ? <aside className="fw-pdesk-side" aria-label={t('desk.how')}>{panel(false)}</aside> : null}
      </div>
      {owed.some(isOwed) ? (
        <div className="fw-pdesk-foot">
          <span>
            <b>{count > 0 ? total : t('desk.none')}</b>
            <small>{t('desk.ticked', { count })}</small>
          </span>
          <Button variant="primary" heldReason={count === 0 ? t('desk.none') : null} onClick={() => setOpen(true)}>
            {t('desk.pay')} <ChevronRight size={16} aria-hidden />
          </Button>
        </div>
      ) : null}
      <Modal open={open && count > 0} sheet size="md" onClose={() => setOpen(false)} title={t('desk.payN', { count, sum: total })}>
        {panel(true)}
      </Modal>
    </section>
  )
}

function Figures({ model }: { readonly model: PayDeskModel }) {
  const { t, money, day } = useDocumentWords()
  const [first] = model.sums
  if (!first) return null
  const all = (pick: (sums: DeskSums) => number) => model.sums.filter((sums) => pick(sums) > 0).map((sums) => money(pick(sums), sums.currency)).join(' + ')
  const next = model.sums.flatMap((sums) => (sums.next ? [{ ...sums.next, currency: sums.currency }] : [])).sort((a, b) => a.day.localeCompare(b.day))[0]
  return (
    <div className="fw-pdesk-figs">
      <div className="fw-pdesk-fig" data-tone="orange">
        <Banknote size={18} aria-hidden />
        <b>{all((sums) => sums.open)}</b>
        <small>{t('desk.toPay', { count: model.papers })}</small>
      </div>
      {model.late > 0 ? (
        <div className="fw-pdesk-fig" data-tone="red">
          <Clock size={18} aria-hidden />
          <b>{all((sums) => sums.late)}</b>
          <small>{t('desk.late', { count: model.late })}</small>
        </div>
      ) : null}
      {next ? (
        <div className="fw-pdesk-fig" data-tone="blue">
          <CalendarDays size={18} aria-hidden />
          <b>{day(next.day)}</b>
          <small>{t('desk.next', { sum: money(next.amount, next.currency) })}</small>
        </div>
      ) : null}
    </div>
  )
}

/** "Invoice FT-118 · your order 9": what it is, then the customer's own orders it is of. */
function Name({ row }: { readonly row: PayRow }) {
  const { t, locale } = useDocumentWords()
  const orders = row.orders.map((order) => order.words[locale])
  return (
    <span className="fw-pdesk-name">
      <b>{row.target.kind === 'invoice' ? t('desk.invoice', { number: row.number }) : t('desk.deposit')}</b>
      {orders.length > 0 ? <small>{orders.join(' · ')}</small> : null}
    </span>
  )
}

function OwedRow({ row, model, actions }: { readonly row: PayRow; readonly model: PayDeskModel; readonly actions?: PayDeskActions | undefined }) {
  const { t, day, money, locale } = useDocumentWords()
  const due = dueWords(row, model.today)
  const may = isOwed(row)
  const name = row.target.kind === 'invoice' ? t('desk.invoice', { number: row.number }) : t('desk.depositOf', { order: row.orders[0]?.words[locale] ?? row.number })
  const ask = model.askHref(row)
  const more: MenuItemDef[] = [
    ...(row.xmlFileId ? [{ id: 'xml', label: t('desk.xml'), icon: <FileText size={16} aria-hidden />, ...(model.fileHeld ? { disabled: true, description: model.fileHeld } : { onSelect: () => actions?.onFile?.(row, row.xmlFileId!, 'application/xml') }) }] : []),
    ...(ask ? [{ id: 'ask', label: t('desk.ask'), icon: <MessageCircle size={16} aria-hidden />, href: ask }] : []),
  ]
  const partly = row.total !== null && row.open !== null && row.total !== row.open
  return (
    <li className={model.ticked.includes(row.key) && may ? 'fw-pdesk-row is-on' : 'fw-pdesk-row'}>
      <Checkbox aria-label={t('desk.tick', { name })} checked={may && model.ticked.includes(row.key)} disabled={!may} onChange={() => actions?.onTick?.(row.key)} />
      <Name row={row} />
      <span className={due.tone === 'danger' ? 'fw-pdesk-due is-late' : 'fw-pdesk-due'}>
        {isLive(row.payment?.status) ? t('pay.underWay') : t(due.key, { ...due.params, ...(due.params?.date ? { date: day(String(due.params.date)) } : {}) })}
      </span>
      <b className="fw-pdesk-sum">
        {row.open === null ? '' : money(row.open, row.currency)}
        {partly ? <small>{t('pay.ofTotal', { total: money(row.total!, row.currency) })}</small> : null}
      </b>
      <span className="fw-pdesk-acts">
        {row.pdfFileId ? (
          <Button size="sm" heldReason={model.fileHeld ?? (model.busy === row.key ? t('row.opening') : null)} aria-label={t('pay.pdfOf', { number: row.number })} onClick={() => actions?.onFile?.(row, row.pdfFileId!, 'application/pdf')}>
            <FileText size={14} aria-hidden /> PDF
          </Button>
        ) : null}
        {more.length > 0 ? <Menu align="right" label={<Ellipsis size={16} aria-hidden />} triggerProps={{ 'aria-label': t('desk.more', { name }) }} items={more} /> : null}
      </span>
    </li>
  )
}

/** What one transfer needs, and "I paid it". */
export function PayPanel({ model, actions, onDone }: { readonly model: PayDeskModel; readonly actions?: PayDeskActions | undefined; readonly onDone: () => void }) {
  const { t, money } = useDocumentWords()
  if (model.transfers.length === 0) return <p className="fw-pdesk-calm">{t('desk.tickFirst')}</p>
  const rows = model.transfers.flatMap((transfer) => transfer.rows)
  const tellable = rows.every((row) => row.mayTell)
  return (
    <div className="fw-pdesk-panel">
      {model.transfers.length > 1 ? <Banner tone="info" title={t('desk.apart', { count: model.transfers.length })} /> : null}
      {model.transfers.map((transfer) => (
        <div key={transfer.key} className="fw-pdesk-transfer">
          <h3>
            {t('desk.byTransfer')} <b>{money(transfer.amount, transfer.currency)}</b>
          </h3>
          {transfer.bank ? (
            <PayFacts bank={transfer.bank} reference={transfer.reference} onCopy={actions?.onCopy} />
          ) : (
            <div className="fw-pdesk-calm">
              <span>{t('desk.noAccount')}</span>
              {actions?.onChat ? (
                <Button size="sm" onClick={() => actions.onChat?.()}>
                  <MessageCircle size={14} aria-hidden /> {t('desk.askAccount')}
                </Button>
              ) : null}
            </div>
          )}
        </div>
      ))}
      {!tellable && actions?.onChatPaid && !model.tellHeld ? (
        // An invoice of no order: the factory hears of it in the chat, with the words ready.
        <>
          <Button
            variant="primary"
            className="fw-pay-tell"
            onClick={() => {
              actions.onChatPaid?.(t('desk.paidMessage', { papers: rows.map((row) => row.number).join(', ') }))
              onDone()
            }}
          >
            <MessageCircle size={16} aria-hidden /> {t('desk.tellInChat')}
          </Button>
          <p className="fw-pdesk-hint">{t('desk.tellInChatHint')}</p>
        </>
      ) : (
        <>
          <Button
            variant="primary"
            className="fw-pay-tell"
            heldReason={model.tellHeld ?? (model.telling ? t('desk.working') : !tellable ? t('desk.noOrder') : null)}
            onClick={() => {
              actions?.onTell?.(rows)
              onDone()
            }}
          >
            {model.telling ? <Spinner size={16} /> : <Check size={16} aria-hidden />} {t('desk.tell')}
          </Button>
          <p className="fw-pdesk-hint">{t('desk.tellHint')}</p>
        </>
      )}
      {model.card ? (
        <Button
          onClick={() => {
            onDone()
            actions?.onCard?.(model.card!)
          }}
        >
          <CreditCard size={16} aria-hidden /> {t('desk.card', { sum: money(model.card.open ?? 0, model.card.currency) })}
        </Button>
      ) : null}
    </div>
  )
}
