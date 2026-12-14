'use client'

/**
 * The Outbound pipeline strip (P1 §1; boards V01PipelineStrip, V01PipelineStripPhone) on the shared area strip
 * (`fulfillment/_area/strip/PipelineStrip`): the Outbound nodes, the "Label to buy" bracket and the earned all-clear.
 * Drawn by the shell under the page header on every non-FBA page; the page never draws it.
 */
import { PipelineStrip } from '../../_area/strip/PipelineStrip'
import { stripStatus } from '../../_area/strip/stripModel'
import { bracketFor, currentNode, stripEnd, stripSegments } from './pipelineStripModel'
import type { OutboundPipelineState } from './useOutboundPipeline'

export function OutboundStrip({ address, state }: { address: string; state: OutboundPipelineState }) {
  const { pipeline, loading, failed, readAt, now, shippedToday, retry } = state
  const end = stripEnd(pipeline, { failed, readAt, now, shippedToday })
  const bracket = bracketFor(address, pipeline)
  return (
    <PipelineStrip
      label="Outbound flow"
      status={stripStatus(!!pipeline, loading, failed)}
      segments={stripSegments(pipeline)}
      current={currentNode(address)}
      bracket={bracket && bracket.count !== null ? { from: bracket.from, to: bracket.to, words: <>Label to buy <b>{bracket.count}</b> = To pick + To pack + Packed</> } : undefined}
      end={end?.kind === 'clear'
        ? { kind: 'clear', words: `All out today · ${end.shipped} ${end.shipped === 1 ? 'parcel' : 'parcels'} shipped` }
        : end}
      onRetry={retry}
    />
  )
}
