'use client'

import { useState, type HTMLAttributes, type ReactNode } from 'react'
import Link from 'next/link'
import { Check, Copy, FilePlus2, Landmark, MoreHorizontal, PackageX, TriangleAlert, UserPlus, X } from 'lucide-react'
import { Banner, Card, EmptyState, Field, Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, Checkbox, Input, Pill, Spinner } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../lib/i18n/format'
import { DateField, StepUpModal } from '../../../../../lib/i18n/ds-parts'
import { INTL_LOCALE } from '../../../../../lib/i18n/locales'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { SplitPane } from '../../../../../lib/split-pane/SplitPane'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { StepUpState } from '../../../_shared/hooks'
import { dayInstant, money } from '../../../_shared/model'
import { claimWords } from '../../../payables/claims/words'
import type { PayablesCan } from '../../../payables/model'
import { TakeBackWindow } from '../../came-in/view/TakeBackWindow'
import type { KeptRow, NewSupplierRow, NewSuppliers, PaidRow, ToPay, ToPayRow } from '../api'
import { oursWhy } from '../../from-file/model'
import { actOf, bankAsks, isLate, keptAsks, nothingThisWeek, partsOf, payable, refusedKey, STATE_TONE } from '../model'
import '../../../_shared/finance.css'
import '../to-pay.css'

export interface ToPayModel {
  readonly prefix: string
  readonly can: PayablesCan & { readonly account: boolean; readonly closeMonth: boolean }
  readonly today: string
  readonly list: { readonly value: ToPay | null; readonly problem: string | null }
  readonly pick: string | null
  /** The first invoices of suppliers nobody typed in yet. */
  readonly newcomers?: NewSuppliers | null
  readonly ticked: ReadonlySet<string>
  readonly day: string
  readonly words: string
  /** A credit note of a picked one is still open: pay it whole? null: nothing to ask. */
  readonly whole: boolean | null
  /** Claims the supplier said yes to: keep their sum back now, or pay all and take the credit note off when it is here. null: nothing to ask. */
  readonly lessClaims?: { readonly on: boolean; readonly sums: readonly { readonly currency: string; readonly amount: number }[]; readonly numbers: readonly string[] } | null
  /** The bank has a payment for a picked one already: this is another one. null: nothing to ask. */
  readonly bankOther?: boolean | null
  /** "It is this one" in a closed month: why it goes in all the same. */
  readonly bankLock?: { readonly id: string; readonly reason: string } | null
  /** The month of the day is closed softly: it goes in with a reason. */
  readonly lock: { readonly asked: boolean; readonly reason: string }
  readonly busy: string | null
  readonly refused: readonly { readonly number: string; readonly supplier: string; readonly code: string }[] | null
  readonly sums: readonly { readonly currency: string; readonly amount: number }[] | null
  readonly back: { readonly row: PaidRow; readonly lock: boolean } | null
  readonly stepUp: StepUpState
}
export interface ToPayActions {
  onPick?: (id: string | null) => void
  /** `ours`: the supplier of ours it is, or null: somebody else; left out: nobody was asked. */
  onAddSupplier?: (row: NewSupplierRow, ours?: string | null) => void
  /** Asks the tax office's service now for the invoices suppliers sent us. */
  onFetch?: () => void
  /** The computer's own window for files, at once. */
  onFromFile?: () => void
  onOpen?: (id: string) => void
  onTick?: (id: string) => void
  onTickAll?: (ids: readonly string[], on: boolean) => void
  onClear?: () => void
  onDay?: (day: string) => void
  onWords?: (words: string) => void
  onWhole?: (whole: boolean) => void
  onLessClaims?: (on: boolean) => void
  onKeptDone?: (row: KeptRow) => void
  onBankOther?: (other: boolean) => void
  onFromBank?: (row: ToPayRow, lockReason?: string) => void
  onBankLock?: (next: { id: string; reason: string } | null) => void
  onLockReason?: (reason: string) => void
  onPay?: () => void
  onCopy?: () => void
  onBack?: (row: PaidRow | null) => void
  onTakeBack?: (row: PaidRow, reason: string, lockReason: string) => void
  onRetry?: () => void
  onDismiss?: () => void
  onStepUpSubmit?: (code: string) => void
  onStepUpCancel?: () => void
}

/** What we must pay: this week, what is to look at first, later, and what was said paid lately. Fetches nothing. */
interface ToPayProps {
  readonly model: ToPayModel
  readonly actions?: ToPayActions
  readonly top?: ReactNode
  readonly side?: ReactNode | null
  /** Files let go anywhere on the page, and whether some hang over it now. */
  readonly drop?: Pick<HTMLAttributes<HTMLDivElement>, 'onDragOver' | 'onDragLeave' | 'onDrop'>
  readonly over?: boolean
  /** A window of the page (its files). */
  readonly above?: ReactNode
}

export function ToPayView(props: ToPayProps) {
  return (
    <WithMessages namespaces={['finance-money', 'finance-desk', 'finance', 'finance-payables', 'stock']}>
      <Page {...props} />
    </WithMessages>
  )
}

function Page({ model, actions, top, side, drop, over, above }: ToPayProps) {
  const t = useT('finance-money')
  const f = useT('finance')
  const locale = useLocale()
  const { can, list, prefix } = model
  const old = `${prefix}/finance/payables?show=all`
  const add: MenuItemDef[] = [
    { id: 'file', label: t('add.file'), description: t('add.fileNote'), onSelect: () => actions?.onFromFile?.() },
    { id: 'pdf', label: t('add.pdf'), description: t('add.pdfNote'), href: `${prefix}/finance/payables?new=1` },
    { id: 'new', label: model.busy === 'fetch' ? t('add.fetching') : t('add.fetch'), description: t('add.fetchNote'), disabled: model.busy !== null, onSelect: () => actions?.onFetch?.() },
  ]
  const more: MenuItemDef[] = [
    { id: 'all', label: t('more.all'), href: old },
    { id: 'week', label: t('more.week'), href: `${prefix}/finance/payables?proposal=new` },
    ...(can.manage ? [{ id: 'first', label: t('more.firstDay'), description: t('more.firstDayNote'), href: `${prefix}/finance/payables/first-day` }] : []),
    ...(can.closeMonth ? [{ id: 'month', label: t('more.month'), href: `${prefix}/finance/accounting?lock=1` }] : []),
  ]
  if (!can.view) return <div className="fw-fin">{top}<EmptyState title={t('pay.noRight')} /></div>
  const parts = list.value ? partsOf(list.value.rows) : []
  const body = (
    <div className="fw-mtp-list">
      {list.problem && <Banner tone="danger" title={f(list.problem)} action={<Button size="sm" onClick={actions?.onRetry}>{f('common.retry')}</Button>} />}
      {!list.value && !list.problem && (
        <p className="fw-fin-hint fw-mtp-pad" role="status">
          <Spinner size={14} /> {t('pay.reading')}
        </p>
      )}
      {list.value && (model.newcomers?.rows.length ?? 0) > 0 && <Newcomers of={model.newcomers!} model={model} actions={actions} />}
      {list.value && nothingThisWeek(list.value) && (model.newcomers?.rows.length ?? 0) === 0 && (
        <EmptyState title={t('pay.empty')} description={list.value.nextDue ? t('pay.emptyNext', { day: formatDate(dayInstant(list.value.nextDue), { locale }) }) : t('pay.emptyNone')} action={can.manage && !list.value.nextDue ? <Link className="fw-fin-link" href={`${model.prefix}/finance/payables/first-day`}>{t('more.firstDay')}</Link> : undefined} />
      )}
      {list.value && <KeptBack rows={list.value.kept.filter(keptAsks)} title={t('kept.title')} model={model} actions={actions} />}
      {parts.map((part) => {
        // What the bank has a payment for already is ticked by hand only.
        const tickable = can.pay ? part.rows.filter((row) => payable(row) && !bankAsks(row)) : []
        const on = tickable.filter((row) => model.ticked.has(row.id)).length
        return (
          <section key={part.id} aria-label={t(`part.${part.id}`)}>
            <div className="fw-mtp-part">
              {tickable.length > 0 && (
                <Checkbox checked={on === tickable.length} ref={(box) => { if (box) box.indeterminate = on > 0 && on < tickable.length }} aria-label={t('tick.all', { part: t(`part.${part.id}`) })} onChange={(event) => actions?.onTickAll?.(tickable.map((row) => row.id), event.target.checked)} />
              )}
              <h2>
                {t(`part.${part.id}`)} · {part.rows.length}
              </h2>
            </div>
            <ul className="fw-mtp-rows">
              {part.rows.map((row) => (
                <Row key={row.id} row={row} model={model} actions={actions} />
              ))}
            </ul>
          </section>
        )
      })}
      {list.value && <KeptBack rows={list.value.kept.filter((row) => !keptAsks(row))} title={t('kept.titleWaits')} model={model} actions={actions} />}
      {list.value && list.value.credits > 0 && (
        <p className="fw-fin-hint fw-mtp-pad">
          <Link className="fw-fin-link" href={old}>
            {t('pay.credits', { count: list.value.credits })}
          </Link>
        </p>
      )}
      {list.value && list.value.paid.length > 0 && <Paid rows={list.value.paid} model={model} actions={actions} />}
      {model.ticked.size > 0 && <Bar model={model} actions={actions} />}
    </div>
  )
  return (
    <div className={over ? 'fw-fin fw-mtp fw-iff-over' : 'fw-fin fw-mtp'} {...drop}>
      {top}
      {model.refused && (
        <Banner tone="warning" title={t('pay.refused', { count: model.refused.length })} action={<Button size="sm" variant="quiet" onClick={actions?.onDismiss}>{f('common.dismiss')}</Button>}>
          <ul className="fw-fin-list">
            {model.refused.map((entry) => (
              <li key={`${entry.supplier}-${entry.number}`}>
                {entry.supplier} · {entry.number}: {t(refusedKey(entry.code))}
              </li>
            ))}
          </ul>
        </Banner>
      )}
      <Card className="fw-mtp-card" padded={false}>
        <div className="fw-mtp-tools">
          {can.manage && (
            <Menu label={<><FilePlus2 size={14} aria-hidden /> {t('add.label')}</>} align="right" items={add} />
          )}
          <Menu label={<MoreHorizontal size={16} aria-hidden />} align="right" triggerProps={{ 'aria-label': t('more.label') }} items={more} />
        </div>
        <SplitPane list={body} pane={side ?? null} labels={{ pane: t('look.title'), close: t('look.back') }} />
      </Card>
      {model.back && <TakeBackWindow key={model.back.row.id} kind="supplier" title={t('back.titleSupplier', { number: model.back.row.number, supplier: model.back.row.supplier.name })} what={[t('back.whatSupplier'), ...(model.back.row.byBank ? [t('back.whatBank')] : [])]} lock={model.back.lock} busy={model.busy === 'back'} problem={null} onGo={(reason, lockReason) => actions?.onTakeBack?.(model.back!.row, reason, lockReason)} onClose={() => actions?.onBack?.(null)} />}
      {above}
      <StepUpModal open={model.stepUp.open} title={f('stepUp.title')} sentence={model.stepUp.sentence ? t(model.stepUp.sentence) : ''} busy={model.stepUp.busy} error={model.stepUp.problem ? f(model.stepUp.problem) : null} onSubmit={(code) => actions?.onStepUpSubmit?.(code)} onClose={() => actions?.onStepUpCancel?.()} confirmLabel={f('stepUp.confirm')} />
    </div>
  )
}

/** Invoices the tax office handed over whose sender is no supplier of ours yet: who is it, and one press that adds them and brings it in. */
function Newcomers({ of, model, actions }: { readonly of: NewSuppliers; readonly model: ToPayModel; readonly actions?: ToPayActions }) {
  const t = useT('finance-money')
  const locale = useLocale()
  const day = (value: string) => formatDate(dayInstant(value), { locale })
  return (
    <section aria-label={t('new.title')}>
      <div className="fw-mtp-part">
        <h2>
          {t('new.title')} · {of.rows.length}
        </h2>
      </div>
      <ul className="fw-mtp-rows">
        {of.rows.map((row) => (
          <li key={row.itemId} className="fw-mtp-row is-new">
            <span className="fw-mtp-tick" />
            <span className="fw-mtp-who">
              <span className="fw-mtp-newname">
                <b>{row.sender?.name ?? t('new.noName')}</b> <Pill tone="warning">{t(row.maybe ? 'ours.maybe' : 'new.who')}</Pill>
              </span>
              <span className="fw-fin-hint fw-mtp-for">
                {[...row.invoices.map((invoice) => t(invoice.kind === 'CREDIT_NOTE' ? 'new.credit' : 'new.invoice', { number: invoice.number, day: day(invoice.day) })), row.sender?.taxNumber, t('new.came', { day: day(row.receivedOn) })].filter(Boolean).join(' · ')}
              </span>
              {row.known && <span className="fw-fin-hint">{t('new.known', { name: row.known.name })}</span>}
              {row.maybe && (
                <span className="fw-fin-hint">
                  <b>{t('ours.ask', { name: row.maybe.name })}</b> {t(oursWhy(row, row.maybe).key, oursWhy(row, row.maybe).params)} {row.maybe.may ? t('ours.thenForGood', { number: row.sender?.taxNumber ?? '' }) : t('ours.notYou')}
                </span>
              )}
              {row.sender && !of.may && <span className="fw-fin-hint">{of.who.length > 0 ? t('new.ask', { names: new Intl.ListFormat(locale, { type: 'disjunction' }).format(of.who.slice(0, 3)) }) : t('new.askNobody')}</span>}
            </span>
            {row.invoices.some((invoice) => invoice.amount !== undefined) && <b className="fw-mtp-amount">{row.invoices.map((invoice) => (invoice.amount === undefined ? '—' : money(invoice.amount, invoice.currency, locale))).join(' + ')}</b>}
            <span className="fw-mtp-act">
              {!row.sender ? (
                <Link className="fw-fin-link" href={`${model.prefix}/finance/payables?show=all#fw-sdi-inbox`}>
                  {t('new.unread')}
                </Link>
              ) : (
                of.may && (
                  <>
                    {row.maybe?.may && (
                      <Button size="sm" variant={row.maybe.sure ? 'primary' : undefined} heldReason={model.busy ? t('pay.busy') : null} aria-busy={model.busy === `new:${row.itemId}` || undefined} onClick={() => actions?.onAddSupplier?.(row, row.maybe!.id)}>
                        {t('ours.yes')}
                      </Button>
                    )}
                    <Button size="sm" variant={row.maybe && !row.maybe.may ? 'quiet' : undefined} heldReason={model.busy ? t('pay.busy') : null} aria-busy={(!row.maybe && model.busy === `new:${row.itemId}`) || undefined} onClick={() => (row.maybe ? actions?.onAddSupplier?.(row, null) : actions?.onAddSupplier?.(row))}>
                      {row.maybe ? t('ours.no') : <><UserPlus size={14} aria-hidden /> {t(row.known ? 'new.addKnown' : 'new.add')}</>}
                    </Button>
                  </>
                )
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Kept back for a claim when an invoice was paid, and still open: what it is, and one press once the money moved. */
function KeptBack({ rows, title, model, actions }: { readonly rows: readonly KeptRow[]; readonly title: string; readonly model: ToPayModel; readonly actions?: ToPayActions }) {
  const t = useT('finance-money')
  const locale = useLocale()
  if (rows.length === 0) return null
  return (
    <section aria-label={title}>
      <div className="fw-mtp-part">
        <h2>
          {title} · {rows.length}
        </h2>
      </div>
      <ul className="fw-mtp-rows">
        {rows.map((row) => {
          const facts = { claim: row.claim.number, invoice: row.invoice.number, credit: row.credit?.number ?? '', day: formatDate(dayInstant(row.since), { locale }) }
          return (
            <li key={row.claim.id} className="fw-mtp-row is-kept">
              <span className="fw-mtp-tick" />
              <span className="fw-mtp-who">
                <b className="fw-fin-ellipsis">{row.supplier.name}</b>
                <span className="fw-mtp-for">{t(`kept.${row.state}`, facts)}</span>
                <span className="fw-fin-hint fw-mtp-for">
                  {row.amount === undefined ? t('kept.sincePlain', facts) : t('kept.since', { ...facts, amount: money(row.amount, row.currency, locale) })}{' · '}
                  <Link className="fw-fin-link" href={`${model.prefix}/purchasing/claims/${row.claim.id}`}>
                    {row.claim.number}
                  </Link>
                  {' · '}
                  <Link className="fw-fin-link" href={`${model.prefix}/finance/payables/${row.invoice.id}`}>
                    {t('row.number', { number: row.invoice.number })}
                  </Link>
                </span>
              </span>
              {row.open !== undefined && <b className="fw-mtp-amount">{money(row.open, row.currency, locale)}</b>}
              <span className="fw-mtp-act">
                {row.state === 'CREDIT_WAITS' && row.credit ? (
                  <Link className="fw-fin-link" href={`${model.prefix}/finance/payables/${row.credit.id}`}>
                    {t('kept.openCredit', { number: row.credit.number })}
                  </Link>
                ) : (
                  model.can.pay && (
                    <Button size="sm" variant={keptAsks(row) ? undefined : 'quiet'} heldReason={model.busy ? t('pay.busy') : null} aria-busy={model.busy === `kept:${row.claim.id}` || undefined} onClick={() => actions?.onKeptDone?.(row)}>
                      <Check size={14} aria-hidden /> {t(row.state === 'MORE' ? 'kept.cameIn' : row.state === 'WAITS' ? 'kept.paidAfterAll' : 'kept.paid')}
                    </Button>
                  )
                )}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

const orderHref = (prefix: string, order: ToPayRow['orders'][number]) => (order.kind === 'PURCHASE' ? `${prefix}/purchasing/orders/${order.id}` : `${prefix}/purchasing/subcontract/${order.id}`)

function Row({ row, model, actions }: { readonly row: ToPayRow; readonly model: ToPayModel; readonly actions?: ToPayActions }) {
  const t = useT('finance-money')
  const locale = useLocale()
  const act = actOf(row, model.can)
  const late = isLate(row, model.today)
  const ticked = model.ticked.has(row.id)
  const said = row.state === 'RIGHT' && row.yes?.name ? t('state.RIGHT_BY', { name: row.yes.name }) : row.state === 'DIFFERENT' && row.difference ? t(row.difference > 0 ? 'state.MORE' : 'state.LESS', { amount: money(Math.abs(row.difference), row.currency, locale) }) : row.state === 'SECOND_YES' && row.yes?.name ? t('state.SECOND_YES_AFTER', { name: row.yes.name }) : t(`state.${row.state}`)
  return (
    <li className={['fw-mtp-row', ticked ? 'is-on' : '', model.pick === row.id ? 'is-open' : ''].filter(Boolean).join(' ')}>
      <span className="fw-mtp-tick">{model.can.pay && payable(row) && <Checkbox checked={ticked} aria-label={t('tick.one', { supplier: row.supplier.name, number: row.number })} onChange={() => actions?.onTick?.(row.id)} />}</span>
      <span className="fw-mtp-who">
        <b className="fw-fin-ellipsis">{row.supplier.name}</b>
        <span className="fw-fin-hint fw-mtp-for">
          {t('row.number', { number: row.number })}
          {row.what && ` · ${row.what}`}
          {row.orders.map((order) => (
            <span key={order.id}>
              {' · '}
              <Link className="fw-fin-link" href={orderHref(model.prefix, order)}>
                {order.number}
              </Link>
            </span>
          ))}
          {row.orders.length === 0 && ` · ${t(row.fromBefore ? 'row.fromBefore' : 'row.noOrder')}`}
          {row.inList && (
            <>
              {' · '}
              {row.inList.approved ? (
                <Link className="fw-fin-link" href={`${model.prefix}/finance/payables?proposal=${row.inList.id}`}>
                  {t('row.inApprovedList')}
                </Link>
              ) : (
                t('row.inList')
              )}
            </>
          )}
          {row.creditNotes.map((credit) => (
            <span key={credit.id}>
              {' · '}
              {credit.named === false || (credit.currency && credit.currency !== row.currency) ? (
                // It comes off nothing: its own page says which invoice it is for.
                <Link className="fw-fin-link" href={`${model.prefix}/finance/payables/${credit.id}`}>
                  {credit.named === false ? t('row.creditNameless', { number: credit.number }) : t('row.creditOther', { number: credit.number, currency: credit.currency! })}
                </Link>
              ) : credit.amount === undefined || row.amount === undefined ? (
                t(credit.hasYes ? 'row.creditPlain' : 'row.creditWaits', { number: credit.number })
              ) : (
                t(credit.hasYes ? 'row.credit' : 'row.creditWaitsOf', { number: credit.number, amount: money(credit.amount, row.currency, locale), whole: money(row.amount, row.currency, locale) })
              )}
            </span>
          ))}
        </span>
        {row.claims.map((claim) => (
          <span key={claim.id} className="fw-mtp-bank-line">
            <PackageX size={14} aria-hidden /> {claimWords(claim, row.currency, locale, t)}
            {claim.creditHere && claim.status === 'ACCEPTED' && (
              <>
                {' '}
                <Link className="fw-fin-link" href={`${model.prefix}/finance/payables/${claim.creditHere.id}`}>
                  {t('claims.creditHere', { number: claim.creditHere.number })}
                </Link>
              </>
            )}
          </span>
        ))}
        {row.taxOffice && <TaxOfficeSays row={row} says={row.taxOffice} prefix={model.prefix} />}
        {row.bankSays && <BankSays row={row} says={row.bankSays} model={model} actions={actions} />}
      </span>
      {row.transfer !== undefined && <b className="fw-mtp-amount">{money(row.transfer, row.currency, locale)}</b>}
      <span className={late ? 'fw-mtp-due is-late' : 'fw-mtp-due'}>{row.dueDate ? <>{formatDate(dayInstant(row.dueDate), { locale })}{late && <span className="fw-fin-hint">{t('row.late')}</span>}</> : t('row.noDay')}</span>
      <span className="fw-mtp-state">
        <Pill tone={STATE_TONE[row.state]}>{said}</Pill>
        {(row.state === 'SAY_YES' || row.state === 'SECOND_YES') && row.mine && <span className="fw-fin-hint">{t('row.mine')}</span>}
      </span>
      <span className="fw-mtp-act">
        {act && (
          <Button size="sm" onClick={() => actions?.onPick?.(row.id)}>
            {t(`act.${act}`)}
          </Button>
        )}
        <Menu label={<MoreHorizontal size={16} aria-hidden />} align="right" triggerProps={{ 'aria-label': t('row.menu', { number: row.number }) }} items={[...(act ? [] : [{ id: 'look', label: t('act.LOOK'), onSelect: () => actions?.onPick?.(row.id) }]), { id: 'open', label: t('row.open'), onSelect: () => actions?.onOpen?.(row.id) }]} />
      </span>
    </li>
  )
}

/** It came from a file, and the tax office's own copy says something else: which one counts, and what to do. */
function TaxOfficeSays({ row, says, prefix }: { readonly row: ToPayRow; readonly says: NonNullable<ToPayRow['taxOffice']>; readonly prefix: string }) {
  const t = useT('finance-money')
  const locale = useLocale()
  return (
    <span className="fw-mtp-bank fw-mtp-other" role="alert">
      <span className="fw-mtp-bank-line">
        <TriangleAlert size={14} aria-hidden /> {says.why === 'OTHER_SUM' && says.amount !== undefined ? t('other.OTHER_SUM', { amount: money(says.amount, says.currency, locale) }) : t(says.why === 'OTHER_SUM' ? 'other.OTHER_SUM_NO_SUM' : 'other.OTHER_ACCOUNT')} {t('other.what')}
      </span>
      <Link className="fw-fin-link" href={`${prefix}/finance/payables/${row.id}`}>
        {t('other.open')}
      </Link>
    </span>
  )
}

/** The bank has a payment for it already: which one, and one press that says it. */
function BankSays({ row, says, model, actions }: { readonly row: ToPayRow; readonly says: NonNullable<ToPayRow['bankSays']>; readonly model: ToPayModel; readonly actions?: ToPayActions }) {
  const t = useT('finance-money')
  const locale = useLocale()
  const lock = model.bankLock?.id === row.id ? model.bankLock : null
  const facts = { day: formatDate(dayInstant(says.day), { locale }), amount: says.amount === undefined ? '' : money(says.amount, row.currency, locale) }
  // Another amount, and exactly the invoice less what a claim asks: the bank paid it so.
  const less = says.fits ? [] : row.claims.filter((claim) => says.less.includes(claim.id))
  const right = says.fits || less.length > 0
  const words = less.length > 0 ? 'less' : !says.fits ? 'other' : says.accepted ? 'accepted' : 'says'
  const may = right && says.may && model.can.pay && payable(row)
  return (
    <span className="fw-mtp-bank">
      <span className="fw-mtp-bank-line">
        <Landmark size={14} aria-hidden /> {t(`bank.${words}${says.amount === undefined ? 'Plain' : ''}`, less.length > 0 ? { ...facts, count: less.length, numbers: less.map((claim) => claim.number).join(', '), sum: money(less.reduce((sum, claim) => sum + (claim.gross ?? 0), 0), row.currency, locale) } : facts)}
        {less.length > 0 && ` ${t(says.accepted ? 'bank.lessWrite' : 'bank.lessAsk')}`}
        {says.together.length > 0 && ` ${t('bank.together', { count: says.together.length, numbers: says.together.join(', ') })}`}
        {row.state !== 'RIGHT' && right && ` ${t('bank.yesFirst')}`}
      </span>
      {lock && (
        <Field label={t('in.lock.label')} hint={t('in.lock.hint')}>
          <Input value={lock.reason} onChange={(event) => actions?.onBankLock?.({ id: row.id, reason: event.target.value })} maxLength={500} autoComplete="off" />
        </Field>
      )}
      {may ? (
        <Button size="sm" heldReason={model.busy ? t('pay.busy') : lock && lock.reason.trim().length < 3 ? t('in.lock.need') : null} aria-busy={model.busy === `bank:${row.id}` || undefined} onClick={() => actions?.onFromBank?.(row, lock?.reason.trim())}>
          <Check size={14} aria-hidden /> {t(says.accepted ? 'bank.write' : 'bank.yes')}
        </Button>
      ) : (
        !right && says.may && (
          <Link className="fw-fin-link" href={`${model.prefix}/finance/bank?line=${says.lineId}`}>
            {t('bank.look')}
          </Link>
        )
      )}
    </span>
  )
}

function Paid({ rows, model, actions }: { readonly rows: readonly PaidRow[]; readonly model: ToPayModel; readonly actions?: ToPayActions }) {
  const t = useT('finance-money')
  const locale = useLocale()
  const [open, setOpen] = useState(false)
  return (
    <section aria-label={t('part.PAID')}>
      <div className="fw-mtp-part">
        <h2>{t('part.PAID')}</h2>
        <Button size="sm" variant="link" aria-expanded={open} onClick={() => setOpen(!open)}>
          {t(open ? 'paid.hide' : 'paid.show', { count: rows.length })}
        </Button>
      </div>
      {open && (
        <ul className="fw-mtp-rows">
          {rows.map((row) => (
            <li key={row.id} className="fw-mtp-row">
              <span className="fw-mtp-tick" />
              <span className="fw-mtp-who">
                <b className="fw-fin-ellipsis">{row.supplier.name}</b>
                <span className="fw-fin-hint fw-mtp-for">{[t('row.number', { number: row.number }), row.words].filter(Boolean).join(' · ')}</span>
                {row.taxOffice && (
                  <span className="fw-mtp-bank fw-mtp-other">
                    <span className="fw-mtp-bank-line">
                      <TriangleAlert size={14} aria-hidden /> {row.taxOffice.why === 'OTHER_SUM' && row.taxOffice.amount !== undefined ? t('other.PAID_SUM', { amount: money(row.taxOffice.amount, row.taxOffice.currency, locale) }) : t(row.taxOffice.why === 'OTHER_SUM' ? 'other.PAID_SUM_NO_SUM' : 'other.PAID_ACCOUNT')}
                    </span>
                  </span>
                )}
              </span>
              {row.wentOut !== undefined && (
                <span className="fw-mtp-amount">
                  <b>{money(row.wentOut, row.currency, locale)}</b>
                  {row.wentOut !== row.amount && <span className="fw-fin-hint"> {t('paid.of', { whole: money(row.amount, row.currency, locale) })}</span>}
                </span>
              )}
              <span className="fw-mtp-due">{formatDate(dayInstant(row.paidOn), { locale })}</span>
              <span className="fw-mtp-state">
                <Pill tone="success">{t('state.PAID')}</Pill>
              </span>
              <span className="fw-mtp-act">
                <Menu label={<MoreHorizontal size={16} aria-hidden />} align="right" triggerProps={{ 'aria-label': t('row.menu', { number: row.number }) }} items={[{ id: 'open', label: t('row.open'), onSelect: () => actions?.onOpen?.(row.id) }, ...(model.can.pay ? [{ id: 'back', label: t('back.menu'), onSelect: () => actions?.onBack?.(row) }] : [])]} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** The foot of the list while something is ticked: how much, when it left the bank, the bank's words if there are any, one press. */
function Bar({ model, actions }: { readonly model: ToPayModel; readonly actions?: ToPayActions }) {
  const t = useT('finance-money')
  const locale = useLocale()
  const count = model.ticked.size
  const wait = model.busy ? t('pay.busy') : model.lock.asked && model.lock.reason.trim().length < 3 ? t('in.lock.need') : !model.day || model.day > model.today ? t('in.need.day') : null
  return (
    <div className="fw-mtp-bar" role="group" aria-label={t('bar.label')}>
      <Button size="sm" variant="quiet" aria-label={t('bar.clear')} onClick={actions?.onClear}>
        <X size={14} aria-hidden />
      </Button>
      <span className="fw-mtp-sum">
        <b>{[t('bar.count', { count }), ...(model.sums ?? []).map((sum) => money(sum.amount, sum.currency, locale))].join(' · ')}</b>
        <span className="fw-fin-hint">{t('bar.how')}</span>
      </span>
      <span className="fw-mtp-fields">
        <DateField value={model.day} onChange={(day) => actions?.onDay?.(day)} max={model.today} locale={INTL_LOCALE[locale]} ariaLabel={t('bar.day')} />
        <Input fieldClassName="fw-mtp-words" value={model.words} onChange={(event) => actions?.onWords?.(event.target.value)} aria-label={t('bar.words')} placeholder={t('bar.words')} maxLength={120} autoComplete="off" />
      </span>
      {model.bankOther !== null && model.bankOther !== undefined && <Checkbox checked={model.bankOther} label={t('bar.bankOther')} onChange={(event) => actions?.onBankOther?.(event.target.checked)} />}
      {model.lessClaims && (
        <Checkbox
          checked={model.lessClaims.on}
          label={t('claims.less', { count: model.lessClaims.numbers.length, numbers: model.lessClaims.numbers.join(', '), amount: model.lessClaims.sums.map((sum) => money(sum.amount, sum.currency, locale)).join(' + ') })}
          onChange={(event) => actions?.onLessClaims?.(event.target.checked)}
        />
      )}
      {model.whole !== null && <Checkbox checked={model.whole} label={t('bar.whole')} onChange={(event) => actions?.onWhole?.(event.target.checked)} />}
      {model.lock.asked && (
        <Field label={t('in.lock.label')} hint={t('in.lock.hint')}>
          <Input value={model.lock.reason} onChange={(event) => actions?.onLockReason?.(event.target.value)} maxLength={500} autoComplete="off" />
        </Field>
      )}
      <span className="fw-mtp-go">
        <Button heldReason={model.busy ? t('pay.busy') : null} onClick={actions?.onCopy}>
          <Copy size={14} aria-hidden /> {t('bar.copy')}
        </Button>
        <Button variant="primary" heldReason={wait} aria-busy={model.busy === 'pay' || undefined} onClick={actions?.onPay}>
          <Check size={14} aria-hidden /> {t('bar.go', { count })}
        </Button>
      </span>
    </div>
  )
}
