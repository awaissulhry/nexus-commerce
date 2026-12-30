'use client'

import Link from 'next/link'
import { ArrowRight, Clock, Hand, ListChecks, MapPin, ShoppingCart, X } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Skeleton, Tag } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../lib/i18n/format'
import { writtenOrderOf } from '../../../../_shared/buying/cover'
import { dayAt } from '../../../../_shared/buying/model'
import { KindTile } from '../../view/KindTile'
import type { Hold, StockItem } from '../api'
import { actSaid, awayOf, coverWords, holdDoorOf, holdsOf, sameRef, sourcesOf, stillToAsk, thingName, usableOf } from '../model'
import { useStockWords } from '../../words'
import type { Say } from '../say'
import { ActBackButton, actUnder } from './Acts'
import type { NowAct, NowModel } from './NowView'

/** One material beside the list: where it is, the three numbers, who waits for it, every act, and what happened last with its way back. View only. */
export function ItemPane({ model, say, onAction }: { readonly model: NowModel; readonly say: Say; readonly onAction: NowAct }) {
  const { t } = say
  const { item, open } = model
  if (model.itemFailed) return <Banner tone="danger" title={t('readFailed')} action={<Button size="sm" onClick={() => onAction({ type: 'retry' })}>{t('again')}</Button>} />
  if (!item || !open || !sameRef(open, { siteId: item.site.id, itemId: item.item.id, colourId: item.colour?.id ?? null })) return <Skeleton height={280} />
  const uom = item.item.baseUom
  const sources = sourcesOf(item.lying)
  const [first, ...others] = sources
  const finished = item.item.kind === 'FINISHED'
  const { missing } = item.numbers
  const usable = usableOf(item)
  const written = writtenOrderOf(item.cover)
  const bought = [item.supplier ? t('pane.from', { name: item.supplier.name }) : null, item.usualOrder ? t('pane.usual', { quantity: say.amount(item.usualOrder.quantity, item.usualOrder.uom) }) : null, item.always ? t('pane.always', { quantity: say.amount(item.always, uom) }) : null].filter(Boolean).join(' · ')
  const buy = !finished && model.rights.buy ? (
    <Button size="sm" variant={model.rights.buy === 'ORDER' && stillToAsk(item.cover, 'ORDER') ? 'primary' : 'secondary'} onClick={() => onAction({ type: 'buy', ref: open })}>
      <ShoppingCart size={14} aria-hidden /> {t(`now.buy.${model.rights.buy}`)}
    </Button>
  ) : null
  return (
    <div className="fw-bn-stack">
      <div className="fw-sn-panehead">
        <KindTile kind={item.item.kind} tone={missing ? 'red' : undefined} />
        <span>
          <b>{thingName(item)}</b>
          <span className="fw-bn-hint">{bought || item.item.code}</span>
        </span>
        <Button size="sm" variant="quiet" className="fw-sn-panex" aria-label={t('close')} onClick={() => onAction({ type: 'open', ref: null })}>
          <X size={14} aria-hidden />
        </Button>
      </div>
      <div className="fw-sn-where">
        <span>{t(first ? 'pane.here' : 'now.nowhere')}</span>
        {first ? <b className="fw-sn-code">{first.code}</b> : null}
      </div>
      {others.length > 0 ? (
        <ul className="fw-sn-places">
          {sources.map((source) => (
            <li key={source.key}>
              <b className="fw-sn-code">{source.code}</b>
              <span className="fw-bn-hint">{source.lots.map((lot) => lot.code).join(', ')}</span>
              {source.onHold ? <Tag tone="warning">{t('onHold')}</Tag> : null}
              <span className="fw-bn-num">{say.amount(source.quantity, uom)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="fw-sn-numbers">
        <Figure words={t('pane.there')} value={say.amount(item.numbers.there, uom)} />
        {item.numbers.forOrders === null ? null : <Figure words={t('pane.needed')} value={say.amount(item.numbers.forOrders, uom)} />}
        {finished ? null : missing ? <Figure words={t('pane.missing')} value={say.amount(missing, uom)} bad /> : <Figure words={t('pane.free')} value={say.amount(item.numbers.free, uom)} />}
      </div>
      {!finished && item.numbers.forOrders === null ? <p className="fw-bn-hint">{t('pane.notCounted')}</p> : null}
      {coverWords(item.cover, say, uom).length > 0 ? <p className="fw-bn-hint">{coverWords(item.cover, say, uom).join(' · ')}</p> : null}
      {item.short ? <ShortNote item={item} say={say} prefix={model.prefix} orders={model.permissions.includes('orders.view')} /> : null}
      {holdsOf(item.lying).map((hold) => (
        <Banner key={`${hold.why}-${hold.note ?? ''}`} tone="warning" icon={<Hand size={16} aria-hidden />} title={t(`hold.${hold.why}`)}>
          <span className="fw-bn-hint">
            {[hold.words ? hold.words[say.locale === 'it' ? 'it' : 'en'] : null, hold.note, hold.place].filter(Boolean).join(' · ')}
            {hold.lot ? (
              <>
                {' · '}
                <Link className="fw-bn-link" href={`${model.prefix}/warehouse/lots/${hold.lot.id}`}>
                  {t('now.lot', { code: hold.lot.code })}
                </Link>
                <HoldAnswer why={hold.why} lot={hold.lot} model={model} />
              </>
            ) : null}
          </span>
        </Banner>
      ))}
      {Number(item.numbers.away) > 0 ? <p className="fw-bn-hint">{t('pane.away', { quantity: say.amount(item.numbers.away, uom), where: awayOf(item.lying).join(', ') })}</p> : null}
      {Number(item.numbers.ofCustomers) > 0 ? <p className="fw-bn-hint">{t('pane.ofCustomers', { quantity: say.amount(item.numbers.ofCustomers, uom) })}</p> : null}
      <div className="fw-sn-acts">
        {model.rights.buy === 'ORDER' && written ? (
          <Link className="nds-btn primary sm" href={`${model.prefix}/purchasing/orders/${written.id}`}>
            {t('now.openOrder', { order: written.number })}
          </Link>
        ) : null}
        {buy}
        {item.may.give ? (
          <Button size="sm" disabled={Number(usable) <= 0} onClick={() => onAction({ type: 'give', ref: open })}>
            <ArrowRight size={14} aria-hidden /> {t('now.give')}
          </Button>
        ) : null}
        {item.may.move ? (
          <Button size="sm" disabled={sources.length === 0} onClick={() => onAction({ type: 'move', ref: open })}>
            <MapPin size={14} aria-hidden /> {t('now.move')}
          </Button>
        ) : null}
        {item.may.count ? (
          <Button size="sm" onClick={() => onAction({ type: 'count', scope: open })}>
            <ListChecks size={14} aria-hidden /> {t('now.countIt')}
          </Button>
        ) : null}
      </div>
      <section aria-label={t('pane.happened')}>
        <h3 className="fw-bn-label">{t('pane.happened')}</h3>
        {item.acts.length === 0 ? <p className="fw-bn-hint">{t('pane.nothingYet')}</p> : null}
        <ul className="fw-sn-happened">
          {item.acts.map((act) => {
            const what = actSaid(act)
            const thing = act.things[0]
            return (
              <li key={act.id}>
                <span>
                  {thing ? <b className="fw-bn-num">{act.kind === 'MOVED' ? say.amount(thing.quantity, thing.uom) : say.signed(thing.quantity, thing.uom)}</b> : null} {t(what.key, what.params)}
                  <span className="fw-bn-hint">{actUnder(act, say)}</span>
                </span>
                <ActBackButton act={act} prefix={model.prefix} say={say} undoing={model.undoing} onUndo={(one) => onAction({ type: 'undo', act: one })} onTakeBack={(one) => onAction({ type: 'takeBack', act: one })} />
              </li>
            )
          })}
        </ul>
        {item.acts.length > 0 ? (
          <Link className="fw-bn-link" href={`${model.prefix}/warehouse/moves?thing=${item.item.id}${item.colour ? `&of=${item.colour.id}` : ''}&at=${item.site.id}`}>
            {t('pane.all')}
          </Link>
        ) : null}
      </section>
      {finished ? null : (
        <Link className="fw-bn-link" href={`${model.prefix}/products/materials/${item.item.id}`}>
          {t('pane.material')}
        </Link>
      )}
    </div>
  )
}

function Figure({ words, value, bad }: { readonly words: string; readonly value: string; readonly bad?: boolean }) {
  return (
    <span className="fw-sn-figure" data-bad={bad ? '' : undefined}>
      <b className="fw-bn-num">{value}</b>
      <span>{words}</span>
    </span>
  )
}

/** Who waits for it, where in the work, and what is on its way: "Order 0112 needs it at Stitching on 28/12. 200 come on 23/12." */
function ShortNote({ item, say, prefix, orders }: { readonly item: StockItem; readonly say: Say; readonly prefix: string; readonly orders: boolean }) {
  const { t, locale } = say
  const short = item.short!
  const day = (value: string) => formatDate(dayAt(value), { locale })
  const comes = short.arrivals.filter((arrival) => !arrival.draft && arrival.day)
  // Somebody wrote the order and it did not go: "nothing is on its way" would send a second person to order it.
  const written = Number(item.cover?.written ?? '0') > 0
  return (
    <Banner tone="warning" icon={<Clock size={16} aria-hidden />} title={t(short.step ? 'pane.needsStep' : 'pane.needs', { order: short.orderNumber, step: short.step ?? '', day: day(short.day) })}>
      <span className="fw-bn-hint">
        {comes.length === 0 ? (written ? null : t('pane.nothingComes')) : comes.slice(0, 2).map((arrival) => t(arrival.overdue ? 'pane.late' : 'pane.comes', { quantity: say.amount(arrival.quantity, item.item.baseUom), day: day(arrival.day!), order: arrival.purchaseOrderNumber ?? '' })).join(' ')}
        {orders ? (
          <>
            {' '}
            <Link className="fw-bn-link" href={`${prefix}/sales/orders/${short.orderId}`}>
              {t('deliveries.openOrder')}
            </Link>
          </>
        ) : null}
      </span>
    </Banner>
  )
}

/** The next step for what is on hold: the result of its test, or its release. */
function HoldAnswer({ why, lot, model }: { readonly why: Hold['why']; readonly lot: { readonly id: string }; readonly model: Pick<NowModel, 'prefix' | 'permissions'> }) {
  const t = useStockWords()
  const door = holdDoorOf(why, lot, 1, model.prefix, model.permissions)
  // The lot itself stands beside it already.
  if (!door || (door.key !== 'result' && door.key !== 'release')) return null
  return (
    <>
      {' · '}
      <Link className="fw-bn-link" href={door.href}>
        {t(`waits.door.${door.key}`)}
      </Link>
    </>
  )
}
