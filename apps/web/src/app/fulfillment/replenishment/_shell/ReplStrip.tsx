'use client'

/**
 * ISR v2 RE-1 — the Replenishment buying-flow strip (board R00) on the shared area strip
 * (`fulfillment/_area/strip/PipelineStrip`). Drawn by the shell under the page header on every framed page; the page
 * never draws it.
 */
import { PipelineStrip } from '../../_area/strip/PipelineStrip'
import { stripStatus } from '../../_area/strip/stripModel'
import type { AreaPipelineState } from '../../_area/strip/useAreaPipeline'
import { currentNode, flowEnd, flowSegments, type ReplFlowBody } from './replFlow'

export function ReplStrip({ address, state }: { address: string; state: AreaPipelineState<ReplFlowBody> }) {
  const { reading, loading, failed, readAt, now, retry } = state
  return (
    <PipelineStrip
      label="Buying flow"
      status={stripStatus(!!reading, loading, failed)}
      segments={flowSegments(reading)}
      current={currentNode(address)}
      end={flowEnd(reading, { failed, readAt, now })}
      onRetry={retry}
    />
  )
}
