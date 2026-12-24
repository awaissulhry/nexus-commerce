'use client'

/**
 * ISR v2 RE-1 — the frame of every rebuilt Replenishment page (board R00): the shared fulfillment frame
 * (`fulfillment/_area/AreaShell`) on the Replenishment route table, the buying-flow strip under the header and the menu
 * badges from ONE read (`useReplFlow`); the Health badge from the health read (jobs that need a look, every 5 min).
 *
 * Pages hand their header to the frame with `<ReplFrame title subtitle actions kind crumb>` (the shared `AreaPage`).
 *
 * Every page under /fulfillment/replenishment is in the frame (RE-8 removed the old page and its switch).
 */
import type { ReactNode } from 'react'
import { useAuth } from '@/lib/auth/AuthProvider'
import { AreaPage, AreaShell } from '../../_area/AreaShell'
import { REPL_AREA } from '../_lib/replRoutes'
import { countsFromFlow } from './replFlow'
import { ReplStrip } from './ReplStrip'
import { useReplFlow } from './useReplFlow'
import { SkuWindowHost } from '../_window/SkuWindowHost'
import { usePolledList } from '@/lib/sync/use-polled-list'
import { healthFrom, healthLateCount } from '../_health/healthModel'
import { deskCount, type SupplyListAnswer } from '../../_area/supply/stockSupplyModel'
import { DESK_COUNT_URL } from '../_desk/deskModel'

/** A page's header and room, handed to the Replenishment frame (the shared `AreaPage`). */
export const ReplFrame = AreaPage

function FramedRepl({ children }: { children?: ReactNode }) {
  const { status, has } = useAuth()
  // Purchase orders and Suppliers open for people who may not see Replenishment (Finance, a viewer): no strip for them then.
  const mayFlow = status === 'authed' && has('replenishment.view')
  const flow = useReplFlow(mayFlow)
  // The menu's Health badge: jobs that need a look (R18), from the same read the Health page polls; slow, it is a badge.
  const health = usePolledList<unknown>({ url: mayFlow ? '/api/fulfillment/replenishment/health' : null, intervalMs: 300_000 })
  const late = healthLateCount(healthFrom(health.data))
  // The menu's Supply desk badge (X19 "Supply desk 23"): Out + Critical, one count-only read, slow like the Health badge.
  const supply = usePolledList<SupplyListAnswer>({ url: mayFlow ? DESK_COUNT_URL : null, intervalMs: 300_000 })
  const desk = deskCount(supply.data?.counts ?? null)
  const counts = {
    ...countsFromFlow(flow.reading),
    ...(late == null ? {} : { healthLate: late }),
    ...(desk == null ? {} : { supplyDesk: desk }),
  }
  return (
    <AreaShell
      area={REPL_AREA}
      counts={counts}
      strip={path => (status === 'authed' && !mayFlow ? null : <ReplStrip address={path} state={flow} />)}
      host={<SkuWindowHost />}
    >
      {children}
    </AreaShell>
  )
}

export function ReplShell({ children }: { children?: ReactNode }) {
  return <FramedRepl>{children}</FramedRepl>
}
