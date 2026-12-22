import { Copy, ExternalLink, Hand, MessageCircle, MoreHorizontal, Package, RefreshCw, Route, RotateCcw } from 'lucide-react'
import Link from 'next/link'
import { Button } from '@nexus/ui/primitives'
import { Card, EmptyState, Menu, type MenuItemDef } from '@nexus/ui/components'
import type { Pack, PackagesRead, Place, Sent } from '../api'
import { barOf, isHidden, mainActOf, noWhy, orderHref, orderName, ordersName, packageHref, packName, sentBar, shareText, sharesOf, trackOf, waitsIn, whatsappHref, type Track } from '../model'
import type { PackageWords } from '../words'
import { MiniBar, Pictures, StageChip } from './parts'

/** "My packages" and "Arrived": one row for each package, and for each delivery the factory sent by itself. A row has the one act of its state. */
export interface PackageListProps {
  readonly words: PackageWords
  readonly prefix: string
  readonly tab: 'mine' | 'arrived'
  readonly read: PackagesRead
  readonly busy: string | null
  readonly onTakeBack: (pack: Pack) => void
  readonly onStop: (pack: Pack) => void
  readonly onAgain: (pack: Pack) => void
  readonly onCopy: (track: Track) => void
}

export function PackageListView({ words, prefix, tab, read, busy, onTakeBack, onStop, onAgain, onCopy }: PackageListProps) {
  const { t } = words
  if (read.packages.length + read.sent.length === 0)
    return (
      <Card padded>
        <EmptyState icon={<Package size={22} aria-hidden />} title={t(tab === 'mine' ? 'list.noneMine' : 'list.noneArrived')} description={t(tab === 'mine' ? 'list.noneMineText' : 'list.noneArrivedText')} />
      </Card>
    )
  return (
    <Card className="fw-ppk-list">
      <ul className="fw-ppk-packs">
        {read.packages.map((pack) => (
          <PackRow key={pack.id} {...{ words, prefix, pack, onTakeBack, onStop, onAgain, onCopy }} busy={busy === pack.id} />
        ))}
        {read.sent.map((sent) => (
          <SentRow key={sent.shipmentId} {...{ words, prefix, sent, onCopy }} />
        ))}
      </ul>
    </Card>
  )
}

/** What stands under the place: when it leaves, comes, or came; or why not. */
function whenOf(words: PackageWords, pack: Pack): string | null {
  const { t, day, isToday } = words
  if (pack.stage === 'REFUSED' && pack.refusal) return noWhy(pack, words.locale)
  const arrived = pack.shipments.flatMap((shipment) => (shipment.arrivedAt ? [shipment.arrivedAt] : [])).sort().at(-1)
  if (pack.stage === 'ARRIVED' && arrived) return t('list.arrivedOn', { day: day(arrived) })
  const comes = pack.shipments.flatMap((shipment) => (shipment.expectedOn ? [shipment.expectedOn] : [])).sort().at(-1)
  if (pack.stage === 'ON_THE_WAY') return comes ? t('list.comes', { day: day(comes) }) : null
  const waits = waitsIn(pack)
  if (waits) return waits.day ? t('list.waitsPiece', { count: waits.count, day: day(waits.day) }) : t('list.waitsNoDay', { count: waits.count })
  if ((pack.stage === 'CONFIRMED' || pack.stage === 'PACKING') && pack.leavesOn) return isToday(pack.leavesOn) ? t('list.leavesToday') : t('list.leaves', { day: day(pack.leavesOn) })
  return null
}

const placeName = (words: PackageWords, to: Place): string => (to === null ? words.t('form.collects') : isHidden(to) ? words.t('form.hidden') : to.name)

function shareItems(words: PackageWords, name: string, track: Track | null, onCopy: (track: Track) => void): MenuItemDef[] {
  const { t } = words
  if (!track) return []
  return [
    { id: 'copy', label: t('list.copy'), icon: <Copy size={16} aria-hidden />, onSelect: () => onCopy(track) },
    { id: 'whatsapp', label: t('list.whatsapp'), icon: <MessageCircle size={16} aria-hidden />, href: whatsappHref(shareText(name, track)), target: '_blank' },
  ]
}

function PackRow({ words, prefix, pack, busy, onTakeBack, onStop, onAgain, onCopy }: Omit<PackageListProps, 'read' | 'tab' | 'busy'> & { readonly pack: Pack; readonly busy: boolean }) {
  const { t } = words
  const name = packName(t, pack.seq)
  const href = packageHref(prefix, pack.id)
  const act = mainActOf(pack)
  const track = trackOf(pack.shipments)
  const items: MenuItemDef[] = [
    ...(pack.stage === 'ON_THE_WAY' ? shareItems(words, name, track, onCopy) : []),
    ...(act !== 'TAKE_BACK' && pack.may.takeBack ? [{ id: 'back', label: t('band.takeBack'), icon: <RotateCcw size={16} aria-hidden />, onSelect: () => onTakeBack(pack) }] : []),
    ...(pack.may.change && pack.stage !== 'CHANGED' ? [{ id: 'change', label: t('band.change'), icon: <RefreshCw size={16} aria-hidden />, href: `${prefix}/packages?change=${encodeURIComponent(pack.id)}` }] : []),
    { id: 'open', label: t('list.openIt'), icon: <ExternalLink size={16} aria-hidden />, href },
  ]
  return (
    <li className={`fw-ppk-pack${pack.stage === 'CHANGED' ? ' is-asking' : ''}`}>
      <Pictures shares={sharesOf(pack)} />
      <span className="fw-ppk-what">
        <strong>
          <Link href={href}>{name}</Link>
        </strong>
        <span>
          {t('pieces', { count: pack.pieces })} · {pack.orders.length === 1 ? <Link href={orderHref(prefix, pack.orders[0]!.id)}>{orderName(t, pack.orders[0]!)}</Link> : ordersName(t, pack.orders)}
        </span>
      </span>
      <span className="fw-ppk-what">
        <strong className="is-plain">{placeName(words, pack.to)}</strong>
        <span>{whenOf(words, pack)}</span>
      </span>
      <span className="fw-ppk-state">
        <StageChip stage={pack.stage} t={t} />
        <MiniBar steps={barOf(pack)} bad={pack.stage === 'REFUSED' || pack.stage === 'CAME_BACK'} />
      </span>
      <span className="fw-ppk-acts">
        {act === 'LOOK' ? (
          <Button asChild variant="primary" size="sm">
            <Link href={href}>{t('list.look')}</Link>
          </Button>
        ) : null}
        {act === 'TRACK' && track ? <TrackButton words={words} track={track} onCopy={onCopy} /> : null}
        {act === 'TAKE_BACK' ? (
          <Button size="sm" disabled={busy} onClick={() => onTakeBack(pack)}>
            <RotateCcw size={14} aria-hidden />
            {t('band.takeBack')}
          </Button>
        ) : null}
        {act === 'STOP' ? (
          <Button size="sm" disabled={busy} onClick={() => onStop(pack)}>
            <Hand size={14} aria-hidden />
            {t('band.stop')}
          </Button>
        ) : null}
        {act === 'AGAIN' ? (
          <Button size="sm" onClick={() => onAgain(pack)}>
            <RefreshCw size={14} aria-hidden />
            {t('band.again')}
          </Button>
        ) : null}
        <Menu label={<MoreHorizontal size={16} aria-hidden />} items={items} align="right" triggerProps={{ 'aria-label': t('list.actions', { name }) }} />
      </span>
    </li>
  )
}

/** The carrier's own page when there is one; else the number, to copy. */
export function TrackButton({ words, track, onCopy }: { readonly words: PackageWords; readonly track: Track; readonly onCopy: (track: Track) => void }) {
  const { t } = words
  return track.url ? (
    <Button asChild size="sm">
      <a href={track.url} target="_blank" rel="noopener noreferrer">
        <Route size={14} aria-hidden />
        {t('list.track')}
      </a>
    </Button>
  ) : (
    <Button size="sm" onClick={() => onCopy(track)}>
      <Copy size={14} aria-hidden />
      {track.number}
    </Button>
  )
}

function SentRow({ words, prefix, sent, onCopy }: { readonly words: PackageWords; readonly prefix: string; readonly sent: Sent; readonly onCopy: (track: Track) => void }) {
  const { t, day } = words
  const track = trackOf([{ stage: 'ON_THE_WAY', tracking: sent.tracking }])
  const first = sent.orders[0]
  const name = first ? orderName(t, first) : t('nameNone')
  const when = sent.arrivedAt ? t('list.arrivedOn', { day: day(sent.arrivedAt) }) : sent.expectedOn ? t('list.comes', { day: day(sent.expectedOn) }) : null
  const place = sent.to === null ? null : 'hidden' in sent.to ? t('form.hidden') : [sent.to.name, sent.to.city].filter(Boolean).join(', ')
  return (
    <li className="fw-ppk-pack">
      <Pictures shares={sent.shares} />
      <span className="fw-ppk-what">
        <strong>{first ? <Link href={`${orderHref(prefix, first.id)}?tab=shipments`}>{sent.orders.length === 1 && first.seq !== null ? t('orderShort', { seq: first.seq }) : ordersName(t, sent.orders)}</Link> : name}</strong>
        <span>
          {t('pieces', { count: sent.pieces })} · {t('list.byItself')}
        </span>
      </span>
      <span className="fw-ppk-what">
        <strong className="is-plain">{place}</strong>
        <span>{sent.viaWarehouse ? t('list.sentPackage', { place: sent.viaWarehouse }) : when}</span>
      </span>
      <span className="fw-ppk-state">
        <StageChip stage={sent.stage === 'WAITS' ? 'CONFIRMED' : sent.stage} t={t} />
        <MiniBar steps={sentBar(sent)} bad={sent.stage === 'CAME_BACK'} />
      </span>
      <span className="fw-ppk-acts">
        {track && sent.stage === 'ON_THE_WAY' ? <TrackButton words={words} track={track} onCopy={onCopy} /> : null}
        {track && sent.stage === 'ON_THE_WAY' ? <Menu label={<MoreHorizontal size={16} aria-hidden />} items={shareItems(words, name, track, onCopy)} align="right" triggerProps={{ 'aria-label': t('list.actions', { name }) }} /> : null}
      </span>
    </li>
  )
}
