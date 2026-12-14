'use client'

/**
 * Outbound › Warehouse routing — "How a warehouse is chosen" (visual pass, boards O32WarehouseRouting / O32bRoutingLog):
 * the router's steps as a DS StageBar flow, each with its count in the decisions the log read (at most 50). A step is a
 * button: it opens the Log on that step's decisions (`?tab=log&method=`); on the Log the filtered step is outlined.
 */
import { StageBar } from '@/design-system/charts/stage-bar'
import { InfoTip } from '@/design-system/primitives'
import { FLOW_TIP, flowNodes, flowWords, type LogRow } from './routingLogModel'
import s from './routing.module.css'

export function RoutingFlow({ rows, read, rulesOn, current, failed, onStep }: {
  /** The log's rows (null before the read). */
  rows: readonly LogRow[] | null
  /** How many decisions the log read (null before the read). */
  read: number | null
  rulesOn: number | null
  /** The Log's method filter (outlined), '' for none. */
  current: string
  failed: boolean
  onStep: (method: string) => void
}) {
  return (
    <section className={s.flow} aria-labelledby="routing-flow-title">
      <div className={s.flowHead}>
        <h2 className={s.flowTitle} id="routing-flow-title">How a warehouse is chosen</h2>
        <span className={s.flowWords}>{failed && read == null ? 'the log could not be read, so no counts' : flowWords(read)}</span>
        <InfoTip tip={FLOW_TIP} />
      </div>
      <StageBar
        variant="flow"
        label="How a warehouse is chosen"
        phone="scroll"
        status={rows || failed ? 'ready' : 'loading'}
        current={current || null}
        segments={flowNodes(rows, rulesOn)}
        onSelect={(id) => { if (id) onStep(id) }}
      />
    </section>
  )
}
