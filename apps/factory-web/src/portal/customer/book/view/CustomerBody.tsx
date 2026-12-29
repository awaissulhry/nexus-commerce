'use client'

import { isContactDetail } from '@nexus/factory-domain/brand-book/rules' // N22 (session 6)
import type { ReactNode } from 'react'
import Link from 'next/link'
import { Banknote, BarChart3, Check, ChevronRight, Clock, ExternalLink, FileText, Mail, MapPin, Pencil, Plus, Route, ShoppingBag, Truck, Users, X } from 'lucide-react'
import { Button, FilterChip, Select } from '@nexus/ui/primitives'
import { AnswerLine, Section } from '../../../../lib/record-sections/Kit'
import type { Translate } from '../../../../lib/i18n/messages'
import { StateChip } from '../../../../lib/order-cells/view/StateChip'
import { lifeChipOf } from '../../../../lib/order-cells/model'
import { useCellWords } from '../../../../lib/order-cells/words'
import type { ReadPictures } from '../../../../lib/record-picture/cache'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import type { BookChange, BookCustomer, CustomerOrder, OrderRef, Payment } from '../api'
import { HiddenWords } from '../../designers/view/HiddenWords' // N22 (session 6)
import { PAY_TONE, addressLine, cellPatch, deliveryAddress, isWebLink, mainContact, minorToTyped, salePlain, orderHref, payStateOf, type CellField } from '../model'
import type { TalkKind } from '../words'
import { BookInput } from './BookInput'
import { PayBar, PayFlag, TalkButtons } from './parts'
import { orderWords } from './pay-parts'
import { WhatsAppMark } from './WhatsAppMark'

/**
 * owr-s3-3 — the brand customer page's tabs (design rec.js ccBody, R33 a): Overview (Where … stands with the money strip · Orders · A
 * message with the text ready · Customer facts · What changed) · Work (the answer line with "Link an order…", Its orders with "You sell
 * it for" and "Deliver directly") · Money (the answer line, Balance, Payments you received with the pencil and the cross, Reminder) ·
 * People & addresses (People, Addresses with ONE "Delivery", Other links; typed fields save themselves). The section kit of every record
 * page (lib/record-sections). Money only for a role that shows prices. Draws its model; the container answers every act.
 */

export type CustomerTab = 'overview' | 'work' | 'money' | 'people'
export type PartKind = 'contacts' | 'addresses' | 'links'
/** One typed cell of a part ('' empties it), or the Delivery mark moved to an address. */
export type PartPatch = { -readonly [K in CellField]?: string } & { isDelivery?: true }

export interface CustomerBodyModel {
  readonly t: Translate
  readonly tab: CustomerTab
  readonly record: BookCustomer
  /** The brand's own history of this customer, newest first ("What changed"). */
  readonly history: readonly BookChange[]
  readonly free: readonly OrderRef[]
  readonly prefix: string
  readonly money: boolean
  readonly mayManage: boolean
  readonly pictures: ReadPictures | null
  readonly words: { readonly money: (minor: number) => string; readonly day: (day: string, short?: boolean) => string; readonly at: (iso: string) => string; readonly talk: (kind: TalkKind) => string }
}

export interface CustomerBodyActions {
  readonly onLink: (order: OrderRef) => void
  readonly onSale: (link: CustomerOrder, typed: string) => Promise<boolean>
  readonly onDeliver: (link: CustomerOrder) => void
  readonly onPay: () => void
  readonly onChangePayment: (payment: Payment) => void
  readonly onTakeOut: (payment: Payment) => void
  readonly onAddPart: (part: PartKind) => void
  readonly onPatchPart: (part: PartKind, partId: string, version: number, patch: PartPatch) => Promise<boolean>
}

const rich = (text: string): ReactNode => {
  const parts = text.split('**')
  return parts.length < 3 ? text : <>{parts.map((part, index) => (index % 2 === 1 ? <b key={index}>{part}</b> : part))}</>
}

/** An order's picture: the customer's own order, or its Draft or Sent order. */
const sourceOf = (order: Pick<OrderRef, 'recordType'>): 'customerOrder' | 'customerRequest' => (order.recordType === 'SalesOrder' ? 'customerOrder' : 'customerRequest')

export function CustomerBody({ model, actions }: { model: CustomerBodyModel; actions: CustomerBodyActions }) {
  if (model.tab === 'work') return <WorkTab model={model} actions={actions} />
  if (model.tab === 'money' && model.money) return <MoneyTab model={model} actions={actions} />
  if (model.tab === 'people') return <PeopleTab model={model} actions={actions} />
  return <OverviewTab model={model} />
}

/** The money strip (design cc-money): Sold · Received · Remaining (or Paid too much) · the flag and its bar. */
function MoneyStrip({ model }: { model: CustomerBodyModel }) {
  const { t, record, words } = model
  const m = record.money
  if (!m) return null
  return (
    <div className="fw-book-money">
      <div>
        <div className="fw-book-money-k">{t('win.sold')}</div>
        <div className="fw-book-money-v">{words.money(m.sold)}</div>
      </div>
      <div>
        <div className="fw-book-money-k">{t('win.receivedK')}</div>
        <div className="fw-book-money-v">{words.money(m.received)}</div>
      </div>
      <div className={m.open > 0 || m.over > 0 ? 'is-owe' : undefined}>
        <div className="fw-book-money-k">{m.over > 0 ? t('win.over') : t('win.remaining')}</div>
        <div className="fw-book-money-v">{words.money(m.over > 0 ? m.over : Math.max(0, m.open))}</div>
      </div>
      <div className="fw-book-money-flag">
        <PayFlag money={m} plain />
        <PayBar money={m} />
      </div>
    </div>
  )
}

const isDelivered = (link: CustomerOrder): boolean => link.order.life === 'DELIVERED'

// ── Overview ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
function OverviewTab({ model }: { model: CustomerBodyModel }) {
  const { t, record, words, money } = model
  const orders = record.orders.filter((link) => link.order.life !== 'WITHDRAWN')
  const inWork = orders.filter((link) => !isDelivered(link))
  const m = money ? record.money : undefined
  const state = payStateOf(m)
  const moneyWords = m && m.sold > 0 ? ` ${m.open > 0 ? t('ov.open', { amount: words.money(m.open) }) : m.over > 0 ? t('ov.paidOver', { amount: words.money(m.over) }) : t('ov.paidFull')}` : ''
  const main = mainContact(record)
  const texts = (['status', 'shipped', 'pay'] as const).filter((kind) => kind !== 'pay' || (m !== undefined && m.open > 0))
  const changes = model.history.slice(0, 6)
  return (
    <div className="fw-book-tabbody">
      <Section id="stands" title={t('ov.stands', { name: record.name })} icon={<Route size={16} />} tone={m ? PAY_TONE[state] : 'emerald'} answer={rich(`${t('ov.inWork', { count: inWork.length, delivered: orders.length - inWork.length })}${moneyWords}`)} info={t('ov.standsInfo')}>
        {m && m.sold > 0 ? <MoneyStrip model={model} /> : null}
      </Section>
      <div className="fw-book-flow">
        <Section
          id="orders"
          title={t('ov.orders')}
          icon={<ShoppingBag size={16} />}
          tone="orange"
          count={orders.length || null}
          answer={orders.length ? undefined : t('ov.ordersNone')}
          buttons={[
            <Button key="all" asChild size="sm">
              <Link href={`${model.prefix}/customers/${encodeURIComponent(record.id)}?tab=work`}>
                <ChevronRight size={14} aria-hidden />
                {t('ov.all')}
              </Link>
            </Button>,
          ]}
          info={t('ov.ordersInfo')}
        >
          {orders.slice(0, 3).map((link) => (
            <OrderRow key={link.id} link={link} model={model} />
          ))}
        </Section>
        <Section id="facts" title={t('ov.facts')} icon={<FileText size={16} />} tone="slate" info={t('ov.factsInfo')}>
          <dl className="fw-book-kv">
            <div>
              <dt>{t('ov.kind')}</dt>
              <dd>{t(`kind.${record.kind}`)}</dd>
            </div>
            <div>
              <dt>{t('ov.contact')}</dt>
              <dd>{main?.name || '—'}</dd>
            </div>
            <div className="is-wide">
              <dt>{t('ov.delivery')}</dt>
              <dd>{record.detailsHidden ? <HiddenWords>{t('people.hiddenByAdmin')}</HiddenWords> : addressLine(deliveryAddress(record)) || <span className="fw-book-muted">{t('ov.notGiven')}</span>}</dd>
            </div>
          </dl>
        </Section>
        <Section id="texts" title={t('ov.texts')} icon={<WhatsAppMark size={16} />} tone="emerald" info={t('ov.textsInfo')}>
          {texts.map((kind) => (
            <div key={kind} className="fw-book-reqrow">
              <span className="fw-book-reqrow-t">
                <b>{t(`ov.text.${kind}`)}</b>
                <small>{words.talk(kind)}</small>
              </span>
              <TalkButtons customer={record} person={main} text={words.talk(kind)} subject={kind === 'pay' ? t('talk.subjectPay') : t('talk.subjectOrder')} />
            </div>
          ))}
        </Section>
        <Section id="changed" title={t('ov.changed')} icon={<Clock size={16} />} tone="blue" count={model.history.length || null} answer={changes.length ? undefined : t('ov.nothing')} info={t('ov.changedInfo')}>
          {changes.map((change) => (
            <ChangeLine key={change.id} change={change} model={model} />
          ))}
        </Section>
      </div>
    </div>
  )
}

/**
 * The server's codes in a history value, in words (owr-s3-8, look C-11 / C-18: "NOT_PAID → € 500", "IN_USE → ARCHIVE" showed the codes;
 * design ccLog writes "Not paid", "In use" → "Archive").
 */
const VALUE_WORDS: Readonly<Record<string, string>> = Object.freeze({ NO_SALE: 'state.NONE', NOT_PAID: 'state.NOT_PAID', PART_PAID: 'state.PART', PAID: 'state.FULL', IN_USE: 'change.inUse', ARCHIVE: 'grid.archive' })

/** One side (before or after) of a history line in words: money, an order's number ("Your order 13", the design's portalNo), a kind, a code. */
export function changeValue(t: Translate, change: Pick<BookChange, 'what' | 'isMoney'>, raw: BookChange['before'], money: (minor: number) => string): string {
  if (raw === null || raw === '') return '—'
  if (typeof raw === 'number') return change.isMoney ? money(raw) : /^(order|deliver)\./.test(change.what) ? `${t('talk.subjectOrder')} ${raw}` : String(raw)
  if (change.what === 'customer.kind') {
    const kind = t(`kind.${raw}`)
    return kind === `kind.${raw}` ? raw : kind
  }
  const code = VALUE_WORDS[raw]
  return code ? t(code) : raw
}

/** A line of "What changed" (design cc-log): when · what · before → after · who. */
function ChangeLine({ change, model }: { change: BookChange; model: CustomerBodyModel }) {
  const { t, words } = model
  const what = changeWords(t, change.what)
  const value = (raw: BookChange['before']): string => changeValue(t, change, raw, words.money)
  // N22 (session 6): a contact detail that changed — what changed is said, its values are hidden from this reader.
  const hidden = model.record.detailsHidden === true && change.before === null && change.after === null && isContactDetail(change.what)
  return (
    <div className="fw-book-log">
      <span className="fw-book-small is-muted">{words.at(change.at)}</span>
      <b>{what}</b>
      <span className="fw-book-small">{hidden ? <HiddenWords>{t('people.hiddenByAdmin')}</HiddenWords> : `${value(change.before)} → ${value(change.after)}`}</span>
      <span className="fw-book-small is-muted">{(change.byName ?? '').split(/\s+/)[0] ?? ''}</span>
    </div>
  )
}

/** The words of a history key (the server's CHANGE_KEYS; a part's cell "contact.phone" = "Contact · Phone"); an unknown key as it is. */
export function changeWords(t: Translate, what: string): string {
  const known = t(`change.${what}`)
  if (known !== `change.${what}`) return known
  const [part, field] = what.split('.')
  if ((part === 'contact' || part === 'address' || part === 'link') && field) {
    const fieldKey = part === 'link' && field === 'label' ? 'linkLabel' : part === 'contact' && field === 'name' ? 'name' : field
    const fieldWords = t(`field.${fieldKey}`)
    return t(`change.part.${part}`, { field: fieldWords === `field.${fieldKey}` ? field : fieldWords })
  }
  return what
}

/**
 * An order of the customer as a link row (Overview's Orders: picture 36, "Your order 13", subject · its life). owr-s3-8 (look C-11;
 * design rec.js `<small>${subject} · ${placeWords(o)}</small>`): the life in plain words after the subject, not a chip.
 */
function OrderRow({ link, model }: { link: CustomerOrder; model: CustomerBodyModel }) {
  const { t } = model
  const cells = useCellWords()
  const order = link.order
  const number = orderWords(t, order)
  const chip = lifeChipOf({ life: order.life, note: order.lifeNote })
  const life = [cells.life(chip.word.key, chip.word.params), chip.tail ? cells.life(chip.tail.key, chip.tail.params) : ''].filter(Boolean).join(' · ')
  return (
    <Link className="fw-book-linkrow" href={orderHref(model.prefix, order)}>
      <RecordPicture source={sourceOf(order)} recordId={order.recordId} number={number} size="cell" read={model.pictures} />
      <span className="fw-book-linkrow-t">
        <b>{number}</b>
        <small>{[order.subject, life].filter(Boolean).join(' · ')}</small>
      </span>
      <ChevronRight size={16} aria-hidden />
    </Link>
  )
}

// ── Work ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function WorkTab({ model, actions }: { model: CustomerBodyModel; actions: CustomerBodyActions }) {
  const { t, record, money, words } = model
  const orders = record.orders
  const linkSelect =
    model.mayManage && model.free.length > 0 ? (
      <Select
        size="sm"
        value=""
        className="fw-book-link"
        aria-label={t('pay.linkLabel', { name: record.name })}
        onChange={(event) => {
          const order = model.free.find((each) => `${each.recordType}:${each.recordId}` === event.target.value)
          if (order) actions.onLink(order)
        }}
      >
        <option value="">{t('pay.link')}</option>
        {model.free.map((order) => (
          <option key={`${order.recordType}:${order.recordId}`} value={`${order.recordType}:${order.recordId}`}>
            {orderWords(t, order)}
            {order.subject ? ` · ${order.subject}` : ''}
          </option>
        ))}
      </Select>
    ) : null
  return (
    <div className="fw-book-tabbody">
      <AnswerLine icon={<ShoppingBag size={16} />} tone="orange" doors={linkSelect}>
        {rich(t('work.answer', { count: orders.length, name: record.name }))}
      </AnswerLine>
      <Section id="its-orders" title={t('work.its')} icon={<ShoppingBag size={16} />} tone="orange" count={orders.length || null} answer={orders.length ? undefined : t('work.none')} info={t('work.info')}>
        {orders.map((link) => {
          const order = link.order
          const number = orderWords(t, order)
          const on = link.deliverTo !== null
          return (
            <div key={link.id} className="fw-book-ord">
              <RecordPicture source={sourceOf(order)} recordId={order.recordId} number={number} size="line" read={model.pictures} />
              <div className="fw-book-ord-t">
                <Link className="fw-book-door is-strong" href={orderHref(model.prefix, order)}>
                  {order.subject ? `${number} · ${order.subject}` : number}
                </Link>
                <div className="fw-book-ord-sub">
                  <StateChip life={order.life} note={order.lifeNote} />
                  {order.promisedOn ? <span className="fw-book-small is-muted">{t('ov.promised', { day: words.day(order.promisedOn) })}</span> : null}
                </div>
              </div>
              {money ? (
                model.mayManage ? (
                  <span className="fw-book-sale">
                    <BookInput value={minorToTyped(link.saleAmount)} plain={salePlain} label={t('pay.sellForLabel', { order: number })} placeholder={t('pay.sellForPh')} prefix="€" inputMode="decimal" maxLength={24} className="fw-book-num fw-money-input" cellKey={`${link.id}|sale`} onCommit={(typed) => actions.onSale(link, typed)} />
                  </span>
                ) : link.saleAmount != null ? (
                  <span>{words.money(link.saleAmount)}</span>
                ) : null
              ) : null}
              {order.shipped ? (
                on ? (
                  <span className="fw-book-flag fw-book-tone-emerald">
                    <Check size={12} aria-hidden />
                    {t('work.delivered')}
                  </span>
                ) : null
              ) : record.detailsHidden ? (
                // N22 (session 6): whether it goes straight to the customer, and where, is hidden from this reader
                <HiddenWords>{t('people.hiddenByAdmin')}</HiddenWords>
              ) : model.mayManage ? (
                <FilterChip pressed={on} onClick={() => actions.onDeliver(link)} title={t('work.directTip')}>
                  {on ? <Check size={12} aria-hidden /> : <Truck size={12} aria-hidden />} {t('work.direct')}
                </FilterChip>
              ) : null}
            </div>
          )
        })}
      </Section>
    </div>
  )
}

// ── Money ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function MoneyTab({ model, actions }: { model: CustomerBodyModel; actions: CustomerBodyActions }) {
  const { t, record, words } = model
  const m = record.money
  const state = payStateOf(m)
  const tone = PAY_TONE[state]
  const payments = record.payments ?? []
  const open = (m?.open ?? 0) > 0
  const main = mainContact(record)
  const answer = m && m.sold > 0 ? (m.over > 0 ? t('money.answerOver', { sold: words.money(m.sold), received: words.money(m.received), over: words.money(m.over) }) : t('money.answer', { sold: words.money(m.sold), received: words.money(m.received), open: words.money(Math.max(0, m.open)) })) : t('money.none')
  return (
    <div className="fw-book-tabbody">
      <AnswerLine
        icon={<Banknote size={16} />}
        tone={tone}
        doors={
          open && model.mayManage ? (
            <Button size="sm" onClick={actions.onPay}>
              <Plus size={14} aria-hidden />
              {t('page.received')}
            </Button>
          ) : null
        }
      >
        {rich(answer)}
      </AnswerLine>
      <Section id="balance" title={t('money.balance')} icon={<BarChart3 size={16} />} tone={tone} info={t('money.balanceInfo')}>
        <MoneyStrip model={model} />
      </Section>
      <Section id="payments" title={t('money.payments')} icon={<Banknote size={16} />} tone="blue" count={payments.length || null} answer={payments.length ? undefined : t('money.noPayment')} info={t('money.paymentsInfo')}>
        {payments.length > 0 ? (
          <table className="fw-book-ledger">
            <thead>
              <tr>
                <th>{t('money.when')}</th>
                <th className="is-num">{t('money.amount')}</th>
                <th>{t('money.how')}</th>
                <th>{t('money.note')}</th>
                <th>{t('money.who')}</th>
                <th aria-hidden />
              </tr>
            </thead>
            <tbody>
              {payments.map((payment) => (
                <tr key={payment.id}>
                  <td data-l={t('money.when')}>{words.day(payment.paidOn)}</td>
                  <td className="is-num is-strong" data-l={t('money.amount')}>
                    {words.money(payment.amount)}
                  </td>
                  <td data-l={t('money.how')}>{t(`method.${payment.method}`)}</td>
                  <td data-l={t('money.note')}>{payment.note ?? ''}</td>
                  <td data-l={t('money.who')}>{(payment.byName ?? '').split(/\s+/)[0] || t('money.you')}</td>
                  <td className="fw-book-lacts">
                    {model.mayManage ? (
                      <>
                        <Button size="sm" variant="ghost" aria-label={t('money.change')} title={t('money.change')} onClick={() => actions.onChangePayment(payment)}>
                          <Pencil size={14} aria-hidden />
                        </Button>
                        <Button size="sm" variant="ghost" aria-label={t('money.takeOut')} title={t('money.takeOut')} onClick={() => actions.onTakeOut(payment)}>
                          <X size={14} aria-hidden />
                        </Button>
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </Section>
      {open ? (
        <Section id="reminder" title={t('money.reminder')} icon={<Mail size={16} />} tone="yellow" answer={words.talk('pay')} buttons={[<TalkButtons key="talk" customer={record} person={main} text={words.talk('pay')} subject={t('talk.subjectPay')} />]} info={t('money.reminderInfo')}>
          {null}
        </Section>
      ) : null}
    </div>
  )
}

// ── People & addresses ─────────────────────────────────────────────────────────────────────────────────────────────────────
function PeopleTab({ model, actions }: { model: CustomerBodyModel; actions: CustomerBodyActions }) {
  const { t, record } = model
  const manage = model.mayManage
  // N22 (session 6): the contact details are hidden from this reader — the names stay, nothing of a contact or an address is added or typed.
  const hidden = record.detailsHidden === true
  const mayChange = (part: PartKind) => manage && (part === 'links' || !hidden)
  const cell = (part: PartKind, partId: string, version: number, field: CellField, value: string | null, label: string, max: number, mode?: 'tel' | 'email' | 'url') =>
    mayChange(part) ? (
      <BookInput
        key={field}
        size="sm"
        value={value ?? ''}
        label={label}
        maxLength={max}
        inputMode={mode}
        cellKey={`${partId}|${field}`}
        onCommit={(typed) => actions.onPatchPart(part, partId, version, cellPatch(field, typed))}
      />
    ) : (
      <span key={field} className={value ? 'fw-book-text' : 'fw-book-text is-muted'}>
        {value || label}
      </span>
    )
  const add = (part: PartKind, words: string) =>
    mayChange(part)
      ? [
          <Button key="add" size="sm" onClick={() => actions.onAddPart(part)}>
            <Plus size={14} aria-hidden />
            {words}
          </Button>,
        ]
      : []
  return (
    <div className="fw-book-tabbody">
      <Section id="people" title={t('people.people')} icon={<Users size={16} />} tone="blue" count={record.contacts.length} buttons={add('contacts', t('people.contact'))} info={t('people.peopleInfo')}>
        {record.contacts.map((contact) => (
          <div key={contact.id} className="fw-book-cc-row is-c4">
            {cell('contacts', contact.id, contact.version, 'name', contact.name, t('field.name'), 120)}
            {cell('contacts', contact.id, contact.version, 'role', contact.role, t('field.role'), 60)}
            {hidden ? <HiddenWords>{t('people.hiddenByAdmin')}</HiddenWords> : cell('contacts', contact.id, contact.version, 'phone', contact.phone, t('field.phone'), 40, 'tel')}
            {hidden ? <HiddenWords>{t('people.hiddenByAdmin')}</HiddenWords> : cell('contacts', contact.id, contact.version, 'email', contact.email, t('field.email'), 254, 'email')}
            <TalkButtons customer={record} person={contact} text="" subject="" />
          </div>
        ))}
      </Section>
      <Section id="addresses" title={t('people.addresses')} icon={<MapPin size={16} />} tone="emerald" count={record.addresses.length || null} buttons={add('addresses', t('people.address'))} answer={hidden ? <HiddenWords>{t('people.hiddenByAdmin')}</HiddenWords> : record.addresses.length ? undefined : t('people.noAddress')} info={t('people.addressesInfo')}>
        {record.addresses.map((address) => (
          <div key={address.id} className="fw-book-cc-row is-a5">
            {cell('addresses', address.id, address.version, 'label', address.label, t('field.label'), 60)}
            {cell('addresses', address.id, address.version, 'lines', address.lines, t('field.lines'), 300)}
            {cell('addresses', address.id, address.version, 'postcode', address.postcode, t('field.postcode'), 20)}
            {cell('addresses', address.id, address.version, 'city', address.city, t('field.city'), 100)}
            {cell('addresses', address.id, address.version, 'country', address.country, t('field.country'), 60)}
            <FilterChip pressed={address.isDelivery} disabled={!manage} onClick={() => (address.isDelivery ? undefined : void actions.onPatchPart('addresses', address.id, address.version, { isDelivery: true }))}>
              {address.isDelivery ? <Check size={12} aria-hidden /> : <Truck size={12} aria-hidden />} {t('people.delivery')}
            </FilterChip>
          </div>
        ))}
      </Section>
      <Section id="links" title={t('people.links')} icon={<ExternalLink size={16} />} tone="violet" count={record.links.length || null} buttons={add('links', t('people.link'))} answer={record.links.length ? undefined : t('people.noLink')} info={t('people.linksInfo')}>
        {record.links.map((link) => {
          const open = t('people.openLink', { label: link.label || t('people.theLink') })
          return (
            <div key={link.id} className="fw-book-cc-row is-l3">
              {cell('links', link.id, link.version, 'label', link.label, t('field.linkLabel'), 60)}
              {cell('links', link.id, link.version, 'url', link.url, t('field.url'), 500, 'url')}
              {isWebLink(link.url) ? (
                <a className="fw-book-tk is-link" href={link.url} target="_blank" rel="noopener noreferrer" title={open} aria-label={open}>
                  <ExternalLink size={15} aria-hidden />
                </a>
              ) : (
                <span className="fw-book-tk is-link is-off" title={open} aria-hidden="true">
                  <ExternalLink size={15} aria-hidden />
                </span>
              )}
            </div>
          )
        })}
      </Section>
    </div>
  )
}
