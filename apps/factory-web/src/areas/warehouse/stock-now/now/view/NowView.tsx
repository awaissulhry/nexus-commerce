'use client'

import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { ArchiveX, ArrowLeft, Boxes, Hand, ListChecks, MoreHorizontal, Package, PackageCheck, Printer, Search, Shirt, ShoppingCart } from 'lucide-react'
import { Banner, Card, EmptyState, Menu, useNarrow, type MenuItemDef } from '@nexus/ui/components'
import { Button, FilterChip, Input, Skeleton, Tag } from '@nexus/ui/primitives'
import { writtenOrderOf } from '../../../../_shared/buying/cover'
import type { BuyWay } from '../../../../purchasing/buying/order/use-buy-material'
import type { StockCounts } from '../../deliveries/api'
import type { StockRights } from '../../model'
import { KindTile } from '../../view/KindTile'
import { StockTabs } from '../../view/StockTabs'
import type { Act, Beyond, CountScope, ItemRef, NowRow, StockItem, StockNow } from '../api'
import { coverWords, groupsOf, holdDoorOf, refOf, sameRef, STOCK_SHOWS, stillToAsk, thingName, type StockShow } from '../model'
import type { Say } from '../say'
import { ItemPane } from './ItemPane'
import { sized } from '../../../../../lib/size'

export interface NowModel {
  readonly prefix: string
  readonly permissions: readonly string[]
  readonly rights: StockRights & { readonly buy: BuyWay; readonly always: boolean }
  readonly counts: StockCounts | null
  readonly list: StockNow | null
  readonly failed: boolean
  readonly q: string
  readonly show: StockShow
  readonly open: ItemRef | null
  /** Null while the open one is read. */
  readonly item: StockItem | null
  readonly itemFailed: boolean
  readonly undoing: string | null
  readonly manySites: boolean
}
export type NowAction =
  | { readonly type: 'find'; readonly q: string }
  | { readonly type: 'found' }
  | { readonly type: 'show'; readonly show: StockShow }
  | { readonly type: 'open'; readonly ref: ItemRef | null }
  | { readonly type: 'buy'; readonly ref: ItemRef }
  | { readonly type: 'give'; readonly ref: ItemRef }
  /** Something is wrong with it: Quality's hold window, with this lot in it. */
  | { readonly type: 'aside'; readonly lotId: string }
  | { readonly type: 'move'; readonly ref: ItemRef; readonly source?: string }
  | { readonly type: 'count'; readonly scope: CountScope }
  | { readonly type: 'countPlace' }
  | { readonly type: 'always'; readonly ref: ItemRef }
  | { readonly type: 'goods' }
  | { readonly type: 'undo'; readonly act: Act }
  | { readonly type: 'takeBack'; readonly act: Act }
  | { readonly type: 'retry' }
export type NowAct = (action: NowAction) => void

/** Stock › Now: every material and finished piece in one list, where it lies first; the chosen one stands beside it. View only. */
export function NowView({ model, say, onAction }: { readonly model: NowModel; readonly say: Say; readonly onAction: NowAct }) {
  const { t } = say
  const { list, rights, open } = model
  const narrow = useNarrow()
  const groups = list ? groupsOf(list.rows, model.show) : []
  const empty = list !== null && list.rows.length === 0 && list.beyond.length === 0 && model.q === ''
  const goods = rights.receive ? (
    <Button size="sm" variant="primary" onClick={() => onAction({ type: 'goods' })}>
      <PackageCheck size={14} aria-hidden /> {t('deliveries.goodsCame')}
    </Button>
  ) : null
  const pane = open ? <ItemPane model={model} say={say} onAction={onAction} /> : null
  // On a phone the chosen thing takes the place of the list (a window it opens would lie under a drawer); closed, the list stands where it was.
  const alone = narrow && open !== null
  const paneRef = useRef<HTMLElement>(null)
  const came = useRef<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const cameRow = useRef<Element | null>(null)
  const openKey = open ? rowId(open) : null
  useEffect(() => {
    if (!narrow) {
      // Beside the pane the list is narrower and its rows are higher (or low again, once it is closed): the row of the thing stays in sight.
      // The row itself, never its name: what is on hold or of a customer has a row of its own beside the free one of the same thing.
      const row = openKey ? (document.activeElement?.closest('tr[data-chosen]') ?? listRef.current?.querySelector('tr[data-chosen]') ?? null) : cameRow.current
      row?.scrollIntoView({ block: 'nearest' })
      cameRow.current = openKey ? row : null
      came.current = openKey
      return
    }
    if (openKey) {
      came.current = openKey
      paneRef.current?.scrollIntoView({ block: 'start' })
    } else if (came.current) {
      document.getElementById(came.current)?.scrollIntoView({ block: 'center' })
      came.current = null
    }
  }, [narrow, openKey])
  return (
    <div className="fw-bn">
      {list && model.failed ? <Banner tone="warning" title={t('readFailed')} action={<Button size="sm" onClick={() => onAction({ type: 'retry' })}>{t('again')}</Button>} /> : null}
      <Card>
        <StockTabs
          on="now"
          prefix={model.prefix}
          permissions={model.permissions}
          counts={model.counts}
          actions={
            <>
              {rights.count ? (
                <Button size="sm" onClick={() => onAction({ type: 'countPlace' })}>
                  <ListChecks size={14} aria-hidden /> {t('now.count')}
                </Button>
              ) : null}
              {goods}
              <Menu align="right" label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ 'aria-label': t('more') }} items={doors(model, say)} />
            </>
          }
        />
        {list === null ? (
          <div className="fw-bn-pad">
            {model.failed ? <Banner tone="danger" title={t('readFailed')} action={<Button size="sm" onClick={() => onAction({ type: 'retry' })}>{t('again')}</Button>} /> : <Skeleton height={220} />}
          </div>
        ) : empty ? (
          <EmptyState icon={<Boxes size={24} aria-hidden />} title={t('now.nothing')} description={t('now.nothingBody')} action={goods ?? undefined} />
        ) : (
          <>
            <div className="fw-bn-bar" hidden={alone}>
              <div className="fw-bn-chips" role="group" aria-label={t('show')}>
                <span className="fw-bn-hint">{t('show')}</span>
                {STOCK_SHOWS.map((show) => (
                  <FilterChip key={show} size="md" pressed={model.show === show} onClick={() => onAction({ type: 'show', show })}>
                    {t(`now.show.${show}`)}
                    {show === 'missing' || show === 'hold' ? ` ${list.counts[show]}` : ''}
                  </FilterChip>
                ))}
              </div>
              <span className="fw-bn-chips fw-sn-seek">
              {rights.labels ? (
                <Button size="sm" variant="quiet" asChild>
                  <Link href={`${model.prefix}/warehouse/locations`}>
                    <Printer size={14} aria-hidden /> {t('now.labels')}
                  </Link>
                </Button>
              ) : null}
              <Input
                size="sm"
                type="search"
                className="fw-sn-find"
                leadingIcon={<Search size={13} aria-hidden />}
                aria-label={t('now.find')}
                title={t('now.find')}
                placeholder={t('now.findShort')}
                value={model.q}
                onChange={(event) => onAction({ type: 'find', q: event.target.value })}
                onBlur={() => onAction({ type: 'found' })}
              />
              </span>
            </div>
            <div className="fw-sn-split" data-open={open !== null && !narrow ? '' : undefined}>
              <div ref={listRef} className="fw-sn-main fw-bn-list" hidden={alone}>
                {list.beyond.length > 0 ? <BeyondRows rows={list.beyond} prefix={model.prefix} say={say} /> : null}
                {groups.length === 0 && list.beyond.length === 0 ? <EmptyState title={t(model.show === 'missing' && model.q === '' ? 'now.nothingMissing' : model.show === 'hold' && model.q === '' ? 'now.nothingHeld' : 'noMatch')} /> : null}
                {groups.length > 0 ? (
                  <table className="fw-bn-table fw-bn-rows">
                    <thead>
                      <tr>
                        <th scope="col">{t('col.what')}</th>
                        <th scope="col">{t('col.where')}</th>
                        <th scope="col" className="fw-bn-num">
                          {t('col.there')}
                        </th>
                        <th scope="col" className="fw-bn-num">
                          {t('col.forOrders')}
                        </th>
                        <th scope="col" className="fw-bn-num">
                          {t('col.free')}
                        </th>
                        <th scope="col" aria-label={t('acts')} />
                      </tr>
                    </thead>
                    {groups.map((entry) => (
                      <tbody key={entry.group}>
                        <tr className="fw-bn-group">
                          <th scope="rowgroup" colSpan={6}>
                            {t(`now.group.${entry.group}`)} · {entry.rows.length}
                          </th>
                        </tr>
                        {entry.rows.map((row) => (
                          <Row key={row.key} row={row} model={model} say={say} onAction={onAction} />
                        ))}
                      </tbody>
                    ))}
                  </table>
                ) : null}
              </div>
              {pane ? (
                <aside ref={paneRef} className="fw-sn-pane" data-alone={alone ? '' : undefined} aria-label={t('now.pane')}>
                  {alone ? (
                    <Button size="sm" className="fw-sn-back" onClick={() => onAction({ type: 'open', ref: null })}>
                      <ArrowLeft size={14} aria-hidden /> {t('now.back')}
                    </Button>
                  ) : null}
                  {pane}
                </aside>
              ) : null}
            </div>
          </>
        )}
      </Card>
    </div>
  )
}

const rowId = (ref: ItemRef): string => `stock-${ref.siteId}-${ref.itemId}-${ref.colourId ?? ''}`

/** The pages of before that keep what this list leaves out: every column and filter, the hides, the lots with their tests, the places. */
function doors(model: NowModel, { t }: Say): MenuItemDef[] {
  const has = new Set(model.permissions)
  return [
    { id: 'all', label: t('now.longList'), href: `${model.prefix}/warehouse/stock?list=all` },
    { id: 'hides', label: t('now.hides'), href: `${model.prefix}/warehouse/hides` },
    { id: 'lots', label: t('now.lots'), href: `${model.prefix}/warehouse/lots` },
    ...(has.has('inventory.locations.view') ? [{ id: 'places', label: t('now.places'), href: `${model.prefix}/warehouse/locations` }] : []),
  ]
}

function Row({ row, model, say, onAction }: { readonly row: NowRow; readonly model: NowModel; readonly say: Say; readonly onAction: NowAct }) {
  const { t } = say
  const ref = refOf(row)
  const name = thingName(row)
  const chosen = sameRef(ref, model.open)
  const uom = row.item.baseUom
  const written = writtenOrderOf(row.cover)
  const finished = row.group === 'FINISHED'
  const under = finished
    ? row.madeFor.slice(0, 2).map((order) => `${order.number} · ${order.customer}`).join(' · ')
    : [row.owner ? t('now.ofCustomer', { name: row.owner }) : row.supplier, row.lot ? t('now.lot', { code: row.lot.code }) : row.lots > 1 ? t('now.lotCount', { count: row.lots }) : null].filter(Boolean).join(' · ')
  const acts: MenuItemDef[] = [
    { id: 'open', label: t('open'), onSelect: () => onAction({ type: 'open', ref }) },
    ...(!finished && row.hold === null && row.place && model.permissions.includes('inventory.issue') ? [{ id: 'give', label: t('now.give'), onSelect: () => onAction({ type: 'give', ref }) }] : []),
    ...(row.place && model.permissions.includes('inventory.transfer') ? [{ id: 'move', label: t('now.move'), onSelect: () => onAction({ type: 'move', ref, source: `${row.place!.id}|${row.hold ? 'hold' : 'ok'}` }) }] : []),
    ...(!finished && row.hold === null && row.lot && model.permissions.includes('quality.holds.place') ? [{ id: 'aside', label: t('now.aside'), onSelect: () => onAction({ type: 'aside', lotId: row.lot!.id }) }] : []),
    ...(model.rights.count ? [{ id: 'count', label: t('now.countIt'), onSelect: () => onAction({ type: 'count', scope: ref }) }] : []),
    ...(!finished && !row.owner && model.rights.buy ? [{ id: 'buy', label: t(`now.buy.${model.rights.buy}`), onSelect: () => onAction({ type: 'buy', ref }) }] : []),
    ...(!finished && !row.owner && model.rights.always ? [{ id: 'always', label: t('now.always'), onSelect: () => onAction({ type: 'always', ref }) }] : []),
  ]
  const door = row.hold ? holdDoorOf(row.hold.why, row.lot, row.lots, model.prefix, model.permissions) : null
  return (
    <tr id={row.hold || row.owner ? undefined : rowId(ref)} data-chosen={chosen ? '' : undefined}>
      <td>
        <span className="fw-sn-what">
          <KindTile kind={row.item.kind} tone={row.hold || row.missing ? 'red' : undefined} />
          <span>
            <button type="button" className="fw-bn-name fw-sn-open" aria-expanded={chosen} onClick={() => onAction({ type: 'open', ref: chosen ? null : ref })}>
              {name}
            </button>
            <span className="fw-bn-hint">
              {under}
              {row.hides ? (
                <>
                  {under ? ' · ' : ''}
                  <Link className="fw-bn-link" href={`${model.prefix}/warehouse/hides?q=${encodeURIComponent(row.lot?.code ?? row.item.code)}`}>
                    {t('hides', { count: row.hides })}
                  </Link>
                </>
              ) : null}
            </span>
          </span>
        </span>
      </td>
      <td data-label={t('col.where')}>
        {row.place ? (
          <>
            <b className="fw-sn-code">{row.place.code}</b>
            <span className="fw-bn-hint">{[row.place.name === row.place.code ? null : row.place.name, row.places > 1 ? t('now.morePlaces', { count: row.places - 1 }) : null, row.away ? t('now.away', { quantity: say.amount(row.away, uom) }) : null, model.manySites ? row.siteCode : null].filter(Boolean).join(' · ')}</span>
          </>
        ) : (
          <span className="fw-bn-hint">{[t('now.nowhere'), row.away ? t('now.away', { quantity: say.amount(row.away, uom) }) : null].filter(Boolean).join(' · ')}</span>
        )}
      </td>
      <td className="fw-bn-num" data-label={t('col.there')}>
        <b>{say.amount(row.there, uom)}</b>
      </td>
      <td className="fw-bn-num" data-label={t('col.forOrders')}>
        {row.forOrders === null ? '–' : say.amount(row.forOrders, uom)}
      </td>
      <td className="fw-bn-num" data-label={t('col.free')}>
        {row.hold ? (
          <>
            <Tag tone="warning">
              <Hand size={12} aria-hidden /> {t('onHold')}
            </Tag>
            <span className="fw-bn-hint">{t(`waits.${row.hold.why}`)}</span>
            {door ? (
              <Link className="fw-bn-link" href={door.href} aria-label={`${t(`waits.door.${door.key}`)} ${name}`}>
                {t(`waits.door.${door.key}`)}
              </Link>
            ) : null}
          </>
        ) : row.missing ? (
          <>
            <Tag tone={Number(row.cover?.toBuy ?? row.missing) > 0 ? 'danger' : 'warning'}>{t('now.missing', { quantity: say.amount(row.missing, uom) })}</Tag>
            {coverWords(row.cover, say, uom).map((words) => (
              <span key={words} className="fw-bn-hint">
                {words}
              </span>
            ))}
          </>
        ) : row.free === null ? (
          '–'
        ) : (
          say.amount(row.free, uom)
        )}
      </td>
      <td className="fw-bn-end">
        {stillToAsk(row.cover, model.rights.buy) ? (
          <Button size="sm" variant={model.rights.buy === 'ORDER' ? 'primary' : 'secondary'} onClick={() => onAction({ type: 'buy', ref })}>
            <ShoppingCart size={14} aria-hidden /> {t(`now.buy.${model.rights.buy}`)}
          </Button>
        ) : model.rights.buy === 'ORDER' && written ? (
          <Link className="nds-btn sm" href={`${model.prefix}/purchasing/orders/${written.id}`}>
            {t('now.openOrder', { order: written.number })}
          </Link>
        ) : null}
        <Menu align="right" label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ 'aria-label': t('moreOf', { thing: name }) }} items={acts} />
      </td>
    </tr>
  )
}

/** What the search finds that is no material on a shelf: one hide by its tag, a suit in its basket, a box that is packed or on its way. */
function BeyondRows({ rows, prefix, say }: { readonly rows: readonly Beyond[]; readonly prefix: string; readonly say: Say }) {
  const { t, locale } = say
  const line = (row: Beyond) => {
    if (row.kind === 'HIDE') return { icon: ArchiveX, tone: 'orange', name: t('now.beyond.hide', { code: row.code }), under: `${row.name} · ${say.amount(row.quantity, row.uom)}`, where: row.place?.code ?? '–', whereUnder: row.place?.name ?? '', href: `${prefix}/warehouse/hides/${row.id}`, words: t('now.beyond.openHide') }
    if (row.kind === 'BASKET')
      return {
        icon: Shirt,
        tone: 'violet',
        name: [row.what, sized(row.size)].filter(Boolean).join(', '),
        under: [row.orderNumber ? t('deliveries.order', { number: row.orderNumber }) : null, row.customer, t('now.beyond.basket', { name: row.name })].filter(Boolean).join(' · '),
        where: row.where ? row.where[locale === 'it' ? 'it' : 'en'] : '–',
        whereUnder: row.ready ? t('now.beyond.ready') : row.since ? t('now.beyond.since', { when: say.when(row.since) }) : '',
        href: `${prefix}/production/bundles/${row.id}`,
        words: t('now.beyond.openBasket'),
      }
    return { icon: Package, tone: 'blue', name: t('now.beyond.box', { number: row.number, count: row.boxes }), under: [row.customer, row.orderNumber ? t('deliveries.order', { number: row.orderNumber }) : null].filter(Boolean).join(' · '), where: t(`now.beyond.status.${row.status}`), whereUnder: [row.carrier, row.left ? t('now.beyond.left', { when: say.when(row.left) }) : null].filter(Boolean).join(' · '), href: `${prefix}/warehouse/shipments/${row.id}`, words: t('now.beyond.openBox') }
  }
  return (
    <table className="fw-bn-table fw-bn-rows">
      <tbody>
        <tr className="fw-bn-group">
          <th scope="rowgroup" colSpan={3}>
            {t('now.beyond.title')} · {rows.length}
          </th>
        </tr>
        {rows.map((row) => {
          const said = line(row)
          return (
            <tr key={`${row.kind}-${row.id}`}>
              <td>
                <span className="fw-sn-what">
                  <KindTile kind={row.kind} icon={said.icon} tone={said.tone} />
                  <span>
                    <b>{said.name}</b>
                    <span className="fw-bn-hint">{said.under}</span>
                  </span>
                </span>
              </td>
              <td data-label={t('col.where')}>
                <b className="fw-sn-code">{said.where}</b>
                <span className="fw-bn-hint">{said.whereUnder}</span>
              </td>
              <td className="fw-bn-end">
                <Button size="sm" asChild>
                  <Link href={said.href}>{said.words}</Link>
                </Button>
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
