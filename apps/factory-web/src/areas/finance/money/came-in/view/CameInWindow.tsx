'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, FileText } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, Input, Select, Spinner } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../lib/i18n/format'
import { DateField, Modal } from '../../../../../lib/i18n/ds-parts'
import { INTL_LOCALE } from '../../../../../lib/i18n/locales'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import type { AheadOrder, OpenItem } from '../../../_shared/api'
import { amountText, dayInstant, itemLabel, money, takesAhead, type Phrase } from '../../../_shared/model'
import { Placement } from '../../../_shared/placement'
import { asDeposit, cameInHeld, depositGoes, bankKept, placedOf, placesOf, splitOf, WAYS, whichOf, withoutPlace, type CameInCustomer, type CameInDraft, type Way } from '../model'
import { parseAmount } from '../../../_shared/model'
import '../../../_shared/finance.css'
import '../came-in.css'

export interface CameInModel {
  readonly draft: CameInDraft
  readonly today: string
  /** The paper the window was opened from. */
  readonly first: string | null
  /** The customer says it paid: nobody has seen the money yet. */
  readonly said?: boolean
  readonly customers: { readonly q: string; readonly found: readonly (CameInCustomer & { readonly sub: string; /** Found by the number of this order. */ readonly order?: { readonly id: string; readonly number: string; readonly reference: string | null } })[] | null; readonly problem: string | null }
  /** The open papers; `within`: the little this person may write off when the bank kept it. */
  readonly items: { readonly value: readonly OpenItem[] | null; readonly problem: string | null; readonly within?: number | null; /** Orders that asked for no deposit and can take money paid ahead. */ readonly orders?: readonly AheadOrder[] }
  readonly price: boolean
  readonly busy: boolean
  readonly problem: Phrase | null
  /** The two questions the server asks: is it other money; why does it go into a month that is closed softly. */
  readonly asks: { readonly same: boolean; readonly lock: boolean }
  readonly lockReason: string
  readonly mayTakeBack: boolean
}
export interface CameInActions {
  onChange?: (next: Partial<CameInDraft>) => void
  onSearch?: (q: string) => void
  onPick?: (customer: CameInCustomer | null, orderId?: string) => void
  onRetry?: () => void
  onLockReason?: (text: string) => void
  onBook?: () => void
  onBookOther?: () => void
  onClose?: () => void
}

/** So many orders are offered; another one is found by its number. */
const AHEAD_SHOWN = 5

/** "Money came in": who paid, how much, when, how; where the app places it; the bank's words if there are any; one press. Fetches nothing. */
export function CameInWindow({ model, actions }: { readonly model: CameInModel; readonly actions?: CameInActions }) {
  const t = useT('finance-money')
  const f = useT('finance')
  const locale = useLocale()
  const { draft, items } = model
  const orderWords = (order: { readonly number: string; readonly reference: string | null }) => t(order.reference ? 'in.orderRef' : 'in.order', { number: order.number, reference: order.reference ?? '' })
  const [q, setQ] = useState(model.customers.q)
  const typing = useRef(false)
  const latest = useRef(actions)
  latest.current = actions
  useEffect(() => {
    if (!typing.current) return
    const timer = setTimeout(() => latest.current?.onSearch?.(q), 300)
    return () => clearTimeout(timer)
  }, [q])

  const orders = items.orders ?? []
  const need = cameInHeld(draft, items.value, model.today, model.first, items.within ?? 0, orders)
  const held = model.busy ? f('held.busy') : need ? t(need) : model.asks.lock && model.lockReason.trim().length < 3 ? t('in.lock.need') : null
  const { papers, ahead } = splitOf(draft, items.value ?? [], orders, model.first, items.within ?? 0)
  const plan = items.value ? placedOf(papers, items.value, model.first, items.within ?? 0) : {}
  const places = items.value ? placesOf(items.value, plan, papers, model.first, items.within ?? 0) : []
  const kept = bankKept(places, items.within ?? null)
  const which = items.value ? whichOf(papers, items.value, model.first) : []
  const rest = withoutPlace(draft, plan) - (ahead?.amount ?? 0)
  // Money no paper asks for: it may be paid ahead for one of these orders.
  const takes = ahead || which.length > 0 || draft.order === null ? [] : takesAhead(orders, rest)
  const deposit = depositGoes([...places.map((place) => place.item), ...(ahead ? [asDeposit(ahead)] : [])], draft.day)
  const currency = items.value?.[0]?.currency ?? orders[0]?.currency ?? 'EUR'
  const amount = parseAmount(draft.amount)
  return (
    <Modal
      open
      onClose={() => actions?.onClose?.()}
      title={t('in.title')}
      size="md"
      footer={
        <>
          <span className="fw-fin-hint fw-mci-foot">{t(model.mayTakeBack ? 'in.later' : 'in.laterNo')}</span>
          <Button onClick={() => actions?.onClose?.()}>{f('common.cancel')}</Button>
          {model.asks.same ? (
            <Button variant="primary" heldReason={held} onClick={() => actions?.onBookOther?.()}>
              {t('in.same.go')}
            </Button>
          ) : (
            <Button variant="primary" heldReason={held} aria-busy={model.busy || undefined} onClick={() => actions?.onBook?.()} aria-keyshortcuts="Meta+Enter Control+Enter">
              <Check size={14} aria-hidden /> {t('in.go')}
            </Button>
          )}
        </>
      }
    >
      <form
        className="fw-fin-dialog"
        onSubmit={(event) => {
          event.preventDefault()
          if (!held && !model.asks.same) actions?.onBook?.()
        }}
      >
        {model.problem && <Banner tone="danger" title={f(model.problem.key, model.problem.params)} />}
        {model.said && <Banner tone="info" title={t('in.said')} />}
        {model.asks.same && <Banner tone="warning" title={t('in.same.title')}>{t('in.same.body')}</Banner>}
        <div className="fw-fin-two">
          {draft.customer ? (
            <Field label={t('in.customer')}>
              <span className="fw-mci-who">
                <b className="fw-mci-name">{draft.customer.name}</b>
                <Button size="sm" variant="link" onClick={() => actions?.onPick?.(null)}>
                  {t('in.other')}
                </Button>
              </span>
            </Field>
          ) : (
            <Field label={t('in.customer')}>
              <Input
                type="search"
                value={q}
                placeholder={t('in.find')}
                autoComplete="off"
                onChange={(event) => {
                  typing.current = true
                  setQ(event.target.value)
                }}
              />
            </Field>
          )}
          {/* Under the field it belongs to, on a phone too; where the two fields stand side by side it goes under both. */}
          {!draft.customer && (
            <ul className="fw-mci-found" aria-label={t('in.found')}>
              {model.customers.problem ? (
                <li className="fw-fin-hint">{f(model.customers.problem)}</li>
              ) : model.customers.found === null ? (
                <li className="fw-fin-hint" role="status">
                  <Spinner size={12} /> {t('in.searching')}
                </li>
              ) : model.customers.found.length === 0 ? (
                <li className="fw-fin-hint">{t('in.nobody')}</li>
              ) : (
                model.customers.found.map((row) => (
                  <li key={row.order ? `order:${row.order.id}` : row.id}>
                    <Button variant="quiet" className="fw-mci-pick" onClick={() => actions?.onPick?.({ id: row.id, name: row.name, companyId: row.companyId }, row.order?.id)}>
                      <b className="fw-mci-name">{row.name}</b> <span className="fw-fin-hint">{row.order ? orderWords(row.order) : row.sub}</span>
                    </Button>
                  </li>
                ))
              )}
            </ul>
          )}
          <Field label={t('in.amount')} error={draft.amount && amount === null ? t('in.need.amount') : undefined}>
            <Input inputMode="decimal" value={draft.amount} onChange={(event) => actions?.onChange?.({ amount: event.target.value })} autoComplete="off" />
          </Field>
        </div>
        <div className="fw-fin-two">
          <Field label={t('in.day')}>
            <DateField value={draft.day} onChange={(day) => actions?.onChange?.({ day })} max={model.today} locale={INTL_LOCALE[locale]} ariaLabel={t('in.day')} />
          </Field>
          <Field label={t('in.way')}>
            <Select value={draft.way} onChange={(event) => actions?.onChange?.({ way: event.target.value as Way })}>
              {WAYS.map((way) => (
                <option key={way} value={way}>
                  {t(`way.${way}`)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {model.asks.lock && (
          <Field label={t('in.lock.label')} hint={t('in.lock.hint')}>
            <Input value={model.lockReason} onChange={(event) => actions?.onLockReason?.(event.target.value)} maxLength={500} autoComplete="off" />
          </Field>
        )}
        {draft.customer && (
          <section className="fw-mci-places" aria-label={t('in.places')}>
            <div className="fw-mci-placehead">
              <h3 className="fw-fin-h3">{t(draft.typed ? 'in.placesOwn' : 'in.places')}</h3>
              {items.value && items.value.length > 0 && which.length === 0 && (
                <Button
                  size="sm"
                  variant="link"
                  onClick={() => actions?.onChange?.({ typed: draft.typed ? null : Object.fromEntries(Object.entries(plan).map(([id, value]) => [id, amountText(value, locale)])) })}
                >
                  {t(draft.typed ? 'in.byApp' : 'in.change')}
                </Button>
              )}
            </div>
            {draft.typed || items.problem || !items.value ? (
              <Placement items={items.value} problem={items.problem} amount={amount ?? 0} currency={currency} typed={draft.typed ?? {}} setTyped={(typed) => actions?.onChange?.({ typed })} onRetry={() => actions?.onRetry?.()} price={model.price} />
            ) : items.value.length === 0 ? (
              !ahead && <p className="fw-fin-hint">{t('in.nothingOpen')}</p>
            ) : which.length > 0 ? (
              <fieldset className="fw-mci-which">
                <legend>{t('in.which', { count: which.length, amount: money(which[0]!.openAmount, which[0]!.currency, locale) })}</legend>
                {which.map((item) => {
                  const label = itemLabel(item)
                  return (
                    <Button key={item.id} variant="quiet" className="fw-mci-pick" onClick={() => actions?.onChange?.({ paper: item.id })}>
                      <b className="fw-fin-ellipsis">{f(label.key, label.params)}</b> <span className="fw-fin-hint">{item.dueDate ? t(item.dueDate < model.today ? 'in.late' : 'in.due', { day: formatDate(dayInstant(item.dueDate), { locale }) }) : null}</span>
                    </Button>
                  )
                })}
              </fieldset>
            ) : (
              <ul className="fw-mci-list">
                {places.map((place) => {
                  const label = itemLabel(place.item)
                  return (
                    <li key={place.item.id}>
                      {place.left === 0 || (draft.kept && kept !== null) ? <Check size={16} className="fw-fin-ico is-ok" aria-hidden /> : <FileText size={16} aria-hidden />}
                      <span className="fw-mci-what">
                        <b>
                          {f(label.key, label.params)} · {money(place.item.openAmount, place.item.currency, locale)}
                        </b>
                        <span className="fw-fin-hint">
                          {[place.item.dueDate ? t(place.item.dueDate < model.today ? 'in.late' : 'in.due', { day: formatDate(dayInstant(place.item.dueDate), { locale }) }) : null, place.left === 0 || (draft.kept && kept !== null) ? t('in.paidAfter') : t('in.stays', { amount: money(place.left, place.item.currency, locale) })].filter(Boolean).join(' ')}
                        </span>
                      </span>
                      <b className="fw-fin-num">{money(place.amount, place.item.currency, locale)}</b>
                    </li>
                  )
                })}
              </ul>
            )}
            {ahead && (
              <ul className="fw-mci-list">
                <li>
                  <Check size={16} className="fw-fin-ico is-ok" aria-hidden />
                  <span className="fw-mci-what">
                    <b>{t('in.ahead', { order: orderWords(ahead.order) })}</b>
                    <span className="fw-fin-hint">{t('in.aheadWhy')}</span>
                    <Button size="sm" variant="link" className="fw-mci-not" onClick={() => actions?.onChange?.({ order: null })}>
                      {t('in.aheadNot')}
                    </Button>
                  </span>
                  <b className="fw-fin-num">{money(ahead.amount, ahead.order.currency, locale)}</b>
                </li>
              </ul>
            )}
            {rest > 0 && amount !== null && items.value && (items.value.length > 0 || ahead) && which.length === 0 && <p className="fw-fin-hint">{t('in.rest', { amount: money(rest, currency, locale) })}</p>}
            {takes.length > 0 && items.value && (
              <fieldset className="fw-mci-which">
                <legend>{t('in.aheadAsk')}</legend>
                {takes.slice(0, AHEAD_SHOWN).map((order) => (
                  <Button key={order.id} variant="quiet" className="fw-mci-pick" onClick={() => actions?.onChange?.({ order: { id: order.id, first: false } })}>
                    <b>{orderWords(order)}</b>
                  </Button>
                ))}
                {takes.length > AHEAD_SHOWN && <p className="fw-fin-hint">{t('in.aheadMore')}</p>}
              </fieldset>
            )}
            {kept !== null && which.length === 0 && (
              <Checkbox checked={draft.kept === true} onChange={(event) => actions?.onChange?.({ kept: event.target.checked })} label={t('in.kept', { amount: money(kept, currency, locale) })} />
            )}
            {deposit && <p className="fw-fin-hint">{t(`in.${deposit.key}`, { number: deposit.number })}</p>}
          </section>
        )}
        {draft.way === 'BANK_TRANSFER' && (
          <Field label={t('in.words')}>
            <Input value={draft.words} onChange={(event) => actions?.onChange?.({ words: event.target.value })} maxLength={200} autoComplete="off" />
          </Field>
        )}
      </form>
    </Modal>
  )
}
