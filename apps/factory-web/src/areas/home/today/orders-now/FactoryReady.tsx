'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useT } from '../../../../lib/i18n/provider'
import { RowCard } from '../../../../lib/orders-sheet/view/OfficeCards'
import { useOfficeApi } from '../../../../lib/session/context'
import { OFFICE_PAGES } from '../../../../shell/nav/office-nav'
import { READ_RIGHTS, readyLists, type PointId, type Point, type ReadyLists } from '../../../admin/overview/model'
import { readOverviewFacts } from '../../../admin/overview/reads'
import type { SheetRowRead } from '../../../sales/orders/list/office-sheet/api'
import { linesPageOf } from '../../../sales/orders/list/office-sheet/map'

/** The right of the page "Get the factory ready" (its own read of the companies). */
const PAGE_RIGHT = READ_RIGHTS.companies!
export const mayReady = (permissions: readonly string[]): boolean => permissions.includes(PAGE_RIGHT) && permissions.includes('companies.manage')

/** No order works yet. A draft is none, nor one that was taken back: somebody who tried the page out once must not lose the help by it. */
export const notBegun = (rows: readonly { readonly life: SheetRowRead['life'] }[]): boolean => rows.every((row) => row.life === 'DRAFT' || row.life === 'WITHDRAWN')

/** What the floor cannot work without: the law's three papers, a screen, somebody who works. The other points of its list can come later. */
const FLOOR_NEEDS: readonly PointId[] = ['letter', 'workData', 'floorNames', 'device', 'people']
/** Where the floor names the station only, nobody waits for the letter and the paper on work data to scan. */
const FOR_NAMES: readonly PointId[] = ['letter', 'workData']
const OPEN: readonly Point['state'][] = ['open', 'waiting', 'blocked']
const isLeft = (point: Point): boolean => point.state !== 'done' && point.state !== 'off'

/** Baskets were printed, and nothing ever moved one: the floor has not begun. */
export const floorStill = (columns: readonly { readonly baskets: readonly { readonly since?: string | null | undefined }[] }[], readyToShip: readonly unknown[]): boolean => {
  const baskets = columns.flatMap((column) => column.baskets)
  return readyToShip.length === 0 && baskets.length > 0 && baskets.every((basket) => basket.since === null)
}

/** How many things are still to do before the first order, and before the floor can work (0: it can, whatever else is open). */
export interface ToReady {
  readonly order: number
  readonly floor: number
}
export const NOTHING_TO_READY: ToReady = Object.freeze({ order: 0, floor: 0 })
export function toReadyOf(lists: ReadyLists): ToReady {
  const floor = lists.floor.filter(isLeft)
  const station = lists.floor.some((point) => point.id === 'floorNames' && point.state === 'done' && point.detail.key === 'detail.floorNames.station')
  // That nobody can scan is said only of what is known to be open; a read that failed says nothing about the floor.
  const needed = (point: Point) => OPEN.includes(point.state) && FLOOR_NEEDS.includes(point.id) && !(station && FOR_NAMES.includes(point.id))
  // A point that could not be read is not done: "all is ready" is said only when it is.
  return { order: lists.order.filter(isLeft).length, floor: floor.some(needed) ? floor.length : 0 }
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

/** The next step of a new factory, first of all: get it ready, then the first order; and the floor, until somebody can work there. */
export type FirstStep = { readonly kind: 'ready' | 'floor'; readonly count: number } | { readonly kind: 'order'; readonly draft: Pick<SheetRowRead, 'kind' | 'id'> | null }
export function firstStepsOf({ begun, toReady, mayOrder, rows }: { readonly begun: boolean; readonly toReady: ToReady | null; readonly mayOrder: boolean; readonly rows: readonly Pick<SheetRowRead, 'kind' | 'id' | 'life'>[] }): FirstStep[] {
  if (!toReady) return []
  if (!begun && toReady.order > 0) return [{ kind: 'ready', count: toReady.order }]
  return [...(!begun && mayOrder ? [{ kind: 'order' as const, draft: rows.find((row) => row.life === 'DRAFT') ?? null }] : []), ...(toReady.floor > 0 ? [{ kind: 'floor' as const, count: toReady.floor }] : [])]
}

export function FirstStepCard({ step, prefix }: { readonly step: FirstStep; readonly prefix: string }) {
  const t = useT('today')
  const words = `orders.first.${step.kind}${step.kind === 'order' && step.draft ? 'Draft' : ''}`
  const href = step.kind !== 'order' ? `${prefix}/admin` : step.draft ? linesPageOf(prefix, step.draft) : `${prefix}/sales/orders/new`
  return (
    <RowCard tone={step.kind === 'floor' ? 'orange' : 'blue'} href={href} plain title={t(`${words}.title`)} sub={step.kind === 'order' ? t(`${words}.sub`) : t(`${words}.sub`, { count: step.count })}>
      <Link className="nds-btn sm primary" href={href}>
        {t(`${words}.press`)}
      </Link>
    </RowCard>
  )
}
