'use client'

/**
 * ISR v2 RE-1 — the frame of every rebuilt Replenishment page (board R00): the shared fulfillment frame
 * (`fulfillment/_area/AreaShell`) on the Replenishment route table, the buying-flow strip under the header and the menu
 * badges, both from ONE read (`useReplFlow`).
 *
 * Pages hand their header to the frame with `<ReplFrame title subtitle actions kind crumb>` (the shared `AreaPage`).
 *
 * While the build runs, the old page (not in `REPL_FRAMED`) is drawn as it was, with its own header and sidebar: the
 * frame stays off there, so no page gets two headers. RE-8 removes that switch.
 */
import type { ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { useAuth } from '@/lib/auth/AuthProvider'
import { withoutWorkspace } from '@/lib/workspaces/paths'
import { AreaPage, AreaShell } from '../../_area/AreaShell'
import { REPL_AREA, REPL_ROOT, replFramed } from '../_lib/replRoutes'
import { countsFromFlow } from './replFlow'
import { ReplStrip } from './ReplStrip'
import { useReplFlow } from './useReplFlow'
import { SkuWindowHost } from '../_window/SkuWindowHost'

/** A page's header and room, handed to the Replenishment frame (the shared `AreaPage`). */
export const ReplFrame = AreaPage

function FramedRepl({ children }: { children?: ReactNode }) {
  const { status } = useAuth()
  const flow = useReplFlow(status === 'authed')
  return (
    <AreaShell
      area={REPL_AREA}
      counts={countsFromFlow(flow.reading)}
      strip={path => <ReplStrip address={path} state={flow} />}
      host={<SkuWindowHost />}
    >
      {children}
    </AreaShell>
  )
}

export function ReplShell({ children }: { children?: ReactNode }) {
  const path = withoutWorkspace(usePathname() ?? REPL_ROOT)
  if (!replFramed(path)) return <>{children}</>
  return <FramedRepl>{children}</FramedRepl>
}
