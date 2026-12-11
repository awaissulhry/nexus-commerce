'use client'

/**
 * Outbound › FBA automation › Run log (`…/fba/automation/runs`, plan U12 PR 3; board F06FbaRunLog). Today half only: no
 * FBA rule runs yet, so the page is the board's Today state — the banner, an empty run list with links to FBA shipments
 * and FBA stock, Export CSV held. No read, no write.
 */
import { OutboundFrame } from '../../../_shell/OutboundShell'
import { RunLogActions, RunLogBody } from './RunLogParts'
import { RUNS_COPY } from './runLogModel'
import s from '../automationPages.module.css'

export default function RunLogClient() {
  return (
    <OutboundFrame title={RUNS_COPY.title} subtitle={RUNS_COPY.subtitle} actions={<RunLogActions />}>
      <div className={`${s.page} ${s.sheetPage}`}>
        <RunLogBody />
      </div>
    </OutboundFrame>
  )
}
