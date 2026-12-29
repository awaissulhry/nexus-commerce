import { Factory, MapPin, Search } from 'lucide-react'
import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { Button, Checkbox, FilterChip, Input } from '@nexus/ui/primitives'
import { Card, Disclosure, EmptyState } from '@nexus/ui/components'
import { NumberStepper } from '../../../../lib/number-field/NumberField'
import type { PieceRow, WarehouseRow, WarehouseShare } from '../api'
import { boxHeld, canTick, FILTERS, openGroups, orderHref, orderName, ordersName, packageHref, packName, pieceName, pieceUnder, rowKey, shareKey, singlesOf, type Draft, type Filter, type ListAsk, type ShownList } from '../model'
import type { PackageWords } from '../words'
import { PiecePicture, Pictures, ReadyChip } from './parts'

/**
 * "Ready to send": every piece of this customer that can go now or soon, and its boxes in our warehouse. A tick puts it in the package;
 * what is in a package already says in which. A box goes on whole with one tick, or single pieces of it, each with a tick of its own: the
 * others stay there. A long box shows its pieces when it is asked.
 */
export interface ReadyViewProps {
  readonly words: PackageWords
  readonly prefix: string
  readonly list: ShownList
  readonly ask: ListAsk
  readonly draft: Draft
  readonly orderWords: string | null
  readonly onAsk: (next: Partial<ListAsk>) => void
  readonly onPick: (row: PieceRow, quantity: number) => void
  readonly onBox: (box: WarehouseRow, on: boolean) => void
  readonly onShare: (box: WarehouseRow, share: WarehouseShare, quantity: number) => void
  /** The customer's own customer an order is for; null: none is linked, or this person does not read the book. */
  readonly nameOf: (orderId: string) => string | null
  readonly mayPick: boolean
}

export function ReadyView({ words, prefix, list, ask, draft, orderWords, onAsk, onPick, onBox, onShare, nameOf, mayPick }: ReadyViewProps) {
  const { t } = words
  const nothing = list.counts.ALL === 0 && list.taken.length === 0 && ask.query === '' && ask.order === null
  // What has a day comes first, the nearest day on top.
  const waiting = [...[...list.soon].sort((a, b) => a.readyOn!.localeCompare(b.readyOn!)), ...list.late]
  const open = openGroups(list, ask, draft)
  const tick = (row: PieceRow) => <PieceTick key={rowKey(row)} {...{ words, prefix, row, onPick, nameOf, mayPick }} picked={draft.picks[rowKey(row)] ?? 0} />
  return (
    <Card className="fw-ppk-list">
      <div className="fw-ppk-tools">
        <Input type="search" value={ask.query} onChange={(event) => onAsk({ query: event.target.value })} placeholder={t('ready.find')} aria-label={t('ready.find')} leadingIcon={<Search size={16} aria-hidden />} />
        <div className="fw-ppk-chips" role="group" aria-label={t('ready.filters')}>
          {FILTERS.filter((filter) => filter === 'ALL' || list.counts[filter] > 0).map((filter: Filter) => (
            <FilterChip key={filter} pressed={ask.filter === filter} count={list.counts[filter]} onClick={() => onAsk({ filter })}>
              {t(`ready.${filter}`)}
            </FilterChip>
          ))}
        </div>
      </div>
      {orderWords ? (
        <p className="fw-ppk-only">
          {orderWords}
          <Button size="xs" variant="link" onClick={() => onAsk({ order: null })}>
            {t('ready.clear')}
          </Button>
        </p>
      ) : null}
      {nothing ? (
        <EmptyState title={t('ready.noneTitle')} description={t('ready.none')} />
      ) : list.shown === 0 ? (
        <EmptyState
          title={t('ready.noHit')}
          action={
            <Button size="sm" onClick={() => onAsk({ query: '', filter: 'ALL', order: null })}>
              {t('ready.clear')}
            </Button>
          }
        />
      ) : null}
      {list.factory.length > 0 ? (
        <Group icon={<Factory size={16} aria-hidden />} title={t('ready.factory')} note={t('ready.factoryNote')}>
          {list.factory.map(tick)}
        </Group>
      ) : null}
      {list.warehouses.map(({ place, boxes }) => (
        <Group key={place} icon={<MapPin size={16} aria-hidden />} title={t('ready.warehouse', { place })} note={t('ready.warehouseNote')}>
          {boxes.map((box) => (
            <BoxRows key={box.shipmentId} {...{ words, prefix, box, place, onBox, onShare, nameOf, mayPick, draft }} order={ask.order} />
          ))}
        </Group>
      ))}
      {waiting.length > 0 ? (
        <Fold open={open.notReady} title={t('ready.late')} count={waiting.length} note={mayPick ? t('ready.soonNote') : undefined}>
          {waiting.map(tick)}
        </Fold>
      ) : null}
      {list.taken.length > 0 ? (
        <Fold open={open.taken} title={t('ready.taken')} count={list.taken.length}>
          {list.taken.map(tick)}
        </Fold>
      ) : null}
    </Card>
  )
}

const Group = ({ icon, title, note, children }: { readonly icon: ReactNode; readonly title: string; readonly note: string; readonly children: ReactNode }) => (
  <section className="fw-ppk-group" aria-label={title}>
    <h2>
      {icon}
      {title} <span>{note}</span>
    </h2>
    <ul>{children}</ul>
  </section>
)

/** A group that stands folded until it is wanted: its name says how many are in it. */
const Fold = ({ open, title, count, note, children }: { readonly open: boolean; readonly title: string; readonly count: number; readonly note?: string; readonly children: ReactNode }) => (
  <Disclosure
    className="fw-ppk-group fw-ppk-fold"
    open={open}
    summary={
      <>
        <b>{title}</b> <span className="fw-ppk-foldcount">{count}</span>
        {note ? <span> {note}</span> : null}
      </>
    }
  >
    <ul>{children}</ul>
  </Disclosure>
)

function PieceTick({ words, prefix, row, picked, onPick, nameOf, mayPick }: { readonly words: PackageWords; readonly prefix: string; readonly row: PieceRow; readonly picked: number; readonly onPick: ReadyViewProps['onPick']; readonly nameOf: ReadyViewProps['nameOf']; readonly mayPick: boolean }) {
  const { t, day } = words
  const name = pieceName(t, row.piece)
  const open = canTick(row)
  const forWhom = nameOf(row.piece.order.id)
  return (
    <li className={`fw-ppk-row${picked > 0 ? ' is-picked' : ''}${open ? '' : ' is-shut'}`}>
      <span className="fw-ppk-tick">{open && mayPick ? <Checkbox checked={picked > 0} aria-label={t('ready.tick', { name })} onChange={(event) => onPick(row, event.target.checked ? row.quantity : 0)} /> : null}</span>
      <PiecePicture piece={row.piece} />
      <span className="fw-ppk-what">
        <strong>{row.piece.name}</strong>
        <span>{pieceUnder(t, row.piece)}</span>
      </span>
      <span className="fw-ppk-whose">
        <Link href={orderHref(prefix, row.piece.order.id)}>{orderName(t, row.piece.order)}</Link>
        {forWhom ? <span>{t('for', { name: forWhom })}</span> : null}
      </span>
      <span className="fw-ppk-state">
        {row.state === 'READY' ? <ReadyChip>{t('ready.chip')}</ReadyChip> : null}
        {row.state === 'SOON' ? <ReadyChip soon>{row.readyOn ? t('ready.chipSoon', { day: day(row.readyOn) }) : t('ready.chipLate')}</ReadyChip> : null}
        {row.state === 'IN_PACKAGE' && row.inPackage ? <Link href={packageHref(prefix, row.inPackage.id)}>{t('ready.inPackage', { name: packName(t, row.inPackage.seq) })}</Link> : null}
        {row.state === 'PACKING' ? <span>{t('ready.packing')}</span> : null}
      </span>
      <span className="fw-ppk-many">
        {picked > 0 && row.quantity > 1 ? (
          <>
            <NumberStepper size="sm" value={picked} min={1} max={row.quantity} onChange={(next) => onPick(row, next)} aria-label={t('pickPieces', { name })} decrementLabel={t('fewer')} incrementLabel={t('more')} />
            <span>{t('of', { count: row.quantity })}</span>
          </>
        ) : (
          t('pieces', { count: row.quantity })
        )}
      </span>
    </li>
  )
}

/** So many different pieces of a box stand in the list at once; a longer one opens with one press. */
const SHOWN_SINGLES = 6

/** A box in our warehouse: the whole of it with one tick, or single pieces of it below. */
function BoxRows({ draft, onShare, nameOf, ...box }: { readonly words: PackageWords; readonly prefix: string; readonly box: WarehouseRow; readonly place: string; readonly order: string | null; readonly draft: Draft; readonly onBox: ReadyViewProps['onBox']; readonly onShare: ReadyViewProps['onShare']; readonly nameOf: ReadyViewProps['nameOf']; readonly mayPick: boolean }) {
  const { t } = box.words
  const singles = singlesOf(box.box, box.order)
  const pickedHere = singles.some((share) => (draft.some[shareKey(box.box.shipmentId, share)] ?? 0) > 0)
  const [open, setOpen] = useState(false)
  const shown = singles.length <= SHOWN_SINGLES || open || pickedHere
  return (
    <>
      <BoxTick {...box} picked={draft.boxes.includes(box.box.shipmentId)} />
      {shown ? (
        singles.map((share) => <ShareTick key={shareKey(box.box.shipmentId, share)} {...{ words: box.words, prefix: box.prefix, share, nameOf, mayPick: box.mayPick }} picked={draft.some[shareKey(box.box.shipmentId, share)] ?? 0} onPick={(quantity) => onShare(box.box, share, quantity)} />)
      ) : (
        <li className="fw-ppk-row is-single is-more">
          <Button size="sm" variant="link" onClick={() => setOpen(true)}>
            {t('ready.singles', { count: singles.length })}
          </Button>
        </li>
      )}
    </>
  )
}

/** One piece of a box in our warehouse: it goes on its own, the others stay there. The tick takes ONE; the count beside it takes more. */
function ShareTick({ words, prefix, share, picked, onPick, nameOf, mayPick }: { readonly words: PackageWords; readonly prefix: string; readonly share: WarehouseShare; readonly picked: number; readonly onPick: (quantity: number) => void; readonly nameOf: ReadyViewProps['nameOf']; readonly mayPick: boolean }) {
  const { t } = words
  const name = pieceName(t, share.piece)
  const forWhom = nameOf(share.piece.order.id)
  return (
    <li className={`fw-ppk-row is-single${picked > 0 ? ' is-picked' : ''}${share.free > 0 ? '' : ' is-shut'}`}>
      <span className="fw-ppk-tick">{share.free > 0 && mayPick ? <Checkbox checked={picked > 0} aria-label={t('ready.tick', { name })} onChange={(event) => onPick(event.target.checked ? 1 : 0)} /> : null}</span>
      <PiecePicture piece={share.piece} />
      <span className="fw-ppk-what">
        <strong>{share.piece.name}</strong>
        <span>{pieceUnder(t, share.piece)}</span>
      </span>
      <span className="fw-ppk-whose">
        <Link href={orderHref(prefix, share.piece.order.id)}>{orderName(t, share.piece.order)}</Link>
        {forWhom ? <span>{t('for', { name: forWhom })}</span> : null}
      </span>
      <span className="fw-ppk-state">
        {share.asked.map((entry) => (
          <Link key={entry.id} href={packageHref(prefix, entry.id)}>
            {t('ready.someIn', { count: entry.quantity, name: packName(t, entry.seq) })}
          </Link>
        ))}
      </span>
      <span className="fw-ppk-many">
        {picked > 0 && share.free > 1 ? (
          <>
            <NumberStepper size="sm" value={picked} min={1} max={share.free} onChange={(next) => onPick(next)} aria-label={t('pickPieces', { name })} decrementLabel={t('fewer')} incrementLabel={t('more')} />
            <span>{t('of', { count: share.free })}</span>
          </>
        ) : (
          t('pieces', { count: share.free > 0 ? share.free : share.quantity })
        )}
      </span>
    </li>
  )
}

function BoxTick({ words, prefix, box, place, picked, order, onBox, mayPick }: { readonly words: PackageWords; readonly prefix: string; readonly box: WarehouseRow; readonly place: string; readonly picked: boolean; readonly order: string | null; readonly onBox: ReadyViewProps['onBox']; readonly mayPick: boolean }) {
  const { t } = words
  const held = boxHeld(box, order)
  const names = [...new Set(box.shares.map((share) => pieceName(t, share.piece)))]
  const orders = [...new Map(box.shares.map((share) => [share.piece.order.id, share.piece.order])).values()]
  return (
    <li className={`fw-ppk-row is-box${picked ? ' is-picked' : ''}${held ? ' is-shut' : ''}`}>
      <span className="fw-ppk-tick">{!held && mayPick ? <Checkbox checked={picked} aria-label={t('ready.tickBox', { name: names.join(', ') })} onChange={(event) => onBox(box, event.target.checked)} /> : null}</span>
      <Pictures shares={box.shares} />
      <span className="fw-ppk-what">
        <strong>{names.join(', ')}</strong>
        <span>{held === 'OTHER_ORDERS' ? t('ready.partOther') : held === 'PART' ? t('ready.part') : box.pieces === 1 ? t('ready.oneThere') : t('ready.whole')}</span>
      </span>
      <span className="fw-ppk-whose">{orders.length === 1 ? <Link href={orderHref(prefix, orders[0]!.id)}>{orderName(t, orders[0]!)}</Link> : ordersName(t, orders)}</span>
      <span className="fw-ppk-state">{box.inPackage ? <Link href={packageHref(prefix, box.inPackage.id)}>{t('ready.inPackage', { name: packName(t, box.inPackage.seq) })}</Link> : <ReadyChip>{t('ready.chipHere', { place })}</ReadyChip>}</span>
      <span className="fw-ppk-many">{t('pieces', { count: box.pieces })}</span>
    </li>
  )
}
