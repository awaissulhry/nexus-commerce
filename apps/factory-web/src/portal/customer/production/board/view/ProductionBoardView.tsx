'use client'

import { useState, type CSSProperties, type ReactNode } from 'react'
import { Info, PackageCheck, Pause, Ruler, Scissors, ShieldCheck, Shirt, type LucideIcon } from 'lucide-react'
import { shares } from '@nexus/factory-domain/production-brand/levels'
import { RefPair } from '@nexus/ui/components/RefPair/index'
import { Button, Pill, SegmentedControl, Skeleton } from '@nexus/ui/primitives'
import { departmentIconOf } from '../../../../../lib/department/icons'
import { departmentToneClass } from '../../../../../lib/department/model'
import { useDsWords } from '../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../lib/i18n/provider'
import { useRoomWidth } from '../../../../../lib/order-cells/use-room-width'
import { HealthPill } from '../../../../../lib/production/view/HealthPill'
import type { ReadPictures } from '../../../../../lib/record-picture/cache'
import { RecordPicture } from '../../../../../lib/record-picture/view/RecordPicture'
import type { BrandStageCode, ProductionBoard, ProductionRow } from '../../api'
import { healthInputOf, rowHref, rowName, rowRef, stylesText } from '../../model'
import { useProductionPageWords } from '../../words'
import { holdChipsOf, lanesOf, pickedLane, unplacedOf, urgentChipOf, type BoardCard, type BoardLane } from '../model'
import '../../../../../lib/department/department.css'
import '../../../../../lib/dept-solid/dept-solid.css'
import '../board.css'

/**
 * N20 (owner round 2026-12-17, session 6; approved pictures n20-pc, n20-phone, n20-status) — My production as a board: one lane per
 * department that holds pieces of the customer's own orders now, then Ready to ship (level Status: the five plain stages). A card is one
 * order in one lane — its whole picture, their PO, "Your order 2", the style, its pieces here, its health, Urgent and On hold — and opens
 * the order. The lanes share the page's width; a lane with room lays its cards side by side. In a narrow room (a phone): one row of lane
 * buttons with their number of orders, then the picked lane's cards. The board only reads; the office board's look (baskets.css), never its parts.
 */
export interface ProductionBoardModel {
  /** null: being read. */
  readonly board: ProductionBoard | null
  readonly prefix: string
  readonly q: string
  /** Live: the orders changed since they were read ("N updates · Show"). */
  readonly updates: number
  readonly pictures: ReadPictures | null
}

export interface ProductionBoardActions {
  onOpen?: (row: ProductionRow) => void
  onShowUpdates?: () => void
}

const STAGE_ICONS: Readonly<Record<BrandStageCode, LucideIcon>> = { PREPARING: Ruler, CUTTING: Scissors, SEWING: Shirt, QUALITY: ShieldCheck, READY: PackageCheck }

/** A room this narrow shows one lane at a time. */
const isNarrowRoom = (width: number): boolean => width > 0 && width < 640

export function ProductionBoardView({ model, actions }: { model: ProductionBoardModel; actions?: ProductionBoardActions }) {
  const { t, locale } = useProductionPageWords()
  const tList = useT('lists')
  const { ref, value: narrow } = useRoomWidth(isNarrowRoom, false)
  const [picked, setPicked] = useState<string | null>(null)
  const { board } = model
  const lanes = board ? lanesOf(board, locale, t) : []
  const lane = pickedLane(lanes, picked)
  const unplaced = board ? unplacedOf(board) : { notStarted: [], elsewhere: [] }
  const card = (one: BoardCard) => <OrderCard key={one.row.id} card={one} model={model} actions={actions} row={narrow} />

  return (
    <div ref={ref} className="fw-pboard">
      {model.updates > 0 ? (
        <Button size="sm" variant="tonal" className="fw-pboard-updates" onClick={() => actions?.onShowUpdates?.()}>
          {tList('updates', { count: model.updates })}
        </Button>
      ) : null}
      {model.q.trim() ? <p className="fw-pboard-note">{t('board.searching', { q: model.q.trim() })}</p> : null}
      {board && !shares(board.level, 'progress') ? (
        <p className="fw-pboard-note is-line">
          <Info size={14} aria-hidden />
          <span>{t('board.statusOnly')}</span>
        </p>
      ) : null}

      {!board ? (
        <div className="fw-pboard-lanes" role="status" aria-label={t('board.loading')} style={{ '--fw-pboard-cols': narrow ? 1 : 4 } as CSSProperties}>
          {[0, 1, 2, 3].slice(0, narrow ? 1 : 4).map((index) => (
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
                    {one.name} <span className="fw-pboard-deptn">{one.cards.length}</span>
                  </>
                ),
              }))}
            />
            <section className={departmentToneClass(lane.tone)} aria-label={lane.name}>
              <p className="fw-pboard-picked" title={lane.hint ?? undefined}>
                <LaneIcon lane={lane} /> <b>{lane.name}</b> · {lane.count}
              </p>
              {lane.cards.length > 0 ? <div className="fw-pboard-rows">{lane.cards.map(card)}</div> : <p className="fw-pboard-none">{t('board.none')}</p>}
            </section>
          </>
        ) : null
      ) : lanes.length > 0 ? (
        <div className="fw-pboard-lanes" role="list" aria-label={t('board.label')} style={{ '--fw-pboard-cols': lanes.length } as CSSProperties}>
          {lanes.map((one) => (
            <section key={one.key} className={`fw-pboard-lane ${departmentToneClass(one.tone)}`} role="listitem" aria-label={`${one.name}: ${one.count}`}>
              <header className="fw-pboard-head" title={one.hint ?? undefined}>
                <LaneIcon lane={one} />
                <span className="fw-pboard-headwords">
                  <span>{one.name}</span>
                  <span className="fw-pboard-count">{one.count}</span>
                </span>
              </header>
              {one.cards.length > 0 ? <div className="fw-pboard-cards">{one.cards.map(card)}</div> : <p className="fw-pboard-none">{t('board.none')}</p>}
            </section>
          ))}
        </div>
      ) : null}

      <Unplaced rows={unplaced.notStarted} words="board.notStarted" model={model} actions={actions} />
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
      href={rowHref(model.prefix, row)}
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

function OrderCard({ card, model, actions, row: asRow }: { card: BoardCard; model: ProductionBoardModel; actions?: ProductionBoardActions; row: boolean }) {
  const { t, locale } = useProductionPageWords()
  const ds = useDsWords()
  const { row } = card
  const ref = rowRef(row, locale)
  const urgent = urgentChipOf(row, model.board?.urgencyOn ?? false, locale)
  const holds = holdChipsOf(row, locale)
  return (
    <OrderLink row={row} className={asRow ? 'fw-pboard-card is-row' : 'fw-pboard-card'} model={model} actions={actions}>
      <RecordPicture source="customerOrder" recordId={row.id} number={rowName(row, locale, t)} size="board" read={model.pictures} />
      <span className="fw-pboard-words">
        {ref.theirs || ref.ours ? (
          <RefPair theirs={ref.theirs} ours={ref.ours?.value ?? null} theirsLabel={t('ref.yours')} oursLabel={ref.ours?.label ?? ''} layout="stacked" size="sm" copy={false} match={model.q || null} labels={ds.refPair} />
        ) : (
          <span>{t('row.noName')}</span>
        )}
        <span className="fw-pboard-style" title={stylesText(row, t)}>
          {stylesText(row, t)}
        </span>
        <span className="fw-pboard-pieces">{card.pieces}</span>
        {row.health || urgent || holds.length > 0 ? (
          <span className="fw-pboard-chips">
            {/* the state alone (the approved card); its reason is on the list and on the order's page */}
            {row.health ? <HealthPill face="customer" {...healthInputOf({ ...row.health, reason: null })} /> : null}
            {urgent ? <Pill tone="warning">{urgent}</Pill> : null}
            {holds.map((words) => (
              <Pill key={words} tone="neutral" icon={<Pause size={12} aria-hidden />} truncate>
                {words}
              </Pill>
            ))}
          </span>
        ) : null}
      </span>
    </OrderLink>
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
