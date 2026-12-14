'use client'

/**
 * ISR v2 IN-1 — the Inbound flow strip (boards I00, I00P) on the shared area strip (`fulfillment/_area/strip`): Expected →
 * In transit → Receiving → Quality check → Done · 30 d, then Late and Problems. Drawn by the shell under the page header;
 * the page never draws it.
 */
import { PipelineStrip } from '../../_area/strip/PipelineStrip'
import { stripStatus } from '../../_area/strip/stripModel'
import { currentInboundNode, inboundStripEnd, inboundStripSegments } from './inboundStripModel'
import type { InboundPipelineState } from './useInboundPipeline'

export function InboundStrip({ address, state }: { address: string; state: InboundPipelineState }) {
  const { strip, loading, failed, readAt, now, retry } = state
  const current = currentInboundNode(address)
  return (
    <PipelineStrip
      label="Inbound flow"
      status={stripStatus(!!strip, loading, failed)}
      segments={inboundStripSegments(strip, current)}
      current={current}
      end={inboundStripEnd(strip, { failed, readAt, now })}
      onRetry={retry}
    />
  )
}
