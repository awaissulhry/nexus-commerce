'use client'

import { useState, type CSSProperties, type ReactNode } from 'react'
import { Info, Package, PackageCheck, Pause, Ruler, Scissors, ShieldCheck, Shirt, type LucideIcon } from 'lucide-react'
import { shares } from '@nexus/factory-domain/production-brand/levels'
import { Button, Pill, SegmentedControl, Skeleton } from '@nexus/ui/primitives'
import { departmentIconOf } from '../../../../../lib/department/icons'
import { departmentToneClass } from '../../../../../lib/department/model'
import { useT } from '../../../../../lib/i18n/provider'
import { useRoomWidth } from '../../../../../lib/order-cells/use-room-width'
import { HealthPill } from '../../../../../lib/production/view/HealthPill'
import type { ReadPictures } from '../../../../../lib/record-picture/cache'
import { RecordPicture } from '../../../../../lib/record-picture/view/RecordPicture'
import type { BrandStageCode, ProductionBoard, ProductionRow } from '../../api'
import { formatDate } from '../../../../../lib/i18n/format'
import { healthInputOf, rowHref, rowName, stylesText } from '../../model'
import { useProductionPageWords } from '../../words'
import type { CountedOrder } from '../whole'
import { Place } from '../../../../../lib/stand-still/Place'
import { useSentLane } from '../use-sent-lane'
import { holdChipsOf, lanesOf, nothingBegun, pickedLane, unplacedOf, urgentChipOf, type BoardCard, type BoardLane } from '../model'
import '../../../../../lib/department/department.css'
import '../../../../../lib/dept-solid/dept-solid.css'
import '../board.css'

/**
 * "Where it is" on the customer's Orders page: a lane for the orders sent and not confirmed yet (while there is
 * one), one for "Not started", one for each of the factory's fixed departments (any other
 * only while it holds pieces of this customer), and "Ready to send" (level Status: the five plain stages). A card is one order in one lane:
 * its small picture, its number, its subject, its pieces here, what is late, urgent or on hold, and the same menu as everywhere. The card
 * opens the order. The lanes share the page's width; where they do not fit they scroll inside the board. In a narrow room (a phone): one
 * row of lane buttons, then the picked lane's cards.
 */
export interface ProductionBoardModel {
  /** null: being read. */
  readonly board: ProductionBoard | null
  readonly prefix: string
  /** Live: the orders changed since they were read ("N updates · Show"). */
  readonly updates: number
  readonly pictures: ReadPictures | null
  /** What the customer called the order; null: its products say it. */
  readonly subjectOf?: (row: ProductionRow) => string | null
  /** The orders sent and not confirmed yet (a lane of their own), and all the factory's answer does not have (../whole.ts). */
  readonly sent?: ReadonlySet<string>
  readonly others?: ReadonlyMap<string, CountedOrder>
  /** The page still reads its orders: what was sent is not known yet. */
  readonly ordersReading?: boolean
  /** Where what is ready is sent from (the packages page); null: not switched on. */
  readonly packagesHref?: string | null
}

export interface ProductionBoardActions {
  onOpen?: (row: ProductionRow) => void
  onShowUpdates?: () => void
}

const STAGE_ICONS: Readonly<Record<BrandStageCode, LucideIcon>> = { PREPARING: Ruler, CUTTING: Scissors, SEWING: Shirt, QUALITY: ShieldCheck, READY: PackageCheck }

/** The lanes drawn while the board is read: as many as it has. */
const SKELETONS = 8
/** A room this narrow shows one lane at a time. */
const isNarrowRoom = (width: number): boolean => width > 0 && width < 640

export function ProductionBoardView({ model, actions, menuOf }: { model: ProductionBoardModel; actions?: ProductionBoardActions; menuOf?: (row: ProductionRow, name: string) => ReactNode }) {
  const { t, locale } = useProductionPageWords()
  const tList = useT('lists')
  const tb = useT('portal-order-acts')
  const { ref, value: narrow } = useRoomWidth(isNarrowRoom, false)
  const [picked, setPicked] = useState<string | null>(null)
  const { board } = model
  const coming = useSentLane(model.ordersReading ?? false, model.sent)
  const lanes = board ? lanesOf(board, locale, t, tb, model.sent, coming) : []
  const lane = pickedLane(lanes, picked)
  const unplaced = board ? unplacedOf(board, model.sent) : { notStarted: [], elsewhere: [] }
  const card = (one: BoardCard) => <OrderCard key={one.row.id} card={one} model={model} actions={actions} menuOf={menuOf} row={narrow} />

  return (
    <div ref={ref} className="fw-pboard">
      {model.updates > 0 ? (
        <Button size="sm" variant="tonal" className="fw-pboard-updates" onClick={() => actions?.onShowUpdates?.()}>
          {tList('updates', { count: model.updates })}
        </Button>
      ) : null}
      {board && !shares(board.level, 'progress') ? (
        <p className="fw-pboard-note is-line">
          <Info size={14} aria-hidden />
          <span>{t('board.statusOnly')}</span>
        </p>
      ) : null}

      {board && nothingBegun(board, model.sent) ? (
        <p className="fw-pboard-note is-line">
          <Info size={14} aria-hidden />
          <span>{t('board.notBegun')}</span>
        </p>
      ) : null}

      {!board ? (
        <div className="fw-pboard-lanes" role="status" aria-label={t('board.loading')} style={{ '--fw-pboard-cols': narrow ? 1 : SKELETONS } as CSSProperties}>
          {Array.from({ length: narrow ? 1 : SKELETONS }, (_, index) => (
            <Skeleton key={index} height={220} />
          ))}
        </div>
      ) : narrow ? (
        lane ? (
          <>
            <SegmentedControl
              className="fw-pboard-depts"
              overflow="scroll"
              ariaLabel={t('board.lanes')}
              value={lane.key}
              onChange={setPicked}
              options={lanes.map((one) => ({
                value: one.key,
                icon: <LaneIcon lane={one} />,
                label: (
                  <>
                    {one.name} <span className="fw-pboard-deptn">{one.coming ? <Place>0</Place> : one.cards.length}</span>
                  </>
                ),
              }))}
            />
            <section className={departmentToneClass(lane.tone)} aria-label={lane.name}>
              <p className="fw-pboard-picked" title={lane.hint ?? undefined}>
                <LaneIcon lane={lane} /> <b>{lane.name}</b>
                {lane.coming ? null : ` · ${lane.count}`}
              </p>
              {lane.coming ? <Skeleton height={72} /> : lane.cards.length > 0 ? <div className="fw-pboard-rows">{lane.cards.map(card)}</div> : <p className="fw-pboard-none">{t('board.none')}</p>}
              <SendPackage lane={lane} href={model.packagesHref ?? null} words={tb('board.package')} />
            </section>
          </>
        ) : null
      ) : lanes.length > 0 ? (
        <div className="fw-pboard-lanes" role="list" aria-label={t('board.label')} style={{ '--fw-pboard-cols': lanes.length } as CSSProperties}>
          {lanes.map((one) => (
            <section key={one.key} className={`fw-pboard-lane ${departmentToneClass(one.tone)}`} role="listitem" aria-label={one.coming ? one.name : `${one.name}: ${one.count}`} aria-busy={one.coming}>
              <header className="fw-pboard-head" title={one.hint ?? undefined}>
                <LaneIcon lane={one} />
                <span className="fw-pboard-headname">{one.name}</span>
                <span className="fw-pboard-count" aria-hidden>
                  {one.short}
                </span>
              </header>
              {one.coming ? (
                <div className="fw-pboard-cards">
                  <Skeleton height={110} />
                </div>
              ) : one.cards.length > 0 ? (
                <div className="fw-pboard-cards">{one.cards.map(card)}</div>
              ) : null}
              <SendPackage lane={one} href={model.packagesHref ?? null} words={tb('board.package')} />
            </section>
          ))}
        </div>
      ) : null}

      {board && !shares(board.level, 'progress') ? <Unplaced rows={unplaced.notStarted} words="board.notStarted" model={model} actions={actions} /> : null}
      <Unplaced rows={unplaced.elsewhere} words="board.elsewhere" model={model} actions={actions} />
      {board?.more ? <p className="fw-pboard-note">{t('board.more')}</p> : null}
    </div>
  )
}

function LaneIcon({ lane }: { lane: BoardLane }) {
  const Icon = 'stage' in lane.icon ? STAGE_ICONS[lane.icon.stage] : departmentIconOf(lane.icon.department)
  return (
    <span className={`fw-pboard-disc ${departmentToneClass(lane.tone)}`} aria-hidden>
      {Icon ? <Icon /> : null}
    </span>
  )
}

/** An order's own page: a plain click stays in the portal, every other one is the browser's. */
function OrderLink({ row, className, model, actions, children }: { row: ProductionRow; className?: string; model: ProductionBoardModel; actions?: ProductionBoardActions; children: ReactNode }) {
  return (
    <a
      className={className}
      href={model.others?.get(row.id)?.href ?? rowHref(model.prefix, row)}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0 || !actions?.onOpen) return
        event.preventDefault()
        actions.onOpen(row)
      }}
    >
      {children}
    </a>
  )
}

/** What is ready goes on from here: to the packages, where it is sent. */
function SendPackage({ lane, href, words }: { lane: BoardLane; href: string | null; words: string }) {
  if (href === null || !('stage' in lane.icon) || lane.icon.stage !== 'READY' || lane.cards.length === 0) return null
  return (
    <Button asChild variant="primary" className="fw-pboard-send">
      <a href={href}>
        <Package size={16} aria-hidden /> {words}
      </a>
    </Button>
  )
}

function OrderCard({ card, model, actions, menuOf, row: asRow }: { card: BoardCard; model: ProductionBoardModel; actions?: ProductionBoardActions; menuOf?: (row: ProductionRow, name: string) => ReactNode; row: boolean }) {
  const { t, locale } = useProductionPageWords()
  const tb = useT('portal-order-acts')
  const { row } = card
  const name = row.yourNumber ? row.yourNumber.words[locale] : rowName(row, locale, t)
  const other = model.others?.get(row.id)
  const about = model.subjectOf?.(row) ?? (other ? '' : stylesText(row, t))
  const day = model.sent?.has(row.id) ? other?.day : null
  const urgent = urgentChipOf(row, model.board?.urgencyOn ?? false, locale)
  const holds = holdChipsOf(row, locale)
  const late = row.health !== null && row.health.code !== 'ON_TRACK'
  return (
    <article className={asRow ? 'fw-pboard-card is-row' : 'fw-pboard-card'}>
      <RecordPicture source={other?.picture?.source ?? 'customerOrder'} recordId={other?.picture?.id ?? row.id} number={name} size={asRow ? 'phone' : 'line'} read={other && !other.picture ? null : model.pictures} />
      <span className="fw-pboard-words">
        {/* the whole card opens the order: this link is stretched over it, the menu stands above it */}
        <OrderLink row={row} className="fw-pboard-open" model={model} actions={actions}>
          {name}
        </OrderLink>
        <span className="fw-pboard-style" title={row.customerRef ? `${about} · ${row.customerRef}` : about}>
          {about}
        </span>
      </span>
      <span className="fw-pboard-pieces" title={card.said} aria-label={card.said}>
        {card.pieces}
      </span>
      {menuOf ? <span className="fw-pboard-menu">{menuOf(row, name)}</span> : null}
      {/* what needs a look; an order that is on time says nothing */}
      {late || urgent || holds.length > 0 || day ? (
        <span className="fw-pboard-chips">
          {day ? other?.quote ? <Pill tone={other.quote === 'ASKS' ? 'warning' : 'neutral'}>{tb(`board.quote.${other.quote}`)}</Pill> : <small>{tb('board.sentOn', { date: formatDate(day, { locale }) })}</small> : null}
          {late && row.health ? <HealthPill face="customer" {...healthInputOf({ ...row.health, reason: null })} /> : null}
          {row.health?.reason ? <small>{row.health.reason.words[locale]}</small> : null}
          {urgent ? <Pill tone="warning">{urgent}</Pill> : null}
          {holds.map((words) => (
            <Pill key={words} tone="neutral" className="fw-pboard-hold" icon={<Pause size={12} aria-hidden />}>
              {words}
            </Pill>
          ))}
        </span>
      ) : null}
    </article>
  )
}

/** "2 orders not started yet: Your order 9, Your order 11" — each a door to the order. */
function Unplaced({ rows, words, model, actions }: { rows: readonly ProductionRow[]; words: 'board.notStarted' | 'board.elsewhere'; model: ProductionBoardModel; actions?: ProductionBoardActions }) {
  const { t, locale } = useProductionPageWords()
  if (rows.length === 0) return null
  return (
    <p className="fw-pboard-note">
      <span>{t(words, { count: rows.length })}</span>
      {rows.map((row) => (
        <OrderLink key={row.id} row={row} model={model} actions={actions}>
          {rowName(row, locale, t)}
        </OrderLink>
      ))}
    </p>
  )
}
