'use client'

import { ArrowLeftRight, ArrowRight, Banknote, Box, Check, FileText, History, MessageSquare, Package, Truck } from 'lucide-react'
import Link from 'next/link'
import { useRef, type ReactNode } from 'react'
import { Button, Pill, RadioCard } from '@nexus/ui/primitives'
import { Banner, Card, KeyValue, type TimelineStep } from '@nexus/ui/components'
import { Timeline } from '../../../../lib/i18n/ds-parts'
import type { Pack, PackLine, PackShipment, Place, Share, Transport, Way } from '../api'
import { barOf, changedLines, chosenWay, invoiceNote, isHidden, noWhy, orderHref, orderName, pieceName, placeLine, steadyLines, STAGE_TONE, type Track } from '../model'
import type { PackageWords } from '../words'
import { TrackButton } from './PackageListView'
import { PieceLine, StageBar, type BarStep } from './parts'

/**
 * One package: how far it is, what the factory changed (old and new side by side, with every way it offers), what is in it, where it goes
 * and what happened. While a change waits, one press answers it: the factory's own pick is chosen already.
 */
export interface PackageViewProps {
  readonly words: PackageWords
  readonly prefix: string
  readonly pack: Pack
  readonly chosen: Readonly<Record<string, string>>
  readonly busy: string | null
  readonly onChoose: (lineId: string, offerId: string) => void
  readonly onCopy: (track: Track) => void
  readonly onReceived: (shipmentId: string, parcelId: string) => void
  readonly onLabel: (file: File) => void
}

export function PackageView({ words, prefix, pack, chosen, busy, onChoose, onCopy, onReceived, onLabel }: PackageViewProps) {
  const { t } = words
  const changed = changedLines(pack)
  const steady = steadyLines(pack)
  const asks = pack.stage === 'CHANGED'
  const note = invoiceNote(t, pack, chosen)
  return (
    <div className="fw-ppk-page">
      {pack.place >= 0 ? (
        <Card padded className="fw-ppk-barcard">
          <StageBar steps={barSteps(words, pack)} label={t('bar.label')} />
          <Headline words={words} pack={pack} />
        </Card>
      ) : null}
      {pack.stage === 'ASKED' ? <Banner tone="info">{t('page.waitsAnswer')}</Banner> : null}
      {pack.stage === 'REFUSED' ? (
        <Banner tone="danger" title={t('page.noTitle')}>
          {noWhy(pack, words.locale)}
        </Banner>
      ) : null}
      {pack.stopAsked ? <Banner tone="warning">{t('page.stopAsked')}</Banner> : null}
      {pack.courier.kind === 'OWN_LABEL' && !pack.labelSent && pack.place >= 0 && pack.place < 3 ? <LabelMissing words={words} busy={busy === 'label'} onLabel={onLabel} /> : null}
      <div className="fw-ppk-cols">
        <div className="fw-ppk-stack">
          {asks || changed.length > 0 ? (
            <Card padded header={<Head icon={<ArrowLeftRight size={16} aria-hidden />} tone="warning" words={t('page.changed', { count: asks ? (pack.change?.things ?? changed.length) : changed.length })} />}>
              {pack.answer?.words ? (
                <p className="fw-ppk-said">
                  <MessageSquare size={16} aria-hidden />
                  <span>
                    <strong>{pack.answer.by ? t('page.said', { name: pack.answer.by }) : t('page.saidNobody')}</strong> “{pack.answer.words}”
                  </span>
                </p>
              ) : null}
              {changed.map((line) => (
                <ChangedLine key={line.id} {...{ words, prefix, line, asks }} way={chosenWay(line, chosen)} onChoose={(offerId) => onChoose(line.id, offerId)} />
              ))}
              {pack.change ? <HeaderChanges words={words} pack={pack} /> : null}
            </Card>
          ) : null}
          {steady.length > 0 ? (
            <Card padded header={<Head icon={<Check size={16} aria-hidden />} tone="success" words={t(asks ? 'page.notChanged' : 'page.inIt')} />}>
              {steady.map((line) => (
                <SteadyLine key={line.id} words={words} prefix={prefix} line={line} stage={pack.stage} />
              ))}
            </Card>
          ) : null}
          {pack.shipments.some((shipment) => shipment.stage !== 'WAITS') ? <Boxes words={words} shipments={pack.shipments} busy={busy} onCopy={onCopy} onReceived={onReceived} /> : null}
        </div>
        <div className="fw-ppk-stack">
          <Card padded header={<Head icon={<Truck size={16} aria-hidden />} words={t('page.where')} />}>
            <KeyValue
              columns={1}
              items={[
                { label: t('page.to'), value: <PlaceWords words={words} place={pack.to} /> },
                { label: t('page.courier'), value: courierWords(words, pack.courier) },
                { label: t('page.transport'), value: transportWords(words, pack.transport, pack.courier.name) },
                ...(pack.leavesOn ? [{ label: t('page.day'), value: words.isToday(pack.leavesOn) ? t('list.leavesToday') : words.day(pack.leavesOn) }] : []),
              ]}
            />
          </Card>
          {note ? (
            <p className="fw-ppk-note">
              <Banknote size={16} aria-hidden />
              {t('page.invoice', { sent: note.sent, later: note.later })}
            </p>
          ) : changed.length > 0 ? (
            <p className="fw-ppk-note">
              <Banknote size={16} aria-hidden />
              {t('page.invoiceWait')}
            </p>
          ) : null}
          <Card padded header={<Head icon={<History size={16} aria-hidden />} words={t('page.happened')} />}>
            <Timeline label={t('page.happened')} steps={stepsOf(words, pack)} />
          </Card>
        </div>
      </div>
    </div>
  )
}

const Head = ({ icon, words, tone }: { readonly icon: ReactNode; readonly words: string; readonly tone?: 'warning' | 'success' }) => (
  <span className={`fw-ppk-head${tone ? ` is-${tone}` : ''}`}>
    <span aria-hidden="true">{icon}</span>
    {words}
  </span>
)

function barSteps(words: PackageWords, pack: Pack): BarStep[] {
  const { t, at } = words
  const states = barOf(pack)
  const asks = pack.stage === 'CHANGED'
  const labels = [t('bar.sent'), t(asks ? 'bar.changed' : 'bar.yes'), t('bar.packed'), t('bar.way'), t(pack.stage === 'CAME_BACK' ? 'stage.CAME_BACK' : 'bar.arrived')]
  return states.map((state, index) => ({ state, label: labels[index]!, under: index === 0 ? at(pack.askedAt) : index === 1 && asks ? t('bar.yourYes') : null, asks: index === 1 && asks }))
}

/** The one line under the bar: when it leaves, comes, or came. */
function Headline({ words, pack }: { readonly words: PackageWords; readonly pack: Pack }) {
  const { t, day, at, isToday } = words
  const arrived = pack.shipments.flatMap((shipment) => (shipment.arrivedAt ? [shipment.arrivedAt] : [])).sort().at(-1)
  const comes = pack.shipments.flatMap((shipment) => (shipment.expectedOn ? [shipment.expectedOn] : [])).sort().at(-1)
  const text =
    pack.stage === 'ARRIVED' && arrived
      ? t('page.arrived', { day: at(arrived) })
      : pack.stage === 'ON_THE_WAY' && comes
        ? t('page.comes', { day: day(comes) })
        : (pack.stage === 'CONFIRMED' || pack.stage === 'PACKING') && pack.leavesOn
          ? isToday(pack.leavesOn)
            ? t('page.leavesToday')
            : t('page.leavesOn', { day: day(pack.leavesOn) })
          : null
  return text ? <p className="fw-ppk-headline">{text}</p> : null
}

/** Old and new side by side, and the ways to pick from. */
function ChangedLine({ words, prefix, line, asks, way, onChoose }: { readonly words: PackageWords; readonly prefix: string; readonly line: PackLine; readonly asks: boolean; readonly way: Way | null; readonly onChoose: (offerId: string) => void }) {
  const { t, day } = words
  const missing = line.quantity - (line.goes - (line.instead?.quantity ?? 0))
  // The new side shows the factory's own first way, whatever is picked below: it is what the factory can send.
  const instead = line.instead
  // Nothing of it goes, now or later with this package: never "the factory can send" it.
  const stays = instead === null && line.goes === 0 && line.answer !== 'WAIT_UNTIL'
  return (
    <div className="fw-ppk-change">
      <div className="fw-ppk-sides">
        <div className="fw-ppk-side">
          <span>{t('page.asked')}</span>
          <PieceLine t={t} piece={line.piece} struck={instead !== null} under={under(words, prefix, { piece: line.piece, quantity: line.quantity }, line.readyOn ? t('ready.chipSoon', { day: day(line.readyOn) }) : null)} />
        </div>
        <ArrowRight size={20} aria-hidden />
        <div className={`fw-ppk-side ${stays ? 'is-out' : 'is-new'}`}>
          <span>{t(stays ? 'page.out' : asks ? 'page.can' : 'page.is')}</span>
          {instead ? (
            <PieceLine t={t} piece={instead.piece} under={under(words, prefix, instead, t('page.readyToday'))} />
          ) : (
            <PieceLine t={t} piece={line.piece} under={line.answer === 'WAIT_UNTIL' ? (line.waitUntil ? t('page.waits', { day: day(line.waitUntil) }) : t('page.waitsOpen')) : line.goes > 0 ? t('page.goesLater', { count: line.goes, all: line.quantity }) : t('page.stays', { count: line.quantity, order: orderName(t, line.piece.order) })} />
          )}
        </div>
      </div>
      {asks && line.ways.length > 1 ? (
        <div className="fw-ppk-ways" role="radiogroup" aria-label={t('way.pick', { asked: pieceName(t, line.piece) })}>
          {line.ways.map((entry) => (
            <RadioCard key={entry.id} name={`way-${line.id}`} variant="row" selected={way?.id === entry.id} checked={way?.id === entry.id} onChange={() => onChoose(entry.id)} title={wayTitle(words, entry, line)} description={waySays(words, entry, line, missing)} />
          ))}
        </div>
      ) : null}
    </div>
  )
}

const wayTitle = ({ t }: PackageWords, way: Way, line: PackLine): string => {
  if (way.answer === 'REPLACED' && way.instead) return t('way.REPLACED', { name: way.instead.quantity > 1 ? `${way.instead.quantity} × ${pieceName(t, way.instead.piece)}` : pieceName(t, way.instead.piece) })
  return t(`way.${way.answer}`, { asked: pieceName(t, line.piece) })
}
const waySays = ({ t, day }: PackageWords, way: Way, line: PackLine, missing: number): string => {
  const facts = { asked: missing > 1 ? `${missing} × ${pieceName(t, line.piece)}` : pieceName(t, line.piece), order: orderName(t, line.piece.order) }
  if (way.answer === 'REPLACED') return t('way.REPLACED_say', { ...facts, leaves: way.leavesOn ? t('way.leavesAll', { day: day(way.leavesOn) }) : t('way.leavesSoon') })
  if (way.answer === 'WAIT_UNTIL') return way.waitUntil ? t('way.WAIT_say', { day: day(way.leavesOn ?? way.waitUntil) }) : t('way.WAIT_open')
  return t('way.OUT_say', { ...facts, count: way.goesNow })
}

const under = ({ t }: PackageWords, prefix: string, share: Share, more: string | null): ReactNode => (
  <>
    {t('pieces', { count: share.quantity })}
    {more ? ` · ${more}` : ''} · <Link href={orderHref(prefix, share.piece.order.id)}>{orderName(t, share.piece.order)}</Link>
  </>
)

/** Whether a piece is ready matters until the package leaves; one that was refused or taken back holds no piece at all. */
const SAYS_READY: ReadonlySet<Pack['stage']> = new Set(['ASKED', 'CHANGED', 'CONFIRMED', 'PACKING'])

function SteadyLine({ words, prefix, line, stage }: { readonly words: PackageWords; readonly prefix: string; readonly line: PackLine; readonly stage: Pack['stage'] }) {
  const { t, day } = words
  const state = !SAYS_READY.has(stage) ? null : line.ready >= line.quantity ? t('page.readyToday') : line.readyOn ? t('ready.chipSoon', { day: day(line.readyOn) }) : stage === 'ASKED' ? t('page.waitsOpen') : null
  return (
    <>
      <PieceLine t={t} piece={line.piece} under={under(words, prefix, { piece: line.piece, quantity: line.quantity }, state)} />
      {line.answer === 'SAME_PIECE' && line.instead ? <p className="fw-ppk-same">{t('page.same', { pieces: t('pieces', { count: line.instead.quantity }), name: pieceName(t, line.instead.piece), order: orderName(t, line.instead.piece.order) })}</p> : null}
    </>
  )
}

/** What else the factory changed: the courier, the day, the price of the transport, the address. */
function HeaderChanges({ words, pack }: { readonly words: PackageWords; readonly pack: Pack }) {
  const { t, day } = words
  const { change } = pack
  if (!change || change.changed.length === 0) return null
  const pair = (kind: (typeof change.changed)[number]): readonly [ReactNode, ReactNode] => {
    if (kind === 'COURIER') return [change.before.courier ? courierWords(words, change.before.courier) : null, courierWords(words, pack.courier)]
    if (kind === 'DAY') return [change.before.wantedOn ? day(change.before.wantedOn) : t('form.dayAny'), pack.leavesOn ? day(pack.leavesOn) : null]
    if (kind === 'PRICE') return [change.before.transport ? transportWords(words, change.before.transport, null) : null, transportWords(words, pack.transport, pack.courier.name)]
    return [<PlaceWords key="was" words={words} place={change.before.to} />, <PlaceWords key="now" words={words} place={pack.to} />]
  }
  return (
    <dl className="fw-ppk-headers">
      {change.changed.map((kind) => {
        const [was, now] = pair(kind)
        return (
          <div key={kind}>
            <dt>{t(`header.${kind}`)}</dt>
            <dd>
              <s>{was}</s>
              <ArrowRight size={14} aria-hidden />
              <strong>{now}</strong>
            </dd>
          </div>
        )
      })}
    </dl>
  )
}

const PlaceWords = ({ words, place }: { readonly words: PackageWords; readonly place: Place }) =>
  place === null ? (
    <>{words.t('form.collects')}</>
  ) : isHidden(place) ? (
    <>{words.t('form.hidden')}</>
  ) : (
    <>
      <strong>{place.name}</strong>
      <br />
      {placeLine(place)}
    </>
  )
const courierWords = ({ t }: PackageWords, courier: Pack['courier']): string => (courier.kind === 'COURIER' ? (courier.name ?? '') : courier.name ? courier.name : t(`form.${courier.kind}`).replace(/…$/, ''))
function transportWords({ t, price }: PackageWords, transport: Transport, courier: string | null): string {
  if (!transport.decided) return t('price.open')
  if (transport.payer === 'FACTORY') return t('price.factory')
  if (transport.payer === 'CUSTOMER_ACCOUNT') return courier ? t('price.account', { courier }) : t('price.accountOwn')
  if (transport.price === undefined) return t('price.agreed')
  return transport.price === null ? t('price.unknown') : t('page.youPay', { amount: price(transport)! })
}

/** One row of the card: a box, or a shipment whose boxes are not known yet. */
interface BoxRow {
  readonly shipment: PackShipment
  readonly box: NonNullable<PackShipment['boxes']>['boxes'][number] | null
}

function Boxes({ words, shipments, busy, onCopy, onReceived }: { readonly words: PackageWords; readonly shipments: readonly PackShipment[]; readonly busy: string | null; readonly onCopy: (track: Track) => void; readonly onReceived: (shipmentId: string, parcelId: string) => void }) {
  const { t, day } = words
  const shown = shipments.filter((shipment) => shipment.stage !== 'WAITS')
  const rows = shown.flatMap((shipment): readonly BoxRow[] => (shipment.boxes && shipment.boxes.boxes.length > 0 ? shipment.boxes.boxes.map((box) => ({ shipment, box })) : [{ shipment, box: null }]))
  return (
    <Card padded header={<Head icon={<Package size={16} aria-hidden />} words={t('page.boxes')} />}>
      <ul className="fw-ppk-boxes">
        {rows.map(({ shipment, box }, index) => {
          const track = shipment.tracking[box ? shipment.boxes!.boxes.indexOf(box) : 0] ?? shipment.tracking[0] ?? null
          const pieces = box ? box.pieces : shipment.pieces
          return (
            <li key={`${shipment.shipmentId}|${box?.parcelId ?? ''}`}>
              <span className="fw-ppk-boxmark">
                <Box size={20} aria-hidden />
              </span>
              <span className="fw-ppk-what">
                <strong>{t('page.box', { seq: index + 1, count: rows.length })}</strong>
                <span>{[t('pieces', { count: pieces }), shipment.carrierName, track?.number].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="fw-ppk-acts">
                {track && shipment.stage === 'ON_THE_WAY' ? <TrackButton words={words} track={track} onCopy={onCopy} /> : null}
                {box?.received ? (
                  <Pill tone="success" icon={<Check size={14} aria-hidden />}>
                    {t('page.received', { day: day(box.received.at) })}
                  </Pill>
                ) : box && shipment.stage === 'ON_THE_WAY' && shipment.boxes!.may.receive && shipment.boxes!.may.held === null ? (
                  <Button size="sm" disabled={busy !== null} onClick={() => onReceived(shipment.shipmentId, box.parcelId)}>
                    <Check size={14} aria-hidden />
                    {t('page.here')}
                  </Button>
                ) : null}
              </span>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

function LabelMissing({ words, busy, onLabel }: { readonly words: PackageWords; readonly busy: boolean; readonly onLabel: (file: File) => void }) {
  const { t } = words
  const file = useRef<HTMLInputElement>(null)
  return (
    <Banner
      tone="warning"
      icon={<FileText size={18} aria-hidden />}
      title={t('page.labelTitle')}
      action={
        <>
          <input
            ref={file}
            type="file"
            accept="application/pdf,image/png,image/jpeg,image/webp"
            hidden
            onChange={(event) => {
              const picked = event.target.files?.[0]
              event.target.value = ''
              if (picked) onLabel(picked)
            }}
          />
          <Button size="sm" disabled={busy} onClick={() => file.current?.click()}>
            {t('page.labelSend')}
          </Button>
        </>
      }
    >
      {t('page.labelText')}
    </Banner>
  )
}

/** What happened, the newest first, with what its boxes went through: never a person the customer was not given ("the factory"). */
function stepsOf({ t, at }: PackageWords, pack: Pack): TimelineStep[] {
  const office = (kind: string): string => (['ASKED', 'YES', 'TAKEN_BACK'].includes(kind) ? `step.${kind}_office` : `step.${kind}`)
  const acts = pack.steps.map((step) => ({
    key: step.id,
    label: t(step.side === 'CUSTOMER' ? `step.${step.kind}` : office(step.kind)),
    tone: step.kind === 'NO' ? ('danger' as const) : step.kind === 'CHANGED' ? ('warning' as const) : STAGE_TONE[step.to],
    at: step.at,
    when: at(step.at),
    detail: step.by ?? (step.side === 'CUSTOMER' ? null : t('step.factory')),
  }))
  // Of several shipments each says how many pieces it is about.
  const ways = pack.shipments.flatMap((shipment) =>
    ([['PACKED', shipment.packedAt, 'PACKING'], ['LEFT', shipment.leftAt, 'ON_THE_WAY'], ['ARRIVED', shipment.arrivedAt, 'ARRIVED']] as const).flatMap(([kind, when, stage]) =>
      when ? [{ key: `${shipment.shipmentId}:${kind}`, label: t(`step.${kind}`), tone: STAGE_TONE[stage], at: when, when: at(when), detail: pack.shipments.length > 1 ? t('pieces', { count: shipment.pieces }) : null }] : [],
    ),
  )
  // Oldest first in the order they were told, then turned: two things of the same moment keep their order.
  return [...acts, ...ways].sort((a, b) => a.at.localeCompare(b.at)).reverse()
}
