'use client'

import Link from 'next/link'
import { ChevronRight, Hourglass, Mail } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { AnswerLine } from '../../../../../lib/record-sections/Kit'
import { departmentToneClass, type DepartmentTone } from '../../../../../lib/department/model'
import { useT } from '../../../../../lib/i18n/provider'
import { OfficeTiles, type OfficeTile } from '../../../../../lib/orders-sheet/view/OfficeCards'
import { WithMessages } from '../../../../../record-panels/i18n'
import { LEAN_GROUPS, LEAN_TILE_LOOK } from '../../list/lean'
import type { BandChip, BandGroup } from '../work-band'
import type { WorkBandActions, WorkBandModel } from './WorkBand'
import './customer-work.css'

/**
 * owr-s2-10c step 3 (O10a, look round 2 Batch F row C-O10a; prototype rec.js custBody work :200-203, groupTiles + kpiTile :178-180) — the
 * body of the Work tab's card "All orders of <customer>" as the design: the six counter tiles of the office (the icon tile, the number,
 * the group's words, the tone's edge: Waiting for the print · Printed, not started · In production · Ready to ship · Shipped · Delivered),
 * a press shows that group's orders and "Show all" is the card's button while one is pressed; then the design's yellow line "What waits:"
 * with what waits as chips (each keeps today's door or window; none waits: no line); then the row "Before an order: …" with the door to
 * the second tab. The groups band's extras (the whys of "Not sent to the factory", Cancelled, the work orders' link) go to the card's ⓘ.
 * Draws its model (the band's: no second read) and fetches nothing.
 */

export const WORK_CARD_NAMESPACES = ['parties', 'customers-list'] as const

/** The six tiles from the band's picture, in the design's order (Cancelled is no tile), each pressed while its group is shown. */
export function workCardTilesOf(model: Pick<WorkBandModel, 'picture' | 'shown'>, words: (key: string) => string, onGroup: ((group: BandGroup) => void) | null): OfficeTile[] {
  return LEAN_GROUPS.map((phase) => {
    const group = model.picture.groups.find((each) => each.phase === phase) ?? null
    const look = LEAN_TILE_LOOK[phase]
    return {
      key: phase,
      count: group?.count ?? null,
      label: words(look.key),
      icon: look.icon,
      tone: look.tone,
      ...(onGroup && group?.door ? { onClick: () => onGroup(group), pressed: model.shown === phase } : {}),
    }
  })
}

/** The facts of "What waits" that wait (a count above 0) or failed — the design draws only what waits; none: no line. */
export function waitingChipsOf(chips: readonly BandChip[]): BandChip[] {
  return chips.filter((chip) => chip.read.status === 'failed' || (chip.read.status === 'ready' && chip.read.count > 0))
}

/** A chip's tone in the design's line: late red, what waits on us yellow, what waits on the customer slate, the tasks blue. */
export const WAIT_TONE: Readonly<Record<BandChip['tile'], DepartmentTone>> = Object.freeze({ requests: 'yellow', replies: 'yellow', late: 'red', deposit: 'slate', customer: 'slate', tasks: 'blue' })

export function WorkCardBody(props: { model: WorkBandModel; actions?: WorkBandActions; quotesHref: string | null }) {
  return (
    <WithMessages namespaces={WORK_CARD_NAMESPACES}>
      <Body {...props} />
    </WithMessages>
  )
}

function Body({ model, actions, quotesHref }: { model: WorkBandModel; actions?: WorkBandActions; quotesHref: string | null }) {
  const t = useT('parties')
  const c = useT('customers-list')
  const tiles = workCardTilesOf(model, c, actions?.onGroup ?? null)
  const waits = waitingChipsOf(model.chips)
  const press = (chip: BandChip): (() => void) | null => {
    if (chip.read.status === 'failed') return actions?.onRetry ? () => actions.onRetry?.(chip.tile) : null
    if (chip.tile === 'requests' && model.requestsHref) {
      const href = model.requestsHref
      return () => actions?.onGo?.(href, true)
    }
    if (chip.tile === 'replies' && model.repliesHref) {
      const href = model.repliesHref
      return () => actions?.onGo?.(href, false)
    }
    if ((chip.tile === 'late' || chip.tile === 'deposit') && actions?.onView) {
      const view = chip.tile
      return () => actions.onView?.(view)
    }
    if ((chip.tile === 'customer' || chip.tile === 'tasks') && actions?.onWindow) {
      const which = chip.tile
      return () => actions.onWindow?.(which)
    }
    return null
  }
  return (
    <>
      <OfficeTiles tiles={tiles} label={t('customers.work.card.tiles', { customer: model.customer })} />
      {waits.length > 0 && (
        <AnswerLine icon={<Hourglass aria-hidden />} tone="yellow">
          <b>{t('customers.work.card.waits')}</b>{' '}
          <span className="fw-cw-waits">
            {waits.map((chip) => {
              const words = chip.read.status === 'failed' ? t('customers.work.tile.failed') : `${t(`customers.work.tile.${chip.tile}`, { customer: model.customer })} ${chip.value}`
              const onPress = press(chip)
              const className = `fw-oc-flag fw-cw-wait ${departmentToneClass(WAIT_TONE[chip.tile])}`
              return onPress ? (
                <button key={chip.tile} type="button" className={className} aria-pressed={chip.tile === 'late' || chip.tile === 'deposit' ? !!model.pressed?.includes(chip.tile) : undefined} onClick={onPress}>
                  {words}
                </button>
              ) : (
                <span key={chip.tile} className={className}>
                  {words}
                </span>
              )
            })}
          </span>
        </AnswerLine>
      )}
      {model.before.length > 0 && (
        <div className="fw-cw-before">
          <Mail size={16} aria-hidden className="fw-cw-before-i" />
          <span className="fw-cw-before-w">
            <b>{t('customers.work.band.before.label')}</b>{' '}
            {model.before.map((part, index) => (
              <span key={part.part}>
                {index > 0 ? ', ' : ''}
                {part.href ? (
                  <Link className="fw-cb-link" href={part.href}>
                    {t(`customers.work.band.before.${part.part}`, { count: part.count })}
                  </Link>
                ) : (
                  t(`customers.work.band.before.${part.part}`, { count: part.count })
                )}
              </span>
            ))}
            .
          </span>
          {quotesHref && (
            <Button asChild size="sm">
              <Link href={quotesHref}>
                {t('customers.tab.quotes')} <ChevronRight size={14} aria-hidden />
              </Link>
            </Button>
          )}
        </div>
      )}
    </>
  )
}

/**
 * owr-s2-10c step 4 (O10b; prototype rec.js overview :206 `groupTiles('office', ORD_GROUPS, work, '', 'custGroupGo', c)`): the same six
 * counter tiles inside the Overview's "Where <customer> stands" card — a press opens the Work tab at that group (the band's door).
 */
export function WorkGroupTiles({ model, onGroup }: { model: Pick<WorkBandModel, 'picture' | 'shown' | 'customer'>; onGroup: ((group: BandGroup) => void) | null }) {
  return (
    <WithMessages namespaces={WORK_CARD_NAMESPACES}>
      <GroupTiles model={model} onGroup={onGroup} />
    </WithMessages>
  )
}

function GroupTiles({ model, onGroup }: { model: Pick<WorkBandModel, 'picture' | 'shown' | 'customer'>; onGroup: ((group: BandGroup) => void) | null }) {
  const t = useT('parties')
  const c = useT('customers-list')
  return <OfficeTiles tiles={workCardTilesOf(model, c, onGroup)} label={t('customers.work.card.tiles', { customer: model.customer })} />
}

/** The card's ⓘ: the band's extras the design leaves out of the card (the whys, the work orders' door), in the band's own words. */
export function WorkCardInfo({ model }: { model: Pick<WorkBandModel, 'whys' | 'workOrdersHref' | 'customer'> }) {
  const t = useT('parties')
  return (
    <>
      <p>{t('customers.work.card.info')}</p>
      {model.whys.length > 0 && <p>{model.whys.map((entry) => t(`customers.work.band.why.${entry.why}`, { count: entry.count })).join(' · ')}</p>}
      {model.workOrdersHref && (
        <p>
          <Link className="fw-cb-link" href={model.workOrdersHref}>
            {t('customers.band.workOrders', { customer: model.customer })}
          </Link>
        </p>
      )}
    </>
  )
}
