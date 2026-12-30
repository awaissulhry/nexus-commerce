'use client'

import Link from 'next/link'
import { MessageCircle, Phone, Plus, Send, ShoppingCart, X } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { SuggestField } from '../../../../lib/suggest-field/SuggestField'
import { SelectableCard } from '@nexus/ui/components/SelectableCard/index'
import { Button, Input, Select, Skeleton } from '@nexus/ui/primitives'
import { ORDER_HOWS, type OrderHow } from '@nexus/factory-domain/purchasing/order-now/order-now'
import { DateField, Textarea, useDsWords } from '../../../../lib/i18n/ds-parts'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale } from '../../../../lib/i18n/provider'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { dayAt, money } from '../../../_shared/buying/model'
import { noSiteYet } from '../../../_shared/no-site-yet'
import { companyNeedHref } from '../../../warehouse/pack-window/company-needs'
import type { OrderThing } from '../api'
import type { OrderWindowState } from '../order/use-order-window'
import type { Phrase } from '../../../_shared/buying/model'
import { badPrice, lineSum, orderHeld, orderSum, pricesFrom, supplierReads, typedQuantity, withoutPrice, wrongQuantity, type OrderDraft, type WindowLine } from '../model'
import { useBuyingWords } from '../words'
import { NewSupplier } from './NewSupplier'
import { Doubt } from '../../../../lib/doubt/Doubt'
import '../buying-now.css'

export interface OrderWindowModel extends OrderWindowState {
  readonly today: string
  readonly prefix: string
  readonly seesCost: boolean
  /** The person sends orders; without it only "Save for later". */
  readonly maySend: boolean
  /** The person writes down new suppliers. */
  readonly mayAddSupplier: boolean
  /** May make the first plant, where the company has none. */
  readonly mayAddSite?: boolean
  readonly companyId?: string | null
  /** The supplier is being approved just now. */
  readonly approving?: boolean
  /** The person types our own company's data. */
  readonly mayWriteCompany: boolean
}
export interface OrderWindowActions {
  readonly onDraft: (next: Partial<OrderDraft>) => void
  readonly onAdd: (thing: OrderThing) => void
  /** null: closes the search. */
  readonly onFind: (q: string | null) => void
  readonly onPress: (how: OrderHow | 'LATER') => void
  readonly onClose: () => void
  readonly onRetry: () => void
  readonly onSite: (siteId: string) => void
  readonly onSearch: (q: string) => void
  readonly onSupplier: (supplierId: string) => void
  /** Makes a potential supplier an approved one, once and for all orders. */
  readonly onApprove: () => void
}

const HOW_ICON = { MAIL: Send, WHATSAPP: MessageCircle, PHONE: Phone } as const

/**
 * "Order from …": the things of one supplier with number and price filled in, the day, a word, and the three ways to order. What the
 * supplier reads stands in the window in its language, so it is read before it goes. One press makes the order and lets it go. View only.
 */
export function OrderWindow({ model, actions }: { readonly model: OrderWindowModel; readonly actions: OrderWindowActions }) {
  const t = useBuyingWords()
  const locale = useLocale()
  const { facts, draft } = model
  if (model.pick) return <PickSupplier model={model} actions={actions} />
  const ready = facts.status === 'ready' ? facts.value : null
  const held = model.kind === 'NEW' && ready ? orderHeld(draft, model.today, model.seesCost) : null
  const from = pricesFrom(draft.lines)
  const subtitle = ready ? [model.draftOrder?.number, t('things', { count: draft.lines.length }), model.seesCost && from !== 'NONE' ? t(`window.prices.${from}`) : null].filter(Boolean).join(' · ') : undefined
  const waits = ready === null ? t('window.reading') : held ? t(held.key, held.params) : null
  return (
    <WindowShell
      open
      onClose={actions.onClose}
      width={760}
      icon={ShoppingCart}
      tone="violet"
      title={ready ? t('window.title', { supplier: ready.supplier.name }) : t('window.titleReading')}
      subtitle={subtitle}
      closeHeld={model.busy ? t('window.busy') : null}
      act={
        model.maySend
          ? { words: t(`window.press.${draft.how}`), icon: <PressIcon how={draft.how} />, onAct: () => actions.onPress(draft.how), held: waits, busy: model.busy !== null && model.busy !== 'LATER' }
          : { words: t('window.later'), onAct: () => actions.onPress('LATER'), held: waits, busy: model.busy !== null }
      }
      beside={
        model.maySend && model.kind === 'NEW' ? (
          <Button heldReason={model.busy ? t('window.busy') : waits} onClick={() => actions.onPress('LATER')}>
            {t('window.later')}
          </Button>
        ) : null
      }
      leave={false}
      more={<span className="fw-bn-foot">{t('window.wall')}</span>}
    >
      {facts.status === 'error' ? (
        <Banner
          tone="danger"
          title={t('window.readFailed')}
          action={
            <Button size="sm" onClick={actions.onRetry}>
              {t('again')}
            </Button>
          }
        />
      ) : ready === null ? (
        <div className="fw-bn-stack" aria-busy>
          <Skeleton height={28} />
          <Skeleton height={64} />
          <Skeleton height={28} />
        </div>
      ) : (
        <div className="fw-bn-stack">
          <WhyNot model={model} />
          {ready.potential ? (
            <Banner
              tone="info"
              title={t('window.potential.title', { supplier: ready.supplier.name })}
              action={
                ready.potential.mayApprove ? (
                  <Button size="sm" heldReason={model.approving ? t('window.busy') : null} onClick={actions.onApprove}>
                    {t('window.potential.approve')}
                  </Button>
                ) : undefined
              }
            >
              {t(ready.potential.mayApprove ? 'window.potential.once' : 'window.potential.asks')}
            </Banner>
          ) : null}
          {ready.held.length > 0 ? <Banner tone="warning" title={t('window.left', { count: ready.held.length })} /> : null}
          <Lines model={model} currency={ready.currency} actions={actions} />
          <div className="fw-bn-two">
            <Field label={t('window.day')} hint={[ready.neededOn !== null && (draft.needDate === '' || draft.needDate > ready.neededOn) ? t('window.neededOn', { day: formatDate(dayAt(ready.neededOn), { locale }) }) : null, ready.making ? t('window.making', { day: formatDate(dayAt(ready.making.promised), { locale }), count: ready.making.days }) : null, ready.usualDays !== null ? t('window.usualDays', { count: ready.usualDays }) : draft.needDate === '' ? t('window.daysUnknown') : null].filter(Boolean).join(' ') || undefined}>
              <DateField value={draft.needDate} min={model.today} clearable={false} disabled={model.kind === 'DRAFT'} onChange={(needDate) => actions.onDraft({ needDate })} />
            </Field>
            <Field label={t('window.word')} hint={ready.language === 'it' ? t('window.wordItalian') : t('window.wordEnglish')}>
              <Textarea rows={2} maxLength={1000} value={draft.note} disabled={model.kind === 'DRAFT'} onChange={(event) => actions.onDraft({ note: event.target.value })} />
            </Field>
          </div>
          {model.maySend ? <Ways model={model} actions={actions} /> : <p className="fw-bn-hint">{t('window.onlyLater')}</p>}
        </div>
      )}
    </WindowShell>
  )
}

function PressIcon({ how }: { readonly how: OrderHow }) {
  const Icon = HOW_ICON[how]
  return <Icon size={14} aria-hidden />
}

// ---- the things ----
function Lines({ model, currency, actions }: { readonly model: OrderWindowModel; readonly currency: string; readonly actions: OrderWindowActions }) {
  const t = useBuyingWords()
  const locale = useLocale()
  const { draft, seesCost } = model
  const locked = model.kind === 'DRAFT'
  const set = (key: string, next: Partial<WindowLine>) => actions.onDraft({ lines: draft.lines.map((line) => (line.key === key ? { ...line, ...next } : line)) })
  const open = withoutPrice(draft.lines, seesCost)
  return (
    <div className="fw-bn-box">
      <table className="fw-bn-table fw-bn-lines">
        <thead>
          <tr>
            <th scope="col">{t('col.what')}</th>
            <th scope="col" className="fw-bn-num">
              {t('col.howMany')}
            </th>
            {seesCost ? (
              <>
                <th scope="col" className="fw-bn-num">
                  {t('col.price')}
                </th>
                <th scope="col" className="fw-bn-num">
                  {t('col.sum')}
                </th>
              </>
            ) : null}
            {locked ? null : <th scope="col" aria-label={t('col.remove')} />}
          </tr>
        </thead>
        <tbody>
          {draft.lines.map((line) => {
            const sum = lineSum(line, currency)
            return (
              <tr key={line.key}>
                <td>
                  <b>{[line.item.name, line.colour?.name].filter(Boolean).join(', ')}</b>
                  <span className="fw-bn-hint">{whatFor(line, t)}</span>
                  {line.replacement ? <span className="fw-bn-warn">{line.replacement.supplier ? t('window.replacement', { supplier: line.replacement.supplier }) : t('window.replacementHidden')}</span> : null}
                </td>
                <td className="fw-bn-num" data-label={t('col.howMany')}>
                  <span className="fw-bn-amount">
                    <Input size="sm" inputMode="decimal" disabled={locked} aria-label={t('window.howManyOf', { thing: line.item.name })} aria-invalid={typedQuantity(line.quantity) === null || wrongQuantity(line) !== null} value={line.quantity} onChange={(event) => set(line.key, { quantity: event.target.value })} />
                    <span className="fw-bn-hint">{t(`uom.${line.uom}`)}</span>
                  </span>
                  <Doubt text={line.quantity} />
                  <Wrong said={wrongQuantity(line)} />
                </td>
                {seesCost ? (
                  <>
                    <td className="fw-bn-num" data-label={t('col.price')}>
                      <Input size="sm" inputMode="decimal" disabled={locked} suffix={currency === 'EUR' ? '€' : currency} aria-label={t('window.priceOf', { thing: line.item.name })} aria-invalid={badPrice(line)} placeholder={t('window.asAgreed')} value={line.price} onChange={(event) => set(line.key, { price: event.target.value })} />
                      <Doubt text={line.price} />
                      <Wrong said={badPrice(line) ? { key: 'window.wrong.price' } : null} />
                    </td>
                    <td className="fw-bn-num" data-label={t('col.sum')}>
                      {sum === null ? '–' : money(sum, currency, locale)}
                    </td>
                  </>
                ) : null}
                {locked ? null : (
                  <td className="fw-bn-num">
                    <Button size="sm" variant="quiet" aria-label={t('window.remove', { thing: line.item.name })} onClick={() => actions.onDraft({ lines: draft.lines.filter((entry) => entry.key !== line.key) })}>
                      <X size={14} aria-hidden />
                    </Button>
                  </td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
      <div className="fw-bn-after">
        {locked ? (
          <a className="fw-bn-link" href={`${model.prefix}/purchasing/orders/${model.draftOrder?.id ?? ''}?tab=lines`}>
            {t('window.changeOnOrder')}
          </a>
        ) : model.adding ? (
          <SuggestField
            value={model.adding.q}
            onChange={actions.onFind}
            open={model.adding.found !== null}
            items={(model.adding.found ?? []).map((thing) => ({ id: `${thing.item.id}:${thing.colour?.id ?? '-'}`, name: [thing.item.name, thing.colour?.name].filter(Boolean).join(', '), desc: `${thing.item.code}${thing.sold ? '' : ` · ${t('window.notSold')}`}`, onSelect: () => actions.onAdd(thing) }))}
            note={model.adding.found?.length === 0 ? t('window.noThing') : undefined}
            ariaLabel={t('window.another', { supplier: model.facts.status === 'ready' ? model.facts.value.supplier.name : '' })}
            placeholder={t('window.typeThing')}
          />
        ) : (
          <Button size="sm" variant="link" className="fw-bn-another" onClick={() => actions.onFind('')}>
            <Plus size={14} aria-hidden /> {t('window.another', { supplier: model.facts.status === 'ready' ? model.facts.value.supplier.name : '' })}
          </Button>
        )}
        {seesCost ? <b className="fw-bn-total">{money(orderSum(draft.lines, currency), currency, locale)}</b> : null}
      </div>
      {open.length > 0 ? <p className="fw-bn-note">{t('window.noPrice', { count: open.length, things: open.map((line) => line.item.name).join(', ') })}</p> : null}
    </div>
  )
}

function whatFor(line: WindowLine, t: ReturnType<typeof useBuyingWords>): string {
  if (line.orders.length > 0) return t('for.order', { count: line.orders.length, orders: line.orders.join(', ') })
  if (line.askedBy) return t('for.asked', { name: line.askedBy })
  if (line.always) return t('for.shelf')
  return line.item.code
}

// ---- how ----
function Ways({ model, actions }: { readonly model: OrderWindowModel; readonly actions: OrderWindowActions }) {
  const { selectableCard } = useDsWords()
  const t = useBuyingWords()
  const facts = model.facts.status === 'ready' ? model.facts.value : null
  if (!facts) return null
  const { how } = model.draft
  const about = (way: OrderHow): string => {
    if (way === 'PHONE') return t('how.phone')
    if (way === 'WHATSAPP') return facts.contact?.phone ? t('how.chatTo', { phone: facts.contact.phone }) : t('how.chat')
    return facts.mail.ready ? t('how.mailTo', { address: facts.contact?.email ?? '' }) : t(`how.why.${facts.mail.why ?? 'NO_MAILBOX'}`)
  }
  const reads = supplierReads({ facts, lines: model.draft.lines, needDate: model.draft.needDate, note: model.draft.note, how, number: model.draftOrder?.number ?? null, numberComes: t('window.numberComes') })
  return (
    <>
      <div className="fw-bn-ways" role="radiogroup" aria-label={t('how.label')}>
        <span className="fw-bn-label">{t('how.label')}</span>
        <div className="fw-bn-three">
          {ORDER_HOWS.map((way) => (
            <SelectableCard labels={selectableCard} key={way} role="radio" title={t(`how.${way}`)} selected={how === way} heldReason={way === 'MAIL' && !facts.mail.ready ? about('MAIL') : null} onSelect={() => actions.onDraft({ how: way })}>
              {about(way)}
            </SelectableCard>
          ))}
        </div>
      </div>
      {facts.mail.why === 'NO_CONTACT' || facts.mail.why === 'NO_ADDRESS' ? (
        <p className="fw-bn-hint">
          <a className="fw-bn-link" href={`${model.prefix}/purchasing/suppliers/${facts.supplier.id}?tab=contacts`}>
            {t('how.addContact', { supplier: facts.supplier.name })}
          </a>
        </p>
      ) : null}
      {reads ? (
        <figure className="fw-bn-reads">
          <figcaption>{t(facts.language === 'it' ? 'reads.italian' : 'reads.english', { name: facts.contact?.name ?? facts.supplier.name })}</figcaption>
          <pre lang={facts.language}>{reads}</pre>
          <p className="fw-bn-hint">{t(how === 'MAIL' ? 'reads.withPaper' : 'reads.youSend')}</p>
        </figure>
      ) : null}
      <p className="fw-bn-hint">{t(`how.after.${how}`)}</p>
    </>
  )
}

// ---- a new order: from whom ----
function PickSupplier({ model, actions }: { readonly model: OrderWindowModel; readonly actions: OrderWindowActions }) {
  const t = useBuyingWords()
  const pick = model.pick!
  // Goods come to a plant: without one there is nothing to order for, and the window leads to the first.
  const noSite = pick.read && pick.sites.length === 0 ? noSiteYet(model.prefix, model.mayAddSite, t, 'window', model.companyId) : null
  return (
    <WindowShell
      open
      onClose={actions.onClose}
      width={520}
      icon={ShoppingCart}
      tone="violet"
      title={pick.thing ? t('window.newFor', { thing: pick.thing }) : t('window.new')}
      subtitle={t('window.newHint')}
      // A sample order names its style and its round: it is made in a window of its own.
      more={
        <Button variant="quiet" asChild>
          <Link href={`${model.prefix}/purchasing/sourcing?new=1`}>{t('window.sample')}</Link>
        </Button>
      }
    >
      <div className="fw-bn-stack">
        {model.facts.status === 'error' ? <Banner tone="danger" title={t('window.readFailed')} /> : null}
        {noSite ? (
          <Banner tone="warning" title={noSite.title}>
            <div className="fw-bn-stack">
              {noSite.description}
              {noSite.action ? <span>{noSite.action}</span> : null}
            </div>
          </Banner>
        ) : null}
        {pick.sites.length > 1 ? (
          <Field label={t('window.site')}>
            <Select value={pick.siteId} onChange={(event) => actions.onSite(event.target.value)}>
              {pick.sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <Field label={t('window.from')}>
          <Input type="search" autoFocus value={pick.q} placeholder={t('window.fromType')} onChange={(event) => actions.onSearch(event.target.value)} />
        </Field>
        <ul className="fw-bn-picks">
          {pick.found.map((supplier) => (
            <li key={supplier.id}>
              <Button block heldReason={pick.siteId !== '' ? null : noSite ? noSite.title : t('window.reading')} onClick={() => actions.onSupplier(supplier.id)}>
                {supplier.tradeName ?? supplier.legalName}
              </Button>
            </li>
          ))}
        </ul>
        {pick.found.length === 0 && pick.q ? <p className="fw-bn-hint">{t('window.nobody')}</p> : null}
        {model.mayAddSupplier ? <NewSupplier prefix={model.prefix} /> : null}
      </div>
    </WindowShell>
  )
}

/** Why the press did not go. What our own company's data lacks is named, and typed in another tab: this window keeps what stands in it. */
function WhyNot({ model }: { readonly model: OrderWindowModel }) {
  const t = useBuyingWords()
  const locale = useLocale()
  const { problem, draft, prefix, mayWriteCompany } = model
  if (!problem) return null
  if (!problem.company) return <Banner tone="danger" title={t(problem.key, problem.params)} />
  const what = new Intl.ListFormat(locale, { type: 'conjunction' }).format(problem.company.map((need) => t(`window.company.${need}`)))
  return (
    <Banner
      tone="danger"
      title={t(problem.key, { what })}
      action={
        mayWriteCompany ? (
          <Button size="sm" asChild>
            <a href={companyNeedHref(prefix, draft.companyId, problem.company)} target="_blank" rel="noopener">
              {t('window.company.write')}
            </a>
          </Button>
        ) : undefined
      }
    >
      {t(mayWriteCompany ? 'window.company.then' : 'window.company.ask')}
    </Banner>
  )
}

/** Under a field: what is wrong with the number in it, where the eye is. */
function Wrong({ said }: { readonly said: Phrase | null }) {
  const t = useBuyingWords()
  return said ? (
    <span className="fw-bn-wrong" role="status">
      {t(said.key, said.params)}
    </span>
  ) : null
}
