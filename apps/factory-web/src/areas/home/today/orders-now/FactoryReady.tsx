'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useT } from '../../../../lib/i18n/provider'
import { RowCard } from '../../../../lib/orders-sheet/view/OfficeCards'
import { useOfficeApi } from '../../../../lib/session/context'
import { OFFICE_PAGES } from '../../../../shell/nav/office-nav'
import { READ_RIGHTS, readyLists, roadOpen, roadStep, type PointId, type Point, type ReadyLists } from '../../../admin/overview/model'
import { keepPoint, walkMemory, type Kept } from '../../../admin/overview/next/walk'
import { readOverviewFacts } from '../../../admin/overview/reads'
import type { SheetRowRead } from '../../../sales/orders/list/office-sheet/api'
import { Road } from '../../../admin/overview/view/RoadCard'
import { WithMessages } from '../../../../record-panels/i18n'

/** The right of the page "Get the factory ready" (its own read of the companies). */
const PAGE_RIGHT = READ_RIGHTS.companies!
export const mayReady = (permissions: readonly string[]): boolean => permissions.includes(PAGE_RIGHT) && permissions.includes('companies.manage')

/** Before the first print: nothing was made of any order yet. The road to it stands on Today until then (the server says whether one was printed). */
const BEFORE_PRINT: ReadonlySet<SheetRowRead['life']> = new Set(['DRAFT', 'SENT', 'CONFIRMED', 'WITHDRAWN'])
export const notBegun = (rows: readonly { readonly life: SheetRowRead['life'] }[]): boolean => rows.every((row) => BEFORE_PRINT.has(row.life))

/** What the floor cannot work without: the law's three papers, a screen, somebody who works. The other points of its list can come later. */
const FLOOR_NEEDS: readonly PointId[] = ['letter', 'workData', 'floorNames', 'device', 'people']
/** Without them the server lets nobody cut, make bundles or print labels, also where the floor names the station only (platform/privacy floorReadiness). */
const PAPERS: readonly PointId[] = ['letter', 'workData']
const OPEN: readonly Point['state'][] = ['open', 'waiting', 'blocked']
const isLeft = (point: Point): boolean => point.state !== 'done' && point.state !== 'off'

type Columns = readonly { readonly baskets: readonly { readonly since?: string | null | undefined }[] }[]
/** A basket is there: the first one was printed, whatever the newest orders say. */
export const basketThere = (columns: Columns, readyToShip: readonly unknown[]): boolean => readyToShip.length > 0 || columns.some((column) => column.baskets.length > 0)
/** Baskets were printed, and nothing ever moved one: the floor has not begun. */
export const floorStill = (columns: Columns, readyToShip: readonly unknown[]): boolean => {
  const baskets = columns.flatMap((column) => column.baskets)
  return readyToShip.length === 0 && baskets.length > 0 && baskets.every((basket) => basket.since === null)
}

/** How many things are still to do before the first order, and before the floor can work (0: it can, whatever else is open). */
export interface ToReady {
  readonly order: number
  readonly floor: number
  /** Only the two papers are missing, and the floor names the station: a basket can be moved, the rest waits. */
  readonly papersOnly: boolean
  /** A step of the road could not be read, so there is none to draw: it is said, and the page has its Try again. */
  readonly unread: boolean
  /** Where "Go on" leads: the first point of it that a page does. */
  readonly next: Kept | null
  /** The road to the first printed basket while it is not printed; empty: it is, or the person does not see the orders. */
  readonly road: readonly Point[]
  /** One person alone cannot finish a garment: said under the road until two work on the floor. */
  readonly needsTwo?: ReadyLists['needsTwo']
}
export const NOTHING_TO_READY: ToReady = Object.freeze({ order: 0, floor: 0, papersOnly: false, unread: false, next: null, road: [] })
const keptOf = (points: readonly Point[]): Kept | null => points.flatMap((point) => (point.action ? [{ id: point.id, href: point.action.href }] : []))[0] ?? null
export function toReadyOf(lists: ReadyLists): ToReady {
  const floor = lists.floor.filter(isLeft)
  const station = lists.floor.some((point) => point.id === 'floorNames' && point.state === 'done' && point.detail.key === 'detail.floorNames.station')
  // That somebody waits is said only of what is known to be open; a read that failed says nothing about the floor. What was put on Later is
  // missing all the same: while a printed basket waits, the floor is told true.
  const needed = [...lists.floor, ...lists.aside].filter((point) => OPEN.includes(point.state) && FLOOR_NEEDS.includes(point.id))
  // A point that could not be read is not done: "all is ready" is said only when it is.
  return { order: lists.order.filter(isLeft).length, floor: needed.length > 0 ? floor.length + needed.filter((point) => lists.aside.includes(point)).length : 0, papersOnly: station && needed.length > 0 && needed.every((point) => PAPERS.includes(point.id)), next: keptOf(needed.length > 0 ? needed : lists.order.filter(isLeft)), unread: lists.road.length === 0 && lists.order.some((point) => point.state === 'failed'), road: roadOpen(lists) ? lists.road : [], ...(lists.needsTwo ? { needsTwo: lists.needsTwo } : {}) }
}

/** A new factory: what is still to do, by the page's own lists; null: being read. Not asked: nothing. */
export function useFactoryReady(asked: boolean, permissions: readonly string[], prefix: string): ToReady | null {
  const api = useOfficeApi()
  const held = useMemo(() => new Set(permissions), [permissions])
  const [toReady, setToReady] = useState<ToReady | null>(null)
  useEffect(() => {
    if (!asked) return
    let gone = false
    void readOverviewFacts(api, held).then((facts) => {
      if (!gone) setToReady(toReadyOf(readyLists(facts, 0, prefix, OFFICE_PAGES)))
    })
    return () => {
      gone = true
    }
  }, [api, asked, held, prefix])
  return asked ? toReady : NOTHING_TO_READY
}

/**
 * The next step of a new factory, first of all: the road to its first basket; then, while nothing on the floor ever moved (`still`), the floor, until
 * somebody can work there, and what else is open. A factory that works is asked nothing here.
 */
export type FirstStep = { readonly kind: 'road'; readonly road: readonly Point[]; readonly needsTwo?: ReadyLists['needsTwo'] } | { readonly kind: 'ready' | 'floor'; readonly count: number; readonly papersOnly?: boolean; readonly unread?: boolean; readonly next?: Kept | null }
export function firstStepsOf(toReady: ToReady | null, still: boolean): FirstStep[] {
  if (!toReady) return []
  if (toReady.road.length > 0) return [{ kind: 'road', road: toReady.road, ...(toReady.needsTwo ? { needsTwo: toReady.needsTwo } : {}) }]
  if (toReady.unread) return [{ kind: 'ready', count: toReady.order, unread: true }]
  if (!still) return []
  if (toReady.floor > 0) return [{ kind: 'floor', count: toReady.floor, papersOnly: toReady.papersOnly, next: toReady.next }]
  return toReady.order > 0 ? [{ kind: 'ready', count: toReady.order, next: toReady.next }] : []
}
/** The order whose print is the road's next step: its own row on Today would say the same thing twice. */
export const printsNext = (steps: readonly FirstStep[], rowId: string): boolean => steps.some((step) => step.kind === 'road' && roadStep(step)?.action?.href.endsWith(`/sales/orders/${rowId}`) === true)

export function FirstStepCard({ step, prefix }: { readonly step: FirstStep; readonly prefix: string }) {
  const t = useT('today')
  const href = `${prefix}/admin`
  if (step.kind === 'road')
    return (
      <WithMessages namespaces={['factory-setup']}>
        <RoadRow road={step.road} needsTwo={step.needsTwo} href={href} prefix={prefix} />
      </WithMessages>
    )
  const words = `orders.first.${step.kind}`
  return (
    <RowCard tone={step.kind === 'floor' ? 'orange' : 'blue'} href={href} plain title={t(`${words}.title`)} sub={t(`${words}.${step.unread ? 'unread' : step.papersOnly ? 'papers' : 'sub'}`, { count: step.count })}>
      {/* The very next page, and its line leads on from there; the whole list is behind the card's name. */}
      <Link className="nds-btn sm primary" href={step.next?.href ?? href} onClick={() => step.next && keepPoint(walkMemory(), prefix, step.next)}>
        {t(`${words}.press`)}
      </Link>
    </RowCard>
  )
}

function RoadRow({ road, needsTwo, href, prefix }: { readonly road: readonly Point[]; readonly needsTwo: ReadyLists['needsTwo']; readonly href: string; readonly prefix: string }) {
  const t = useT('factory-setup')
  return (
    <RowCard tone="blue" href={href} plain title={t('road.title')} sub={t('road.count', { done: road.filter((point) => point.state === 'done').length, total: road.length })}>
      <Road road={road} needsTwo={needsTwo} onGo={(point) => point.action && keepPoint(walkMemory(), prefix, { id: point.id, href: point.action.href })} />
    </RowCard>
  )
}
